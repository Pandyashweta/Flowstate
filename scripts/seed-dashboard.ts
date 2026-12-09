import { refreshWorkspaceDashboard } from '../server/dashboardService';
import { dbStore, makeId } from '../server/db';
import { evaluateImmediateAlerts, runOwnerDigestForWorkspace } from '../server/insightService';

async function main() {
  await dbStore.init();
  const workspaces = dbStore.listAllWorkspaces();

  let ws = workspaces[0];
  if (!ws) {
    console.log('No workspace found; creating a demo account and personal workspace...');
    const reg = dbStore.createUser({
      email: 'owner@flowstate.local',
      password: 'Password123!',
      displayName: 'Alex Mercer',
      authProvider: 'email',
      emailVerified: true,
    });
    ws = dbStore.createPersonalWorkspace(reg.user.id, "Alex's Operations");
  }

  const now = Date.now();
  const day = 86400000;

  const sampleWorkflows = [
    {
      title: 'Q4 Security Access Audit',
      description: 'Review IAM permissions and rotate stale service tokens.',
      category: 'Security',
      status: 'completed',
      priority: 'high',
      recommendedTeam: 'Security Ops',
      triggerType: 'scheduled',
      steps: ['Export IAM inventory', 'Flag inactive keys', 'Revoke expired tokens'],
    },
    {
      title: 'Vendor Onboarding & Legal Gate',
      description: 'Collect SOC2 artifacts and route MSA for owner approval.',
      category: 'Legal',
      status: 'awaiting_approval',
      priority: 'high',
      recommendedTeam: 'Procurement',
      triggerType: 'manual',
      steps: ['Verify SOC2 report', 'Run security questionnaire', 'Owner sign-off'],
    },
    {
      title: 'Weekly Engineering Release Checklist',
      description: 'Verify CI checks, changelog, and production smoke tests.',
      category: 'Engineering',
      status: 'in_progress',
      priority: 'medium',
      recommendedTeam: 'Platform',
      triggerType: 'scheduled',
      steps: ['Check CI green', 'Publish release notes', 'Run smoke tests'],
    },
    {
      title: 'Billing Webhook Reconciliation',
      description: 'Sync Stripe invoice events with internal ledger.',
      category: 'Finance',
      status: 'failed',
      priority: 'critical',
      recommendedTeam: 'FinOps',
      triggerType: 'webhook',
      steps: ['Fetch Stripe events', 'Match ledger IDs', 'Post reconciliation summary'],
    },
    {
      title: 'Customer Support SLA Triage',
      description: 'Categorize P1 tickets and assign on-call owners.',
      category: 'Support',
      status: 'completed',
      priority: 'high',
      recommendedTeam: 'Customer Ops',
      triggerType: 'manual',
      steps: ['Parse incoming queue', 'Match runbook', 'Assign responder'],
    },
  ];

  const createdIds: string[] = [];
  for (const wf of sampleWorkflows) {
    const created = dbStore.createWorkflow({
      workspaceId: ws.id,
      createdByUserId: ws.ownerId,
      title: wf.title,
      description: wf.description,
      category: wf.category,
      status: wf.status,
      priority: wf.priority,
      recommendedTeam: wf.recommendedTeam,
      triggerType: wf.triggerType,
      durationMs: 420,
      steps: wf.steps,
      ragSources: [],
    });
    createdIds.push(created.id);
  }

  // Create realistic tasks
  const taskSpecs = [
    { title: 'Rotate stale IAM keys', status: 'completed', priority: 'high', wfIdx: 0 },
    { title: 'Archive Q3 audit export', status: 'completed', priority: 'medium', wfIdx: 0 },
    { title: 'Approve Vendor MSA payload', status: 'todo', priority: 'high', wfIdx: 1 },
    { title: 'Verify staging smoke tests', status: 'in_progress', priority: 'medium', wfIdx: 2 },
    { title: 'Inspect Stripe 401 webhook error', status: 'todo', priority: 'critical', wfIdx: 3 },
  ];

  for (const t of taskSpecs) {
    dbStore.createTask({
      workspaceId: ws.id,
      workflowId: createdIds[t.wfIdx] || '',
      createdByUserId: ws.ownerId,
      title: t.title,
      description: 'Seeded operational task',
      assignee: 'Owner',
      department: 'Operations',
      priority: t.priority,
      status: t.status,
      dueDate: new Date(now + 2 * day).toISOString().slice(0, 10),
      dependencies: [],
      comments: [],
      requiresApproval: false,
    });
  }

  // Seed 7 days of audit log execution history
  const logEvents: Array<{ daysAgo: number; title: string; status: 'success' | 'pending' | 'failed' }> = [
    { daysAgo: 6, title: 'Q4 Security Access Audit', status: 'success' },
    { daysAgo: 5, title: 'Customer Support SLA Triage', status: 'success' },
    { daysAgo: 4, title: 'Weekly Engineering Release Checklist', status: 'success' },
    { daysAgo: 3, title: 'Vendor Onboarding & Legal Gate', status: 'pending' },
    { daysAgo: 2, title: 'Billing Webhook Reconciliation', status: 'failed' },
    { daysAgo: 1, title: 'Billing Webhook Reconciliation', status: 'failed' },
    { daysAgo: 0, title: 'Customer Support SLA Triage', status: 'success' },
  ];

  for (const ev of logEvents) {
    const log = dbStore.addAuditLog({
      workspaceId: ws.id,
      actorUserId: ws.ownerId,
      actorName: 'Workspace Scheduler',
      workflowId: createdIds[0] || makeId('wf'),
      workflowTitle: ev.title,
      eventType: `WORKFLOW_${ev.status.toUpperCase()}`,
      summary: `Seeded ${ev.status} run for ${ev.title}.`,
      status: ev.status,
      isSimulated: false,
      durationMs: 310,
    });
    log.createdAtMs = now - ev.daysAgo * day;
  }

  const refreshRes = await refreshWorkspaceDashboard(ws.id, {
    triggerSource: 'manual',
    idempotencyKey: `seed:${ws.id}:${now}`,
  });

  if (refreshRes.summary) {
    await evaluateImmediateAlerts(refreshRes.summary);
    await runOwnerDigestForWorkspace(refreshRes.summary, `seed-digest:${ws.id}:${now}`);
  }

  console.log(`Seeded workspace "${ws.name}" (${ws.id}) successfully.`);
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
