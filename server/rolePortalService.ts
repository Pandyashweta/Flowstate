import {
  dbStore,
  makeId,
  signSessionToken,
  verifyPassword,
} from './db';

export type PortalRole = 'Admin' | 'Team';

export interface RolePortalUserRecord {
  userId: string;
  email: string;
  name: string;
  role: PortalRole;
  workspaceId: string;
  status: 'active' | 'suspended';
}

interface RateLimitEntry {
  count: number;
  resetAtMs: number;
}

const loginAttempts = new Map<string, RateLimitEntry>();
const RATE_LIMIT_MAX_ATTEMPTS = Math.max(
  3,
  parseInt(process.env.LOGIN_RATE_LIMIT_MAX || '5', 10) || 5
);
const RATE_LIMIT_WINDOW_MS = Math.max(
  60000,
  parseInt(process.env.LOGIN_RATE_LIMIT_WINDOW_MS || '900000', 10) || 900000
);

export function isDemoCredentialsEnabled(): boolean {
  return String(process.env.SHOW_DEMO_CREDENTIALS || '').toLowerCase() === 'true';
}

export function getSeedConfigFromEnv() {
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || '';
  const adminName = (process.env.SEED_ADMIN_NAME || 'Workspace Admin').trim();

  const teamEmail = (process.env.SEED_TEAM_EMAIL || '').trim().toLowerCase();
  const teamPassword = process.env.SEED_TEAM_PASSWORD || '';
  const teamName = (process.env.SEED_TEAM_NAME || 'Team Member').trim();

  return {
    admin: adminEmail && adminPassword ? { email: adminEmail, password: adminPassword, name: adminName } : null,
    team: teamEmail && teamPassword ? { email: teamEmail, password: teamPassword, name: teamName } : null,
  };
}

export function ensureRolePortalSeeded(): { workspaceId: string; seeded: string[] } {
  const cfg = getSeedConfigFromEnv();
  const seeded: string[] = [];

  if (!cfg.admin && !cfg.team) {
    const existingWs = dbStore.listAllWorkspaces()[0];
    return { workspaceId: existingWs?.id || '', seeded };
  }

  let orgWs = dbStore.listAllWorkspaces().find((w) => w.type === 'organization') || dbStore.listAllWorkspaces()[0];

  if (cfg.admin) {
    let adminUser = dbStore.findUserByEmail(cfg.admin.email);
    if (!adminUser) {
      const created = dbStore.createUser({
        email: cfg.admin.email,
        password: cfg.admin.password,
        displayName: cfg.admin.name,
        authProvider: 'email',
        emailVerified: true,
      });
      adminUser = created.user;
      seeded.push(cfg.admin.email);
    }

    if (!orgWs) {
      orgWs = dbStore.createPersonalWorkspace(adminUser.id, 'Operations Workspace');
    }

    const membership = dbStore.getMembership(adminUser.id, orgWs.id);
    if (!membership) {
      dbStore.addWorkspaceMember({
        workspaceId: orgWs.id,
        userId: adminUser.id,
        email: adminUser.email,
        name: cfg.admin.name,
        roleId: 'Admin',
        department: 'Operations',
      });
    }
  }

  if (cfg.team && orgWs) {
    let teamUser = dbStore.findUserByEmail(cfg.team.email);
    if (!teamUser) {
      const created = dbStore.createUser({
        email: cfg.team.email,
        password: cfg.team.password,
        displayName: cfg.team.name,
        authProvider: 'email',
        emailVerified: true,
      });
      teamUser = created.user;
      seeded.push(cfg.team.email);
    }

    const membership = dbStore.getMembership(teamUser.id, orgWs.id);
    if (!membership) {
      dbStore.addWorkspaceMember({
        workspaceId: orgWs.id,
        userId: teamUser.id,
        email: teamUser.email,
        name: cfg.team.name,
        roleId: 'Member',
        department: 'Operations',
      });
    }
  }

  return { workspaceId: orgWs?.id || '', seeded };
}

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAtMs <= now) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= RATE_LIMIT_MAX_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAtMs - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordFailedLoginAttempt(key: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAtMs <= now) {
    loginAttempts.set(key, { count: 1, resetAtMs: now + RATE_LIMIT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearLoginRateLimit(key: string): void {
  loginAttempts.delete(key);
}

export function resetAllRateLimitsForTest(): void {
  loginAttempts.clear();
}

export function resolveUserPortalRole(userId: string): {
  role: PortalRole;
  workspaceId: string;
  redirectTo: '/admin' | '/team';
} {
  const userWorkspaces = dbStore.listUserWorkspaces(userId);
  const activeWs = userWorkspaces[0]?.workspace || dbStore.listAllWorkspaces()[0];
  if (!activeWs) {
    return { role: 'Team', workspaceId: '', redirectTo: '/team' };
  }
  const membership = dbStore.getMembership(userId, activeWs.id);
  const roleId = membership?.roleId || (activeWs.ownerId === userId ? 'Owner' : 'Member');
  const isAdmin = roleId === 'Owner' || roleId === 'Admin';
  return {
    role: isAdmin ? 'Admin' : 'Team',
    workspaceId: activeWs.id,
    redirectTo: isAdmin ? '/admin' : '/team',
  };
}

export function authenticateRoleLogin(
  email: string,
  password: string,
  clientIp: string
): {
  ok: boolean;
  statusCode: number;
  error?: string;
  token?: string;
  user?: { id: string; email: string; name: string; role: PortalRole; workspaceId: string };
  redirectTo?: '/admin' | '/team';
} {
  const normEmail = email.trim().toLowerCase();
  const rateKey = `${clientIp}:${normEmail}`;
  const rate = checkLoginRateLimit(rateKey);
  if (!rate.allowed) {
    return {
      ok: false,
      statusCode: 429,
      error: `Too many sign-in attempts. Try again in ${rate.retryAfterSec}s.`,
    };
  }

  const user = dbStore.findUserByEmail(normEmail);
  if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
    recordFailedLoginAttempt(rateKey);
    return {
      ok: false,
      statusCode: 401,
      error: 'Wrong email or password',
    };
  }

  clearLoginRateLimit(rateKey);
  const profile = dbStore.getUserProfile(user.id);
  const displayName = profile?.displayName || user.email.split('@')[0];
  const resolved = resolveUserPortalRole(user.id);

  const token = signSessionToken({
    uid: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    name: displayName,
  });

  if (resolved.workspaceId) {
    dbStore.addAuditLog({
      workspaceId: resolved.workspaceId,
      actorUserId: user.id,
      actorName: displayName,
      workflowId: makeId('auth'),
      workflowTitle: 'Role Portal Sign-In',
      eventType: 'USER_SIGN_IN',
      summary: `${displayName} (${resolved.role}) signed in.`,
      status: 'success',
      isSimulated: false,
      durationMs: 0,
    });
  }

  return {
    ok: true,
    statusCode: 200,
    token,
    user: {
      id: user.id,
      email: user.email,
      name: displayName,
      role: resolved.role,
      workspaceId: resolved.workspaceId,
    },
    redirectTo: resolved.redirectTo,
  };
}
