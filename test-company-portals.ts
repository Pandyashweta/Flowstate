import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { dbStore } from './server/db';
import {
  authenticateRoleLogin,
  buildAdminDashboardPayload,
  buildTeamDashboardPayload,
  checkTeamPermissionFlag,
  ensureRolePortalSeeded,
  ensureUserInPrimaryCompanyWorkspace,
  isDemoCredentialsEnabled,
  REQUEST_TYPE_PERMISSION_MAP,
  resetAllRateLimitsForTest,
  resolveUserPortalRole,
} from './server/rolePortalService';

async function runTests() {
  const dbPath = path.resolve(process.cwd(), 'data', 'flowstate-db.json');
  const backup = fs.existsSync(dbPath) ? fs.readFileSync(dbPath, 'utf-8') : null;
  try {
    // Run against seeded workspace
    await dbStore.init();
  const seeded = ensureRolePortalSeeded();
  const wsId = seeded.workspaceId;
  assert(wsId, 'Primary company workspace must be seeded');
  resetAllRateLimitsForTest();

  // 1. Seed data verification: 2 demo + 4 extra members = 6+, 12+ requests, 8+ tasks, 5+ workflows (2 shared)
  const adminUser = dbStore.findUserByEmail('admin@demo.com')!;
  const teamUser = dbStore.findUserByEmail('team@demo.com')!;
  assert(adminUser && teamUser, 'Demo admin and team users must exist');

  const adminPayload0 = buildAdminDashboardPayload(wsId, adminUser.id);
  assert(adminPayload0.people.length >= 6, `Expected >=6 people, got ${adminPayload0.people.length}`);
  assert(adminPayload0.requests.length >= 12, `Expected >=12 requests, got ${adminPayload0.requests.length}`);
  assert(adminPayload0.tasks.length >= 8, `Expected >=8 tasks, got ${adminPayload0.tasks.length}`);
  assert(adminPayload0.workflows.length >= 5, `Expected >=5 workflows, got ${adminPayload0.workflows.length}`);
  assert(
    adminPayload0.workflows.filter((w) => (w.sharedWith || []).length > 0).length >= 2,
    'Expected at least 2 shared workflows'
  );
  assert(adminPayload0.summary.over24hCount >= 2, 'Expected >=2 requests over 24h old');

  // 2. Demo credentials flag
  process.env.SHOW_DEMO_CREDENTIALS = 'false';
  assert.strictEqual(isDemoCredentialsEnabled(), false);
  process.env.SHOW_DEMO_CREDENTIALS = 'true';
  assert.strictEqual(isDemoCredentialsEnabled(), true);

  // 3. Self-registration always makes a Team member and resolves to /team
  const suffix = Date.now();
  const reg = dbStore.createUser({
    email: `new-hire-${suffix}@test.local`,
    password: 'Password123!',
    displayName: 'New Hire',
    authProvider: 'email',
    emailVerified: true,
  });
  ensureUserInPrimaryCompanyWorkspace(reg.user.id);
  const regResolved = resolveUserPortalRole(reg.user.id);
  assert.strictEqual(regResolved.role, 'Team', 'Self-registered user must be Team');
  assert.strictEqual(regResolved.redirectTo, '/team', 'Self-registered user must go to /team');

  // 4. Team creates a custom "other" request -> appears immediately in Admin inbox
  const createdReq = dbStore.createRequest({
    workspaceId: wsId,
    type: 'other',
    customTypeTitle: 'Travel Exception',
    title: `Test Request ${suffix}`,
    details: 'Need approval for client workshop flight.',
    department: 'Operations',
    urgency: 'high',
    dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    attachmentName: 'flight.pdf',
    requestedByUserId: teamUser.id,
    requestedByName: 'Sam Rivera',
  });
  const adminPayload1 = buildAdminDashboardPayload(wsId, adminUser.id);
  assert(
    adminPayload1.requests.some((r) => r.id === createdReq.id && r.status === 'submitted'),
    'New Team request must appear in Admin inbox immediately'
  );

  // 5. Consistency across views: Admin summary matches pending filter count
  const pendingFromList = adminPayload1.requests.filter(
    (r) => r.status === 'submitted' || r.status === 'in_review'
  ).length;
  assert.strictEqual(
    adminPayload1.summary.needsDecisionCount,
    pendingFromList,
    'Summary pending count must equal filtered inbox pending count'
  );

  // 6. Reject requires a reason
  assert.throws(
    () =>
      dbStore.resolveApproval(
        wsId,
        createdReq.id,
        'rejected',
        'Maya Patel',
        '',
        adminUser.id
      ),
    /reason is required/i
  );

  // 7. Team cannot approve anything or mutate locked workflows
  const teamAuth = authenticateRoleLogin('team@demo.com', 'Team@12345', '127.0.0.1');
  assert.strictEqual(teamAuth.ok, true);
  assert.strictEqual(teamAuth.redirectTo, '/team');
  const lockedWf = adminPayload1.workflows.find((w) => w.status === 'awaiting_approval');
  if (lockedWf) {
    assert.throws(
      () =>
        dbStore.updateWorkflow(
          wsId,
          lockedWf.id,
          { status: 'approved' },
          { userId: lockedWf.createdByUserId, isAdmin: false }
        ),
      /locked|Forbidden/i
    );
  }

  // 8. Admin cannot approve their own request
  const adminOwnReq = dbStore.createRequest({
    workspaceId: wsId,
    type: 'expense',
    title: `Admin Own Expense ${suffix}`,
    details: 'Conference ticket',
    department: 'Operations',
    urgency: 'low',
    requestedByUserId: adminUser.id,
    requestedByName: 'Maya Patel',
  });
  assert.throws(
    () =>
      dbStore.resolveApproval(
        wsId,
        adminOwnReq.id,
        'approved',
        'Maya Patel',
        'Self approve',
        adminUser.id
      ),
    /cannot approve or reject your own request/i
  );

  // 9. Bulk-approve 3 requests -> Team sees updated status and gets notified
  const extraReqA = dbStore.createRequest({
    workspaceId: wsId,
    type: 'purchase',
    title: `Bulk Purchase A ${suffix}`,
    details: 'Keyboard',
    department: 'Operations',
    urgency: 'low',
    requestedByUserId: teamUser.id,
    requestedByName: 'Sam Rivera',
  });
  const extraReqB = dbStore.createRequest({
    workspaceId: wsId,
    type: 'access',
    title: `Bulk Access B ${suffix}`,
    details: 'Analytics viewer',
    department: 'Operations',
    urgency: 'medium',
    requestedByUserId: teamUser.id,
    requestedByName: 'Sam Rivera',
  });

  for (const id of [createdReq.id, extraReqA.id, extraReqB.id]) {
    dbStore.resolveApproval(wsId, id, 'approved', 'Maya Patel', 'Bulk approved', adminUser.id);
  }
  const teamViewAfter = buildTeamDashboardPayload(wsId, teamUser.id);
  for (const id of [createdReq.id, extraReqA.id, extraReqB.id]) {
    const found = teamViewAfter.myRequests.find((r) => r.id === id);
    assert.strictEqual(found?.status, 'approved', `Request ${id} must be approved in Team view`);
  }
  assert(
    teamViewAfter.notifications.some((n) => n.title.includes(createdReq.title || createdReq.workflowTitle)),
    'Team member must be notified when request is decided'
  );

  // 10. Team permission toggle blocks when turned off
  dbStore.updateTeamPermissions(wsId, { canSubmitExpenseRequests: false });
  assert.throws(
    () =>
      checkTeamPermissionFlag(
        wsId,
        REQUEST_TYPE_PERMISSION_MAP.expense,
        'Expense requests disabled'
      ),
    /disabled/i
  );
  dbStore.updateTeamPermissions(wsId, { canSubmitExpenseRequests: true });

  // 11. Team isolation: Team payload does not contain other people's private requests
  assert(
    teamViewAfter.myRequests.every((r) => r.requestedByUserId === teamUser.id),
    'Team myRequests must only include own requests'
  );
  assert.strictEqual((teamViewAfter as Record<string, unknown>).auditLogs, undefined);
  assert.strictEqual((teamViewAfter as Record<string, unknown>).reports, undefined);

    console.log('All company portal acceptance tests passed!');
  } finally {
    if (backup !== null) {
      fs.writeFileSync(dbPath, backup, 'utf-8');
    }
  }
}

runTests().catch((err) => {
  console.error('Company portal tests failed:', err);
  process.exit(1);
});
