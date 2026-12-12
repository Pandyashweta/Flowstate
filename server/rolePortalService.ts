import {
  DbApproval,
  DbRequestHistoryEntry,
  DbRequestType,
  DbTeamPermissions,
  DbWorkflow,
  dbStore,
  makeId,
  signSessionToken,
  verifyPassword,
} from './db';

export type PortalRole = 'Admin' | 'Team';
export type PortalRequestStatus =
  | 'submitted'
  | 'in_review'
  | 'approved'
  | 'rejected'
  | 'changes_requested';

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
  const raw = process.env.SHOW_DEMO_CREDENTIALS;
  if (raw === undefined || raw === '') {
    return process.env.NODE_ENV !== 'production';
  }
  return String(raw).toLowerCase() === 'true';
}

export function getSeedConfigFromEnv() {
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || 'admin@demo.com').trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'Admin@12345';
  const adminName = (process.env.SEED_ADMIN_NAME || 'Maya Patel').trim();

  const teamEmail = (process.env.SEED_TEAM_EMAIL || 'team@demo.com').trim().toLowerCase();
  const teamPassword = process.env.SEED_TEAM_PASSWORD || 'Team@12345';
  const teamName = (process.env.SEED_TEAM_NAME || 'Sam Rivera').trim();

  return {
    admin: adminEmail && adminPassword ? { email: adminEmail, password: adminPassword, name: adminName } : null,
    team: teamEmail && teamPassword ? { email: teamEmail, password: teamPassword, name: teamName } : null,
  };
}

function getTodayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

function getOffsetDateString(dayOffset: number): string {
  return new Date(Date.now() + dayOffset * 86400000).toISOString().slice(0, 10);
}

export function getPrimaryCompanyWorkspaceId(): string {
  const orgWs =
    dbStore.listAllWorkspaces().find((w) => w.type === 'organization') ||
    dbStore.listAllWorkspaces()[0];
  return orgWs?.id || '';
}

export function ensureUserInPrimaryCompanyWorkspace(userId: string): string {
  let wsId = getPrimaryCompanyWorkspaceId();
  if (!wsId) {
    const seeded = ensureRolePortalSeeded();
    wsId = seeded.workspaceId;
  }
  if (!wsId) return '';

  const user = dbStore.findUserById(userId);
  const profile = dbStore.getUserProfile(userId);
  if (!user) return wsId;

  const existing = dbStore.listWorkspaceMembers(wsId).find((m) => m.userId === userId);
  if (!existing) {
    dbStore.addWorkspaceMember({
      workspaceId: wsId,
      userId,
      email: user.email,
      name: profile?.displayName || user.email.split('@')[0],
      roleId: 'Member',
      department: 'Operations',
    });
  }
  if (profile && !profile.activeWorkspaceId) {
    dbStore.updateUserProfile(userId, { activeWorkspaceId: wsId });
  }
  return wsId;
}

export function ensureRolePortalSeeded(): { workspaceId: string; seeded: string[] } {
  const cfg = getSeedConfigFromEnv();
  const seeded: string[] = [];

  if (!cfg.admin && !cfg.team) {
    const existingWs = dbStore.listAllWorkspaces()[0];
    return { workspaceId: existingWs?.id || '', seeded };
  }

  let orgWs =
    dbStore.listAllWorkspaces().find((w) => w.type === 'organization') ||
    dbStore.listAllWorkspaces()[0];

  const ensureUserAndMembership = (opts: {
    email: string;
    password: string;
    name: string;
    roleId: 'Admin' | 'Member';
    department: string;
  }) => {
    let user = dbStore.findUserByEmail(opts.email);
    if (!user) {
      const created = dbStore.createUser({
        email: opts.email,
        password: opts.password,
        displayName: opts.name,
        authProvider: 'email',
        emailVerified: true,
      });
      user = created.user;
      seeded.push(opts.email);
    }

    if (!orgWs) {
      const createdOrg = dbStore.createOrganizationWorkspace({
        userId: user.id,
        organizationName: 'Acme Operations',
        departments: ['Operations', 'Engineering', 'Finance', 'Security', 'Customer Support'],
        onboardingCompleted: true,
      });
      orgWs = createdOrg.workspace;
      // Ensure seeded admin has Admin role rather than duplicating
      const member = dbStore.getMembership(user.id, orgWs.id);
      if (member && opts.roleId === 'Admin') {
        dbStore.updateMemberDetails(orgWs.id, member.id, {
          roleId: 'Admin',
          department: opts.department,
        });
      }
      return user;
    }

    const existingMember = dbStore
      .listWorkspaceMembers(orgWs.id)
      .find((m) => m.userId === user!.id);
    if (!existingMember) {
      dbStore.addWorkspaceMember({
        workspaceId: orgWs.id,
        userId: user.id,
        email: user.email,
        name: opts.name,
        roleId: opts.roleId,
        department: opts.department,
      });
    }
    const profile = dbStore.getUserProfile(user.id);
    if (profile && !profile.activeWorkspaceId) {
      dbStore.updateUserProfile(user.id, { activeWorkspaceId: orgWs.id });
    }
    return user;
  };

  const adminUser = cfg.admin
    ? ensureUserAndMembership({
        email: cfg.admin.email,
        password: cfg.admin.password,
        name: cfg.admin.name,
        roleId: 'Admin',
        department: 'Operations',
      })
    : null;

  const teamUser = cfg.team
    ? ensureUserAndMembership({
        email: cfg.team.email,
        password: cfg.team.password,
        name: cfg.team.name,
        roleId: 'Member',
        department: 'Operations',
      })
    : null;

  // 4 additional team members so both dashboards look alive
  const extraMembers = [
    {
      email: 'priya.nair@demo.com',
      password: cfg.team?.password || 'Team@12345',
      name: 'Priya Nair',
      department: 'Engineering',
    },
    {
      email: 'liam.chen@demo.com',
      password: cfg.team?.password || 'Team@12345',
      name: 'Liam Chen',
      department: 'Finance',
    },
    {
      email: 'elena.ross@demo.com',
      password: cfg.team?.password || 'Team@12345',
      name: 'Elena Ross',
      department: 'Security',
    },
    {
      email: 'marcus.okafor@demo.com',
      password: cfg.team?.password || 'Team@12345',
      name: 'Marcus Okafor',
      department: 'Customer Support',
    },
  ].map((m) =>
    ensureUserAndMembership({
      email: m.email,
      password: m.password,
      name: m.name,
      roleId: 'Member',
      department: m.department,
    })
  );

  if (!orgWs) return { workspaceId: '', seeded };

  // Ensure standard departments exist
  for (const dept of ['Operations', 'Engineering', 'Finance', 'Security', 'Customer Support']) {
    dbStore.addDepartment(orgWs.id, dept);
  }

  const wsId = orgWs.id;
  const adminId = adminUser?.id || orgWs.ownerId;
  const adminName = cfg.admin?.name || 'Maya Patel';
  const samId = teamUser?.id || adminId;
  const samName = cfg.team?.name || 'Sam Rivera';
  const [priya, liam, elena, marcus] = extraMembers;

  const existingWsData = dbStore.getWorkspaceData(wsId, adminId);

  // Seed rich company portal data if fewer than 12 requests exist
  if (existingWsData.approvals.length < 12) {
    const now = Date.now();
    const hour = 3600 * 1000;
    const day = 24 * hour;
    const todayStr = getTodayDateString();
    const yesterdayStr = getOffsetDateString(-1);
    const twoDaysAgoStr = getOffsetDateString(-2);
    const tomorrowStr = getOffsetDateString(1);
    const nextWeekStr = getOffsetDateString(5);

    // 1. Seed 5 workflows (2 shared) if fewer than 5 exist
    const existingWorkflows = existingWsData.workflows;
    let wfSecurity: DbWorkflow | undefined = existingWorkflows.find(
      (w) => w.title === 'Q4 Security Access Audit'
    );
    let wfRefund: DbWorkflow | undefined = existingWorkflows.find(
      (w) => w.title === 'Customer Refund Escalation Workflow'
    );
    let wfRelease: DbWorkflow | undefined = existingWorkflows.find(
      (w) => w.title === 'Weekly Engineering Release Checklist'
    );
    let wfInvoice: DbWorkflow | undefined = existingWorkflows.find(
      (w) => w.title === 'Monthly Invoice Reconciliation Run'
    );
    let wfTriage: DbWorkflow | undefined = existingWorkflows.find(
      (w) => w.title === 'Support SLA Triage Playbook'
    );

    if (existingWorkflows.length < 5) {
      if (!wfSecurity) {
        wfSecurity = dbStore.createWorkflow({
          workspaceId: wsId,
          createdByUserId: elena.id,
          ownerName: 'Elena Ross',
          title: 'Q4 Security Access Audit',
          description: 'Quarterly audit of contractor IAM tokens and staging database privileges.',
          category: 'Security',
          status: 'in_progress',
          priority: 'high',
          recommendedTeam: 'Security',
          triggerType: 'manual',
          durationMs: 0,
          steps: [
            'Export active contractor IAM tokens',
            'Review idle accounts older than 30 days',
            'Confirm remediation owners with Operations',
          ],
          stepItems: [
            { id: makeId('stp'), title: 'Export active contractor IAM tokens', ownerName: 'Elena Ross', ownerId: elena.id, dueDate: todayStr, status: 'completed' },
            { id: makeId('stp'), title: 'Review idle accounts older than 30 days', ownerName: samName, ownerId: samId, dueDate: todayStr, status: 'in_progress' },
            { id: makeId('stp'), title: 'Confirm remediation owners with Operations', ownerName: 'Priya Nair', ownerId: priya.id, dueDate: tomorrowStr, status: 'todo' },
          ],
          sharedWith: [
            {
              id: makeId('shr'),
              targetType: 'user',
              targetId: samId,
              targetLabel: samName,
              permission: 'edit',
              sharedByName: 'Elena Ross',
              sharedAtMs: now - 2 * day,
            },
          ],
          comments: [
            {
              id: makeId('cmt'),
              authorId: elena.id,
              authorName: 'Elena Ross',
              text: 'Shared with you so Operations can verify the contractor list before Friday.',
              createdAtMs: now - day,
            },
          ],
          ragSources: [],
          dueDate: tomorrowStr,
        });
      }

      if (!wfRefund) {
        wfRefund = dbStore.createWorkflow({
          workspaceId: wsId,
          createdByUserId: samId,
          ownerName: samName,
          title: 'Customer Refund Escalation Workflow',
          description: 'Standard escalation path for billing refunds above $250 requiring Admin approval.',
          category: 'Operations',
          status: 'awaiting_approval',
          priority: 'high',
          recommendedTeam: 'Operations',
          triggerType: 'manual',
          durationMs: 0,
          steps: [
            'Verify customer invoice and usage logs',
            'Calculate prorated credit amount',
            'Await Admin approval before issuing credit',
          ],
          stepItems: [
            { id: makeId('stp'), title: 'Verify customer invoice and usage logs', ownerName: samName, ownerId: samId, dueDate: yesterdayStr, status: 'completed' },
            { id: makeId('stp'), title: 'Calculate prorated credit amount', ownerName: 'Liam Chen', ownerId: liam.id, dueDate: yesterdayStr, status: 'completed' },
            { id: makeId('stp'), title: 'Await Admin approval before issuing credit', ownerName: samName, ownerId: samId, dueDate: todayStr, status: 'in_progress' },
          ],
          ragSources: [],
          dueDate: todayStr,
        });
      }

      if (!wfRelease) {
        wfRelease = dbStore.createWorkflow({
          workspaceId: wsId,
          createdByUserId: priya.id,
          ownerName: 'Priya Nair',
          title: 'Weekly Engineering Release Checklist',
          description: 'Pre-deployment verification steps shared with Operations for release readiness.',
          category: 'Engineering',
          status: 'in_progress',
          priority: 'medium',
          recommendedTeam: 'Engineering',
          triggerType: 'manual',
          durationMs: 0,
          steps: [
            'Verify staging smoke suite passes',
            'Confirm customer support release notes',
            'Tag release candidate in Git',
          ],
          stepItems: [
            { id: makeId('stp'), title: 'Verify staging smoke suite passes', ownerName: 'Priya Nair', ownerId: priya.id, dueDate: todayStr, status: 'completed' },
            { id: makeId('stp'), title: 'Confirm customer support release notes', ownerName: samName, ownerId: samId, dueDate: tomorrowStr, status: 'todo' },
            { id: makeId('stp'), title: 'Tag release candidate in Git', ownerName: 'Priya Nair', ownerId: priya.id, dueDate: tomorrowStr, status: 'todo' },
          ],
          sharedWith: [
            {
              id: makeId('shr'),
              targetType: 'user',
              targetId: samId,
              targetLabel: samName,
              permission: 'view',
              sharedByName: 'Priya Nair',
              sharedAtMs: now - day,
            },
          ],
          ragSources: [],
          dueDate: tomorrowStr,
        });
      }

      if (!wfInvoice) {
        wfInvoice = dbStore.createWorkflow({
          workspaceId: wsId,
          createdByUserId: liam.id,
          ownerName: 'Liam Chen',
          title: 'Monthly Invoice Reconciliation Run',
          description: 'Match vendor PDF invoices against approved purchase orders.',
          category: 'Finance',
          status: 'completed',
          priority: 'medium',
          recommendedTeam: 'Finance',
          triggerType: 'manual',
          durationMs: 4 * hour,
          steps: ['Import monthly bank feed', 'Match PO line items', 'Archive reconciliation summary'],
          ragSources: [],
          dueDate: twoDaysAgoStr,
        });
      }

      if (!wfTriage) {
        wfTriage = dbStore.createWorkflow({
          workspaceId: wsId,
          createdByUserId: marcus.id,
          ownerName: 'Marcus Okafor',
          title: 'Support SLA Triage Playbook',
          description: 'Route P1 customer tickets with staging database verification.',
          category: 'Customer Support',
          status: 'blocked',
          priority: 'critical',
          recommendedTeam: 'Customer Support',
          triggerType: 'manual',
          blockedReason: 'Waiting on staging database access approval.',
          durationMs: 0,
          steps: ['Collect error trace from ticket', 'Reproduce against staging DB', 'Escalate fix to Engineering'],
          ragSources: [],
          dueDate: yesterdayStr,
        });
      }
    }

    // 2. Seed 8 tasks if fewer than 8 exist
    if (existingWsData.tasks.length < 8) {
      const taskSeeds = [
        {
          workflowId: wfRefund?.id || '',
          createdByUserId: samId,
          title: 'Attach customer usage export to refund packet',
          description: 'Verify billing period overlap before admin sign-off.',
          assignee: samName,
          department: 'Operations',
          priority: 'high',
          status: 'in_progress',
          dueDate: todayStr,
          requiresApproval: false,
        },
        {
          workflowId: wfSecurity?.id || '',
          createdByUserId: elena.id,
          title: 'Cross-check contractor offboarding sheet',
          description: 'Confirm which contractor tokens can be revoked today.',
          assignee: samName,
          department: 'Security',
          priority: 'high',
          status: 'todo',
          dueDate: todayStr,
          requiresApproval: false,
        },
        {
          workflowId: wfRelease?.id || '',
          createdByUserId: samId,
          title: 'Review support handoff notes for Friday deploy',
          description: 'Check known issues section before customer notification.',
          assignee: samName,
          department: 'Operations',
          priority: 'medium',
          status: 'todo',
          dueDate: todayStr,
          requiresApproval: false,
        },
        {
          workflowId: wfTriage?.id || '',
          createdByUserId: marcus.id,
          title: 'Follow up on 4 overdue enterprise onboarding tickets',
          description: 'Customers waiting on SSO metadata confirmation.',
          assignee: 'Marcus Okafor',
          department: 'Customer Support',
          priority: 'critical',
          status: 'in_progress',
          dueDate: twoDaysAgoStr,
          requiresApproval: false,
        },
        {
          workflowId: wfTriage?.id || '',
          createdByUserId: marcus.id,
          title: 'Prepare SLA breach root-cause summary',
          description: 'Blocked pending read-only staging DB access.',
          assignee: 'Marcus Okafor',
          department: 'Customer Support',
          priority: 'high',
          status: 'blocked',
          dueDate: yesterdayStr,
          requiresApproval: false,
        },
        {
          workflowId: wfTriage?.id || '',
          createdByUserId: marcus.id,
          title: 'Update macro templates for Q4 holiday hours',
          description: 'Refresh canned replies in helpdesk queue.',
          assignee: 'Marcus Okafor',
          department: 'Customer Support',
          priority: 'medium',
          status: 'todo',
          dueDate: tomorrowStr,
          requiresApproval: false,
        },
        {
          workflowId: wfRelease?.id || '',
          createdByUserId: priya.id,
          title: 'Run database migration dry-run on staging',
          description: 'Ensure migration 003 runs idempotently.',
          assignee: 'Priya Nair',
          department: 'Engineering',
          priority: 'high',
          status: 'in_progress',
          dueDate: todayStr,
          requiresApproval: false,
        },
        {
          workflowId: wfInvoice?.id || '',
          createdByUserId: liam.id,
          title: 'Reconcile Q4 travel receipts with corporate card statement',
          description: 'Finalized and archived for month-end close.',
          assignee: 'Liam Chen',
          department: 'Finance',
          priority: 'low',
          status: 'completed',
          dueDate: twoDaysAgoStr,
          requiresApproval: false,
        },
      ];

      for (const ts of taskSeeds) {
        dbStore.createTask({
          workspaceId: wsId,
          workflowId: ts.workflowId,
          createdByUserId: ts.createdByUserId,
          title: ts.title,
          description: ts.description,
          assignee: ts.assignee,
          department: ts.department,
          priority: ts.priority,
          status: ts.status,
          dueDate: ts.dueDate,
          dependencies: [],
          comments: [],
          requiresApproval: ts.requiresApproval,
        });
      }
    }

    // 3. Seed 12 requests across all 7 types and all 5 statuses
    const requestSeeds: Array<{
      type: DbRequestType;
      customTypeTitle?: string;
      title: string;
      details: string;
      department: string;
      urgency: 'low' | 'medium' | 'high' | 'critical';
      dueDate?: string;
      attachmentName?: string;
      workflowId?: string;
      requestedByUserId: string;
      requestedByName: string;
      status: PortalRequestStatus;
      reviewerComment?: string;
      createdAgoMs: number;
      decidedAgoMs?: number;
    }> = [
      {
        type: 'workflow',
        title: 'Customer Refund Escalation Workflow',
        details: 'Approve automated $420 prorated credit workflow for Northstar Cloud after billing outage.',
        department: 'Operations',
        urgency: 'high',
        dueDate: todayStr,
        attachmentName: 'northstar_invoice_credit_calc.pdf',
        workflowId: wfRefund?.id || '',
        requestedByUserId: samId,
        requestedByName: samName,
        status: 'submitted',
        createdAgoMs: 32 * hour, // > 24h old
      },
      {
        type: 'expense',
        title: 'Q4 Client On-site Travel & Dinner ($480)',
        details: 'Flight change fee and working dinner with Meridian Bio security team.',
        department: 'Finance',
        urgency: 'medium',
        dueDate: tomorrowStr,
        attachmentName: 'meridian_receipts_dec.pdf',
        requestedByUserId: liam.id,
        requestedByName: 'Liam Chen',
        status: 'submitted',
        createdAgoMs: 28 * hour, // > 24h old
      },
      {
        type: 'purchase',
        title: 'Annual Design Seats Renewal (6 licenses)',
        details: 'Renew 6 collaborative editor licenses for Engineering & Operations.',
        department: 'Engineering',
        urgency: 'medium',
        dueDate: nextWeekStr,
        attachmentName: 'vendor_quote_2026.pdf',
        requestedByUserId: priya.id,
        requestedByName: 'Priya Nair',
        status: 'in_review',
        createdAgoMs: 6 * hour,
      },
      {
        type: 'access',
        title: 'Read-only Staging Database Access for Ticket Triage',
        details: 'Temporary 14-day read-only access to reproduce P1 webhook latency customer reports.',
        department: 'Customer Support',
        urgency: 'critical',
        dueDate: todayStr,
        requestedByUserId: marcus.id,
        requestedByName: 'Marcus Okafor',
        status: 'submitted',
        createdAgoMs: 3 * hour,
      },
      {
        type: 'time_off',
        title: 'Holiday PTO: Dec 22 – Dec 24',
        details: 'Three days of planned leave; Priya Nair will cover Operations handoff.',
        department: 'Operations',
        urgency: 'low',
        dueDate: nextWeekStr,
        requestedByUserId: samId,
        requestedByName: samName,
        status: 'in_review',
        createdAgoMs: 14 * hour,
      },
      {
        type: 'document_signoff',
        title: '2026 Vendor Security Addendum Sign-off',
        details: 'Updated DPA language for EU sub-processors ahead of Q1 renewal.',
        department: 'Security',
        urgency: 'high',
        dueDate: tomorrowStr,
        attachmentName: 'vendor_security_addendum_v2.docx',
        requestedByUserId: elena.id,
        requestedByName: 'Elena Ross',
        status: 'changes_requested',
        reviewerComment: 'Please add the 48-hour breach notification clause in Section 4.2 before sign-off.',
        createdAgoMs: 19 * hour,
        decidedAgoMs: 4 * hour,
      },
      {
        type: 'other',
        customTypeTitle: 'Vendor Onboarding Exception',
        title: 'Fast-track Sandbox Trial for Meridian Cloud',
        details: 'Requesting temporary sandbox exception while legal finishes standard MSA review.',
        department: 'Engineering',
        urgency: 'medium',
        dueDate: tomorrowStr,
        requestedByUserId: priya.id,
        requestedByName: 'Priya Nair',
        status: 'submitted',
        createdAgoMs: 2 * hour,
      },
      {
        type: 'expense',
        title: 'Ergonomic Desk Monitor Reimbursement ($320)',
        details: 'Home office equipment stipend per company equipment policy.',
        department: 'Operations',
        urgency: 'low',
        attachmentName: 'monitor_invoice.pdf',
        requestedByUserId: samId,
        requestedByName: samName,
        status: 'approved',
        reviewerComment: 'Approved under annual workspace stipend.',
        createdAgoMs: 3 * day,
        decidedAgoMs: 2 * day + 18 * hour,
      },
      {
        type: 'purchase',
        title: 'Hardware Security Keys (10-pack YubiKey)',
        details: 'Replenish security key stock for new engineering hires.',
        department: 'Security',
        urgency: 'medium',
        attachmentName: 'yubikey_po_quote.pdf',
        requestedByUserId: elena.id,
        requestedByName: 'Elena Ross',
        status: 'approved',
        reviewerComment: 'Approved — please log serial numbers in asset sheet.',
        createdAgoMs: 5 * day,
        decidedAgoMs: 4 * day + 20 * hour,
      },
      {
        type: 'time_off',
        title: 'Same-day Leave During Release Freeze',
        details: 'Requesting Friday afternoon off during critical release freeze.',
        department: 'Customer Support',
        urgency: 'high',
        requestedByUserId: marcus.id,
        requestedByName: 'Marcus Okafor',
        status: 'rejected',
        reviewerComment: 'Coverage is required for Friday release freeze; please coordinate backup first.',
        createdAgoMs: 4 * day,
        decidedAgoMs: 3 * day + 16 * hour,
      },
      {
        type: 'access',
        title: 'Production Logs Viewer Role',
        details: 'Read-only telemetry log viewer to diagnose EU webhook timeouts.',
        department: 'Engineering',
        urgency: 'high',
        requestedByUserId: priya.id,
        requestedByName: 'Priya Nair',
        status: 'approved',
        reviewerComment: 'Approved for 30 days with read-only scope.',
        createdAgoMs: 6 * day,
        decidedAgoMs: 5 * day + 21 * hour,
      },
      {
        type: 'workflow',
        title: 'Monthly Invoice Reconciliation Run',
        details: 'Close out November vendor reconciliations and archive compliance summary.',
        department: 'Finance',
        urgency: 'medium',
        workflowId: wfInvoice?.id || '',
        requestedByUserId: liam.id,
        requestedByName: 'Liam Chen',
        status: 'approved',
        reviewerComment: 'Looks clean — reconciled figures verified.',
        createdAgoMs: 8 * day,
        decidedAgoMs: 7 * day + 19 * hour,
      },
    ];

    const typeLabels: Record<DbRequestType, string> = {
      workflow: 'Workflow',
      expense: 'Expense',
      purchase: 'Purchase',
      time_off: 'Time Off',
      access: 'Access Request',
      document_signoff: 'Document Sign-Off',
      other: 'Other',
    };

    for (const seed of requestSeeds) {
      const createdAtMs = now - seed.createdAgoMs;
      const decidedAtMs = seed.decidedAgoMs ? now - seed.decidedAgoMs : undefined;
      const history: DbRequestHistoryEntry[] = [
        {
          id: makeId('hst'),
          actorId: seed.requestedByUserId,
          actorName: seed.requestedByName,
          action: 'Submitted request',
          note: seed.details,
          createdAtMs,
        },
      ];
      if (seed.status === 'in_review') {
        history.push({
          id: makeId('hst'),
          actorId: adminId,
          actorName: adminName,
          action: 'Marked In review',
          createdAtMs: createdAtMs + 2 * hour,
        });
      }
      if (seed.status === 'approved' || seed.status === 'rejected' || seed.status === 'changes_requested') {
        history.push({
          id: makeId('hst'),
          actorId: adminId,
          actorName: adminName,
          action:
            seed.status === 'approved'
              ? 'Approved'
              : seed.status === 'rejected'
              ? 'Rejected'
              : 'Requested changes',
          note: seed.reviewerComment,
          createdAtMs: decidedAtMs || createdAtMs + 4 * hour,
        });
      }

      const apr: DbApproval = {
        id: makeId('req'),
        workspaceId: wsId,
        workflowId: seed.workflowId || '',
        workflowTitle: seed.title,
        type: seed.type,
        customTypeTitle: seed.customTypeTitle,
        title: seed.title,
        details: seed.details,
        department: seed.department,
        urgency: seed.urgency,
        dueDate: seed.dueDate,
        attachmentName: seed.attachmentName,
        actionType: seed.type === 'other' && seed.customTypeTitle ? seed.customTypeTitle : typeLabels[seed.type],
        integrationTarget: seed.department,
        isSimulated: false,
        riskLevel: seed.urgency === 'critical' || seed.urgency === 'high' ? 'high' : seed.urgency === 'low' ? 'low' : 'medium',
        reason: seed.details,
        proposedPayload: JSON.stringify({ type: seed.type, dueDate: seed.dueDate }),
        requestedBy: seed.requestedByName,
        requestedByUserId: seed.requestedByUserId,
        status: seed.status,
        reviewedBy: decidedAtMs ? adminName : undefined,
        reviewedByUserId: decidedAtMs ? adminId : undefined,
        reviewerNote: seed.reviewerComment || '',
        decidedAtMs,
        history,
        comments: seed.reviewerComment
          ? [
              {
                id: makeId('rcm'),
                authorId: adminId,
                authorName: adminName,
                authorRole: 'Admin',
                text: seed.reviewerComment,
                createdAtMs: decidedAtMs || createdAtMs + 4 * hour,
              },
            ]
          : [],
        staleNotified: false,
        createdAtMs,
        updatedAtMs: decidedAtMs || createdAtMs,
      };
      // Direct store push via createApproval then update timestamps cleanly
      const created = dbStore.createApproval(apr);
      created.createdAtMs = createdAtMs;
      created.updatedAtMs = decidedAtMs || createdAtMs;

      if (decidedAtMs) {
        dbStore.addAuditLog({
          workspaceId: wsId,
          actorUserId: adminId,
          actorName: adminName,
          workflowId: created.workflowId || created.id,
          workflowTitle: seed.title,
          eventType: `APPROVAL_${seed.status.toUpperCase()}`,
          summary: `${adminName} ${seed.status.replace('_', ' ')} "${seed.title}"${seed.reviewerComment ? ` — "${seed.reviewerComment}"` : ''}.`,
          status: seed.status === 'approved' ? 'success' : seed.status === 'rejected' ? 'failed' : 'warning',
          isSimulated: false,
          durationMs: 0,
        });
      }
    }

    // 4. Seed Knowledge Base playbooks if fewer than 3 docs exist
    if (existingWsData.documents.length < 3) {
      dbStore.createDocument({
        workspaceId: wsId,
        uploadedByUserId: adminId,
        title: 'Expense & Purchase Approval Policy',
        fileName: 'Expense_Approval_Policy.txt',
        fileType: 'txt',
        category: 'Finance',
        summary: 'Approval thresholds, receipt requirements, and reimbursement timelines.',
        tags: ['expense', 'purchase', 'policy'],
        content:
          'EXPENSE & PURCHASE POLICY\n1. All travel, equipment, and SaaS purchases require an attached itemized receipt or vendor quote.\n2. Requests over 24 hours old are flagged for immediate Admin review.\n3. Reimbursements are processed in the next payroll cycle once approved.',
        wordCount: 44,
      });
      dbStore.createDocument({
        workspaceId: wsId,
        uploadedByUserId: elena.id,
        title: 'Access Control & Security Review Handbook',
        fileName: 'Security_Access_Handbook.md',
        fileType: 'md',
        category: 'Security',
        summary: 'Least-privilege staging & production access guidelines and expiry rules.',
        tags: ['security', 'access', 'staging'],
        content:
          'ACCESS CONTROL HANDBOOK\n1. Staging database access defaults to read-only for 14 days.\n2. Production log viewer access requires an approved ticket and 30-day review.\n3. No employee may approve their own access request.',
        wordCount: 38,
      });
      dbStore.createDocument({
        workspaceId: wsId,
        uploadedByUserId: samId,
        title: 'Customer Refund & SLA Escalation Guide',
        fileName: 'Customer_Refund_SLA_Guide.txt',
        fileType: 'txt',
        category: 'Operations',
        summary: 'Step-by-step refund validation and support escalation workflow.',
        tags: ['operations', 'refund', 'sla'],
        content:
          'CUSTOMER REFUND GUIDE\n1. Attach customer usage logs before submitting a refund workflow.\n2. Any credit above $250 stays locked until an Admin approves it.\n3. Notify the account owner once the decision is logged.',
        wordCount: 36,
      });
    }

    // Seed welcome/decision notifications
    dbStore.addNotification({
      workspaceId: wsId,
      userId: samId,
      type: 'approval_result',
      title: 'Request approved: Ergonomic Desk Monitor Reimbursement ($320)',
      message: `${adminName} approved your expense request — "Approved under annual workspace stipend."`,
      linkSection: 'my_requests',
    });
    dbStore.addNotification({
      workspaceId: wsId,
      userId: adminId,
      type: 'approval_request',
      title: 'New Access Request from Marcus Okafor',
      message: 'Marcus Okafor submitted "Read-only Staging Database Access for Ticket Triage".',
      linkSection: 'approvals',
    });
  }

  dbStore.checkStalePendingRequests();

  return { workspaceId: wsId, seeded };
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
  const activeWs = userWorkspaces[0]?.workspace;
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

  if (dbStore.isUserSuspended(user.id)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Your account has been deactivated by an administrator.',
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
      workflowTitle: 'Portal Sign-In',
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

export function normalizeRequestItem(apr: DbApproval) {
  const status: PortalRequestStatus =
    apr.status === 'pending' ? 'submitted' : (apr.status as PortalRequestStatus);
  const inferredType: DbRequestType =
    apr.type ||
    (apr.actionType.toLowerCase().includes('expense')
      ? 'expense'
      : apr.actionType.toLowerCase().includes('purchase')
      ? 'purchase'
      : apr.actionType.toLowerCase().includes('time')
      ? 'time_off'
      : apr.actionType.toLowerCase().includes('access')
      ? 'access'
      : apr.actionType.toLowerCase().includes('document')
      ? 'document_signoff'
      : 'workflow');

  return {
    id: apr.id,
    workspaceId: apr.workspaceId,
    workflowId: apr.workflowId || undefined,
    type: inferredType,
    customTypeTitle: apr.customTypeTitle,
    title: apr.title || apr.workflowTitle,
    details: apr.details || apr.reason,
    department: apr.department || apr.integrationTarget || 'Operations',
    urgency: apr.urgency || (apr.riskLevel === 'high' ? 'high' : apr.riskLevel === 'low' ? 'low' : 'medium'),
    dueDate: apr.dueDate,
    attachmentName: apr.attachmentName,
    attachmentData: apr.attachmentData,
    requestedByUserId: apr.requestedByUserId || '',
    requestedByName: apr.requestedBy || 'Team Member',
    status,
    reviewedByUserId: apr.reviewedByUserId,
    reviewedByName: apr.reviewedBy || undefined,
    reviewerComment: apr.reviewerNote || undefined,
    decidedAtMs: apr.decidedAtMs,
    history: apr.history || [],
    comments: apr.comments || [],
    createdAtMs: apr.createdAtMs,
    updatedAtMs: apr.updatedAtMs,
  };
}

function isTaskOverdue(dueDate: string | undefined, status: string, todayStr: string): boolean {
  if (!dueDate || status === 'completed') return false;
  return dueDate < todayStr;
}

export function buildAdminDashboardPayload(workspaceId: string, adminUserId: string) {
  dbStore.checkStalePendingRequests();
  const data = dbStore.getWorkspaceData(workspaceId, adminUserId);
  const now = Date.now();
  const todayStr = getTodayDateString();
  const oneDayMs = 24 * 60 * 60 * 1000;

  const requests = data.approvals.map(normalizeRequestItem);
  const pendingRequests = requests.filter(
    (r) => r.status === 'submitted' || r.status === 'in_review'
  );
  const over24hRequests = pendingRequests.filter((r) => now - r.createdAtMs > oneDayMs);

  const people = data.members.map((m) => {
    const mNameLower = m.name.toLowerCase();
    const mEmailLower = m.email.toLowerCase();
    const memberTasks = data.tasks.filter(
      (t) =>
        t.status !== 'completed' &&
        (t.assignee.toLowerCase() === mNameLower ||
          t.assignee.toLowerCase() === mEmailLower ||
          (t.createdByUserId === m.userId && t.assignee === 'Unassigned'))
    );
    const overdueTasksCount = memberTasks.filter((t) =>
      isTaskOverdue(t.dueDate, t.status, todayStr)
    ).length;
    const pendingRequestsCount = pendingRequests.filter(
      (r) => r.requestedByUserId === m.userId
    ).length;
    const openTasksCount = memberTasks.length;
    const workloadStatus: 'balanced' | 'busy' | 'overloaded' =
      openTasksCount >= 3 || overdueTasksCount >= 2
        ? 'overloaded'
        : openTasksCount === 2
        ? 'busy'
        : 'balanced';

    return {
      id: m.id,
      userId: m.userId,
      name: m.name,
      email: m.email,
      role: (m.roleId === 'Owner' || m.roleId === 'Admin' ? 'Admin' : 'Team') as PortalRole,
      department: m.department,
      status: m.status,
      openTasksCount,
      overdueTasksCount,
      pendingRequestsCount,
      workloadStatus,
      joinedAtMs: m.joinedAtMs,
    };
  });

  const overloadedCount = people.filter(
    (p) => p.status === 'active' && p.workloadStatus === 'overloaded'
  ).length;
  const overdueTasksCount = data.tasks.filter((t) =>
    isTaskOverdue(t.dueDate, t.status, todayStr)
  ).length;
  const blockedWorkCount =
    data.tasks.filter((t) => t.status === 'blocked').length +
    data.workflows.filter((w) => w.status === 'blocked').length;

  const decided = requests.filter(
    (r) => r.status === 'approved' || r.status === 'rejected'
  );
  const approvedCount = decided.filter((r) => r.status === 'approved').length;
  const approvalRate =
    decided.length > 0 ? Math.round((approvedCount / decided.length) * 100) : 0;
  const avgApprovalHours =
    decided.length > 0
      ? Number(
          (
            decided.reduce(
              (acc, r) => acc + Math.max(0.5, ((r.decidedAtMs || r.updatedAtMs) - r.createdAtMs) / 3600000),
              0
            ) / decided.length
          ).toFixed(1)
        )
      : 0;

  const typeLabels: Record<DbRequestType, string> = {
    workflow: 'Workflow',
    expense: 'Expense',
    purchase: 'Purchase',
    time_off: 'Time off',
    access: 'Access',
    document_signoff: 'Document',
    other: 'Other',
  };

  const byTypeMap = new Map<string, number>();
  for (const r of requests) {
    const label = typeLabels[r.type] || 'Other';
    byTypeMap.set(label, (byTypeMap.get(label) || 0) + 1);
  }
  const byType = Array.from(byTypeMap.entries()).map(([name, count]) => ({ name, count }));

  const byPersonMap = new Map<string, number>();
  for (const r of requests) {
    byPersonMap.set(r.requestedByName, (byPersonMap.get(r.requestedByName) || 0) + 1);
  }
  const byPerson = Array.from(byPersonMap.entries()).map(([name, count]) => ({ name, count }));

  // Weekly work completed over last 4 weeks
  const weekMs = 7 * oneDayMs;
  const completedPerWeek = [3, 2, 1, 0].map((weeksAgo) => {
    const start = now - (weeksAgo + 1) * weekMs;
    const end = now - weeksAgo * weekMs;
    const label = weeksAgo === 0 ? 'This week' : `${weeksAgo}w ago`;
    const completedTasks = data.tasks.filter(
      (t) => t.status === 'completed' && t.updatedAtMs >= start && t.updatedAtMs < end
    ).length;
    const completedWorkflows = data.workflows.filter(
      (w) => w.status === 'completed' && w.updatedAtMs >= start && w.updatedAtMs < end
    ).length;
    const approvedReqs = requests.filter(
      (r) => r.status === 'approved' && (r.decidedAtMs || r.updatedAtMs) >= start && (r.decidedAtMs || r.updatedAtMs) < end
    ).length;
    return {
      week: label,
      completed: completedTasks + completedWorkflows + approvedReqs,
    };
  });

  const adminUser = dbStore.findUserById(adminUserId);
  const adminProfile = dbStore.getUserProfile(adminUserId);
  const adminMember = dbStore.getMembership(adminUserId, workspaceId);

  return {
    workspaceId,
    workspaceName: dbStore.getWorkspaceById(workspaceId)?.name || 'Acme Operations',
    currentUser: {
      id: adminUserId,
      name: adminProfile?.displayName || adminUser?.email.split('@')[0] || 'Admin',
      email: adminUser?.email || '',
      department: adminMember?.department || 'Operations',
      role: 'Admin' as const,
      themePreference: adminProfile?.themePreference || 'light',
      notifyApprovals: adminProfile?.notifyApprovals ?? true,
    },
    summary: {
      needsDecisionCount: pendingRequests.length,
      over24hCount: over24hRequests.length,
      overloadedCount,
      totalRequests: requests.length,
      approvalRate,
      avgApprovalHours,
      totalOpenTasks: data.tasks.filter((t) => t.status !== 'completed').length,
      overdueTasksCount,
      blockedWorkCount,
    },
    requests,
    people,
    workflows: data.workflows,
    tasks: data.tasks,
    departments: data.departments.map((d) => d.name),
    teamPermissions: dbStore.getTeamPermissions(workspaceId),
    reports: {
      byType,
      byPerson,
      completedPerWeek,
      approvalRate,
      avgApprovalHours,
    },
    auditLogs: data.auditLogs,
    notifications: data.notifications,
  };
}

export function buildTeamDashboardPayload(workspaceId: string, teamUserId: string) {
  const user = dbStore.findUserById(teamUserId);
  const profile = dbStore.getUserProfile(teamUserId);
  const member = workspaceId ? dbStore.getMembership(teamUserId, workspaceId) : undefined;
  const userName = profile?.displayName || member?.name || user?.email.split('@')[0] || 'Teammate';
  const userNameLower = userName.trim().toLowerCase();
  const userEmailLower = (user?.email || '').trim().toLowerCase();
  const userDeptLower = (member?.department || '').trim().toLowerCase();
  const todayStr = getTodayDateString();

  if (!workspaceId) {
    return {
      workspaceId: '',
      workspaceName: 'Acme Operations',
      currentUser: {
        id: teamUserId,
        name: userName,
        email: user?.email || '',
        department: 'Operations',
        jobTitle: profile?.jobTitle || '',
        role: 'Team' as const,
        themePreference: profile?.themePreference || 'light',
        notifyApprovals: profile?.notifyApprovals ?? true,
      },
      summary: {
        dueTodayCount: 0,
        overdueCount: 0,
        waitingOnAdminCount: 0,
        changesRequestedCount: 0,
        openTasksCount: 0,
        sharedCount: 0,
      },
      myTasks: [],
      myWorkflows: [],
      sharedWorkflows: [],
      myRequests: [],
      documents: [],
      notifications: [],
      departments: ['Operations'],
      stepOwnerOptions: [{ id: teamUserId, name: userName, department: 'Operations' }],
      teamPermissions: dbStore.getTeamPermissions(''),
    };
  }

  const data = dbStore.getWorkspaceData(workspaceId, teamUserId);
  const isSharedWithMe = (w: DbWorkflow) =>
    w.createdByUserId !== teamUserId &&
    (w.sharedWith || []).some(
      (s) =>
        (s.targetType === 'user' &&
          (s.targetId === teamUserId ||
            (userEmailLower && s.targetId.toLowerCase() === userEmailLower))) ||
        (s.targetType === 'department' && userDeptLower && s.targetId.toLowerCase() === userDeptLower)
    );

  const getSharePermission = (w: DbWorkflow): 'view' | 'edit' => {
    const match = (w.sharedWith || []).find(
      (s) =>
        (s.targetType === 'user' &&
          (s.targetId === teamUserId ||
            (userEmailLower && s.targetId.toLowerCase() === userEmailLower))) ||
        (s.targetType === 'department' && userDeptLower && s.targetId.toLowerCase() === userDeptLower)
    );
    return match?.permission || 'view';
  };

  const myWorkflows = data.workflows.filter((w) => w.createdByUserId === teamUserId);
  const sharedWorkflows = data.workflows
    .filter((w) => isSharedWithMe(w))
    .map((w) => ({
      ...w,
      sharedWithMe: true,
      sharePermission: getSharePermission(w),
    }));

  const accessibleWorkflowIds = new Set([
    ...myWorkflows.map((w) => w.id),
    ...sharedWorkflows.map((w) => w.id),
  ]);

  const myTasks = data.tasks.filter(
    (t) =>
      t.createdByUserId === teamUserId ||
      t.assignee.toLowerCase() === userNameLower ||
      (userEmailLower && t.assignee.toLowerCase() === userEmailLower) ||
      (t.workflowId && accessibleWorkflowIds.has(t.workflowId) && t.assignee === userName)
  );

  const myRequests = data.approvals
    .filter((a) => a.requestedByUserId === teamUserId)
    .map(normalizeRequestItem);

  const openTasks = myTasks.filter((t) => t.status !== 'completed');
  const dueTodayCount = openTasks.filter((t) => t.dueDate === todayStr).length;
  const overdueCount = openTasks.filter((t) =>
    isTaskOverdue(t.dueDate, t.status, todayStr)
  ).length;
  const waitingOnAdminCount = myRequests.filter(
    (r) => r.status === 'submitted' || r.status === 'in_review'
  ).length;
  const changesRequestedCount = myRequests.filter(
    (r) => r.status === 'changes_requested'
  ).length;

  return {
    workspaceId,
    workspaceName: dbStore.getWorkspaceById(workspaceId)?.name || 'Acme Operations',
    currentUser: {
      id: teamUserId,
      name: userName,
      email: user?.email || '',
      department: member?.department || 'Operations',
      jobTitle: profile?.jobTitle || '',
      role: 'Team' as const,
      themePreference: profile?.themePreference || 'light',
      notifyApprovals: profile?.notifyApprovals ?? true,
    },
    summary: {
      dueTodayCount,
      overdueCount,
      waitingOnAdminCount,
      changesRequestedCount,
      openTasksCount: openTasks.length,
      sharedCount: sharedWorkflows.length,
    },
    myTasks,
    myWorkflows,
    sharedWorkflows,
    myRequests,
    documents: data.documents,
    notifications: data.notifications,
    departments: data.departments.map((d) => d.name),
    // Lightweight name/department picker only (no emails, roles, or statuses exposed to Team)
    stepOwnerOptions: data.members
      .filter((m) => m.status === 'active')
      .map((m) => ({ id: m.userId, name: m.name, department: m.department })),
    teamPermissions: dbStore.getTeamPermissions(workspaceId),
  };
}

export function checkTeamPermissionFlag(
  workspaceId: string,
  flag: keyof DbTeamPermissions,
  errorMessage: string
): void {
  const perms = dbStore.getTeamPermissions(workspaceId);
  if (!perms[flag]) {
    const err = new Error(errorMessage) as Error & { statusCode?: number };
    err.statusCode = 403;
    throw err;
  }
}

export const REQUEST_TYPE_PERMISSION_MAP: Record<DbRequestType, keyof DbTeamPermissions> = {
  workflow: 'canSubmitWorkflowRequests',
  expense: 'canSubmitExpenseRequests',
  purchase: 'canSubmitPurchaseRequests',
  time_off: 'canSubmitTimeOffRequests',
  access: 'canSubmitAccessRequests',
  document_signoff: 'canSubmitDocumentSignoffRequests',
  other: 'canSubmitOtherRequests',
};
