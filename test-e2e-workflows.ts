import assert from 'assert';
import { dbStore } from './server/db';
import { computeUnifiedWorkspaceMetrics } from './src/lib/workspaceMetrics';

async function run() {
  await dbStore.init();

  const suffix = Date.now();
  const adminReg = dbStore.createUser({
    email: `admin-${suffix}@test.local`,
    password: 'Password123!',
    displayName: 'Admin Tester',
    authProvider: 'email',
    emailVerified: true,
  });
  const teamReg = dbStore.createUser({
    email: `team-${suffix}@test.local`,
    password: 'Password123!',
    displayName: 'Team Tester',
    authProvider: 'email',
    emailVerified: true,
  });

  const adminWs = dbStore.createPersonalWorkspace(adminReg.user.id, 'Admin WS');
  const teamWs = dbStore.createPersonalWorkspace(teamReg.user.id, 'Team WS');

  // 1. Create workflow with steps
  const wf = dbStore.createWorkflow({
    workspaceId: adminWs.id,
    createdByUserId: adminReg.user.id,
    title: 'Deploy Audit',
    description: 'Audit deployment',
    category: 'IT Operations',
    status: 'draft',
    priority: 'high',
    recommendedTeam: 'IT Operations',
    triggerType: 'manual',
    durationMs: 0,
    steps: ['Step A', 'Step B'],
    ragSources: [],
  });
  assert.strictEqual(wf.status, 'draft');
  assert.strictEqual(wf.stepItems?.length, 2);

  // 2. Complete first step -> auto-transitions to in_progress
  const updatedSteps = wf.stepItems!.map((s, i) =>
    i === 0 ? { ...s, status: 'completed' as const } : s
  );
  const inProg = dbStore.updateWorkflow(adminWs.id, wf.id, { stepItems: updatedSteps });
  assert.strictEqual(inProg.status, 'in_progress');
  assert(inProg.startedAtMs, 'startedAtMs must be recorded');

  // 3. Share workflow with Team user -> appears in Team user's getWorkspaceData
  dbStore.shareWorkflow(adminWs.id, wf.id, {
    targetType: 'user',
    targetId: teamReg.user.email,
    targetLabel: teamReg.user.email,
    permission: 'edit',
    sharedByUserId: adminReg.user.id,
    sharedByName: 'Admin Tester',
  });
  const teamView = dbStore.getWorkspaceData(teamWs.id, teamReg.user.id);
  const sharedItem = teamView.workflows.find((w) => w.id === wf.id);
  assert(sharedItem, 'Shared workflow must appear in recipient workspace');
  assert.strictEqual(sharedItem.sharedWithMe, true);
  assert.strictEqual(sharedItem.sharePermission, 'edit');

  // 4. Submit for approval & verify self-approval is blocked
  const { approval } = dbStore.submitWorkflowForApproval({
    workspaceId: adminWs.id,
    workflowId: wf.id,
    requestedByUserId: teamReg.user.id,
    requestedByName: 'Team Tester',
    reason: 'Ready for review',
  });
  assert.throws(
    () => dbStore.resolveApproval(adminWs.id, approval.id, 'approved', 'Team Tester', 'Self', teamReg.user.id),
    /cannot approve or reject your own request/i
  );

  // 5. Admin approves -> workflow completes
  dbStore.resolveApproval(adminWs.id, approval.id, 'approved', 'Admin Tester', 'Looks good', adminReg.user.id);
  const adminView = dbStore.getWorkspaceData(adminWs.id, adminReg.user.id);
  const completedWf = adminView.workflows.find((w) => w.id === wf.id)!;
  assert.strictEqual(completedWf.status, 'completed');

  // 6. Verify unified metric math matches across Home, Workflows, and Analytics
  const metrics = computeUnifiedWorkspaceMetrics(
    adminView.workflows as unknown as import('./src/types').Workflow[],
    adminView.tasks as unknown as import('./src/types').TaskItem[],
    adminView.approvals as unknown as import('./src/types').ApprovalItem[]
  );
  assert.strictEqual(metrics.totalWorkflows, 1);
  assert.strictEqual(metrics.completedWorkflows, 1);
  assert.strictEqual(metrics.completionRate, 100);
  assert.strictEqual(metrics.failedWorkflows, 0);

  console.log('All workflow, sharing, approval & unified metric tests passed!');
}

run().catch((err) => {
  console.error('E2E workflow test failed:', err);
  process.exit(1);
});
