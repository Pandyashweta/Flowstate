import assert from 'assert';
import { dbStore, verifySessionToken } from './server/db';
import {
  authenticateRoleLogin,
  ensureRolePortalSeeded,
  isDemoCredentialsEnabled,
  resetAllRateLimitsForTest,
  resolveUserPortalRole,
} from './server/rolePortalService';

async function runTests() {
  // Configure seed credentials via environment variables
  process.env.SEED_ADMIN_EMAIL = 'admin@demo.com';
  process.env.SEED_ADMIN_PASSWORD = 'Admin@12345';
  process.env.SEED_ADMIN_NAME = 'Workspace Admin';
  process.env.SEED_TEAM_EMAIL = 'team@demo.com';
  process.env.SEED_TEAM_PASSWORD = 'Team@12345';
  process.env.SEED_TEAM_NAME = 'Team Member';

  await dbStore.init();
  ensureRolePortalSeeded();
  resetAllRateLimitsForTest();

  // 1. Demo credentials flag toggle
  process.env.SHOW_DEMO_CREDENTIALS = 'false';
  assert.strictEqual(
    isDemoCredentialsEnabled(),
    false,
    'Demo block must be hidden when SHOW_DEMO_CREDENTIALS=false'
  );
  process.env.SHOW_DEMO_CREDENTIALS = 'true';
  assert.strictEqual(
    isDemoCredentialsEnabled(),
    true,
    'Demo block must be visible when SHOW_DEMO_CREDENTIALS=true'
  );

  // 2. Correct redirect per role: Admin -> /admin, Team -> /team
  const adminLogin = authenticateRoleLogin('admin@demo.com', 'Admin@12345', '127.0.0.1');
  assert.strictEqual(adminLogin.ok, true);
  assert.strictEqual(adminLogin.redirectTo, '/admin', 'Admin must redirect to /admin');
  assert.strictEqual(adminLogin.user?.role, 'Admin');
  assert(adminLogin.token, 'Admin session token should be issued');
  const verifiedAdmin = verifySessionToken(adminLogin.token);
  assert.strictEqual(verifiedAdmin.email, 'admin@demo.com');

  const teamLogin = authenticateRoleLogin('team@demo.com', 'Team@12345', '127.0.0.1');
  assert.strictEqual(teamLogin.ok, true);
  assert.strictEqual(teamLogin.redirectTo, '/team', 'Team must redirect to /team');
  assert.strictEqual(teamLogin.user?.role, 'Team');

  // 3. Cross-role access check: Team user must NOT resolve to Admin
  const teamResolved = resolveUserPortalRole(teamLogin.user!.id);
  assert.notStrictEqual(teamResolved.role, 'Admin', 'Team user must be blocked from Admin access');

  // 4. Wrong password & wrong email both return identical generic error
  const badPass = authenticateRoleLogin('admin@demo.com', 'WrongPass!', '127.0.0.2');
  assert.strictEqual(badPass.ok, false);
  assert.strictEqual(badPass.statusCode, 401);
  assert.strictEqual(badPass.error, 'Wrong email or password');

  const badEmail = authenticateRoleLogin('nobody@demo.com', 'Admin@12345', '127.0.0.3');
  assert.strictEqual(badEmail.ok, false);
  assert.strictEqual(badEmail.statusCode, 401);
  assert.strictEqual(badEmail.error, 'Wrong email or password');

  // 5. Rate limiting after repeated failed login attempts
  for (let i = 0; i < 5; i++) {
    authenticateRoleLogin('admin@demo.com', 'WrongPass!', '10.0.0.9');
  }
  const rateLimited = authenticateRoleLogin('admin@demo.com', 'Admin@12345', '10.0.0.9');
  assert.strictEqual(rateLimited.ok, false);
  assert.strictEqual(rateLimited.statusCode, 429, 'Should rate-limit repeated failed logins');

  console.log('All role-portal auth & RBAC tests passed!');
}

runTests().catch((err) => {
  console.error('Role portal tests failed:', err);
  process.exit(1);
});
