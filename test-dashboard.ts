import assert from 'assert';
import {
  computeDashboardSummary,
  refreshWorkspaceDashboard,
  validateDashboardSummary,
} from './server/dashboardService';
import { dbStore } from './server/db';
import { buildOwnerDigest, evaluateImmediateAlerts } from './server/insightService';

async function runTests() {
  await dbStore.init();

  // 1. Empty workspace test
  const uniqueEmail = `test-dash-${Date.now()}@flowstate.local`;
  const reg = dbStore.createUser({
    email: uniqueEmail,
    password: 'Password123!',
    displayName: 'Test Owner',
    authProvider: 'email',
    emailVerified: true,
  });
  const ws = dbStore.createPersonalWorkspace(reg.user.id, 'Empty Test Workspace');

  const emptyRefresh = await refreshWorkspaceDashboard(ws.id, {
    triggerSource: 'manual',
    idempotencyKey: `test-empty:${ws.id}`,
  });
  assert.strictEqual(emptyRefresh.status, 'succeeded', 'Empty workspace refresh should succeed');
  assert(emptyRefresh.summary, 'Summary should be returned');
  assert.strictEqual(emptyRefresh.summary.totalWorkflows, 0);
  assert.strictEqual(emptyRefresh.summary.completionRate, 0);

  const nudge = buildOwnerDigest(emptyRefresh.summary, `test-nudge:${ws.id}`);
  assert.strictEqual(
    nudge.kind,
    'onboarding_nudge',
    'Empty workspace must produce an onboarding nudge instead of an empty report'
  );

  // 2. Duplicate / idempotent job run test
  const dupRefresh = await refreshWorkspaceDashboard(ws.id, {
    triggerSource: 'scheduled',
    idempotencyKey: `test-empty:${ws.id}`,
  });
  assert.strictEqual(
    dupRefresh.status,
    'skipped',
    'Duplicate idempotencyKey should be skipped without recomputing'
  );

  // 3. Populate data & verify totals + validation + rollback on failure
  const wf1 = dbStore.createWorkflow({
    workspaceId: ws.id,
    createdByUserId: reg.user.id,
    title: 'Invoice Sync',
    description: 'Sync invoices',
    category: 'Finance',
    status: 'completed',
    priority: 'medium',
    recommendedTeam: 'FinOps',
    triggerType: 'manual',
    durationMs: 150,
    steps: ['Step 1'],
    ragSources: [],
  });
  const wf2 = dbStore.createWorkflow({
    workspaceId: ws.id,
    createdByUserId: reg.user.id,
    title: 'Failed Webhook',
    description: 'Webhook run',
    category: 'Engineering',
    status: 'failed',
    priority: 'high',
    recommendedTeam: 'Platform',
    triggerType: 'webhook',
    durationMs: 250,
    steps: ['Step 1'],
    ragSources: [],
  });

  const goodRefresh = await refreshWorkspaceDashboard(ws.id, {
    triggerSource: 'event',
    idempotencyKey: `test-pop:${ws.id}`,
  });
  assert.strictEqual(goodRefresh.status, 'succeeded');
  assert.strictEqual(goodRefresh.summary?.totalWorkflows, 2);
  assert.strictEqual(goodRefresh.summary?.completedWorkflows, 1);
  assert.strictEqual(goodRefresh.summary?.failedWorkflows, 1);
  assert.strictEqual(goodRefresh.summary?.completionRate, 50);

  // 4. Validation failure retains last good snapshot
  const failedRefresh = await refreshWorkspaceDashboard(ws.id, {
    triggerSource: 'manual',
    idempotencyKey: `test-fail:${ws.id}`,
    simulateValidationFailure: true,
  });
  assert.strictEqual(failedRefresh.status, 'failed');
  assert.strictEqual(
    failedRefresh.summary?.totalWorkflows,
    2,
    'Last good summary must be preserved when validation fails'
  );

  // 5. Negative count guard check
  const computed = computeDashboardSummary(ws.id, reg.user.id);
  computed.failedWorkflows = -1;
  assert.throws(() => validateDashboardSummary(computed, Date.now()), /cannot be negative/);

  // 6. Immediate alert + digest generation checks
  const alerts = await evaluateImmediateAlerts(goodRefresh.summary!);
  assert(alerts.length >= 1, 'Failed workflow (>10% failure rate) should trigger immediate alert');

  const digest = buildOwnerDigest(goodRefresh.summary!, `test-digest:${ws.id}`);
  assert.strictEqual(digest.kind, 'digest');
  assert.strictEqual(digest.headlineMetrics.length, 3);
  assert(
    digest.possibleReason?.startsWith('Possible reason:'),
    'Digest must hedge possible reasons rather than stating causes as fact'
  );
  assert(digest.suggestedActions.length >= 1 && digest.suggestedActions.length <= 3);

  // Cleanup test user/workspace
  dbStore.deleteWorkflow(ws.id, wf1.id);
  dbStore.deleteWorkflow(ws.id, wf2.id);

  console.log('All dashboard & insight tests passed!');
}

runTests().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
