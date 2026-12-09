import dotenv from 'dotenv';
import { refreshWorkspaceDashboard } from '../server/dashboardService';
import { dbStore } from '../server/db';
import { ensureRolePortalSeeded } from '../server/rolePortalService';

dotenv.config();

async function main() {
  process.env.SEED_ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@demo.com';
  process.env.SEED_ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'Admin@12345';
  process.env.SEED_ADMIN_NAME = process.env.SEED_ADMIN_NAME || 'Workspace Admin';
  process.env.SEED_TEAM_EMAIL = process.env.SEED_TEAM_EMAIL || 'team@demo.com';
  process.env.SEED_TEAM_PASSWORD = process.env.SEED_TEAM_PASSWORD || 'Team@12345';
  process.env.SEED_TEAM_NAME = process.env.SEED_TEAM_NAME || 'Team Member';

  await dbStore.init();
  const { workspaceId } = ensureRolePortalSeeded();
  if (!workspaceId) throw new Error('Workspace could not be initialized.');

  const adminUser = dbStore.findUserByEmail(process.env.SEED_ADMIN_EMAIL)!;
  const teamUser = dbStore.findUserByEmail(process.env.SEED_TEAM_EMAIL)!;
  const now = Date.now();
  const day = 86400000;

  // 6 sample workflows in different states
  const wfSpecs = [
    {
      title: 'Q4 Security Access Audit',
      category: 'IT Operations',
      status: 'completed',
      priority: 'high',
      steps: ['Export IAM roster', 'Review inactive keys', 'Revoke unused tokens'],
      startedAtMs: now - 5 * 3600000,
      completedAtMs: now - 3600000,
      shareWithTeam: 'view' as const,
    },
    {
      title: 'Vendor Onboarding & Security Check',
      category: 'IT Operations',
      status: 'in_progress',
      priority: 'medium',
      steps: ['Collect SOC2 report', 'Verify data retention', 'Sign off checklist'],
      startedAtMs: now - 2 * 3600000,
      shareWithTeam: 'edit' as const,
    },
    {
      title: 'Production Firewall Rule Update',
      category: 'IT Operations',
      status: 'awaiting_approval',
      priority: 'high',
      steps: ['Draft rule diff', 'Peer review', 'Admin approval'],
    },
    {
      title: 'New Hire Laptop Provisioning',
      category: 'HR Management',
      status: 'draft',
      priority: 'low',
      steps: ['Order hardware', 'Configure SSO', 'Ship to employee'],
    },
    {
      title: 'Customer SSO Migration',
      category: 'Customer Support',
      status: 'blocked',
      priority: 'high',
      blockedReason: 'Waiting on customer IdP metadata XML',
      steps: ['Request metadata', 'Update SAML config', 'Test login'],
    },
    {
      title: 'Nightly Billing Sync',
      category: 'Billing & Finance',
      status: 'failed',
      priority: 'critical',
      steps: ['Fetch invoices', 'Reconcile ledger', 'Post summary'],
    },
  ];

  const createdWfs = [];
  for (const spec of wfSpecs) {
    const wf = dbStore.createWorkflow({
      workspaceId,
      createdByUserId: adminUser.id,
      ownerName: 'Workspace Admin',
      title: spec.title,
      description: `${spec.title} workflow in ${spec.category}.`,
      category: spec.category,
      status: spec.status,
      priority: spec.priority,
      recommendedTeam: spec.category,
      triggerType: 'manual',
      durationMs: spec.completedAtMs && spec.startedAtMs ? spec.completedAtMs - spec.startedAtMs : 0,
      startedAtMs: spec.startedAtMs,
      completedAtMs: spec.completedAtMs,
      blockedReason: spec.blockedReason,
      steps: spec.steps,
      ragSources: [],
      dueDate: new Date(now + 3 * day).toISOString().slice(0, 10),
    });

    if (spec.shareWithTeam) {
      dbStore.shareWorkflow(workspaceId, wf.id, {
        targetType: 'user',
        targetId: teamUser.email,
        targetLabel: `Team Member (${teamUser.email})`,
        permission: spec.shareWithTeam,
        sharedByUserId: adminUser.id,
        sharedByName: 'Workspace Admin',
      });
    }
    createdWfs.push(wf);
  }

  // 3 pending approvals
  for (let i = 0; i < 3; i++) {
    const targetWf = createdWfs[i % createdWfs.length];
    dbStore.submitWorkflowForApproval({
      workspaceId,
      workflowId: targetWf.id,
      requestedByUserId: teamUser.id,
      requestedByName: 'Team Member',
      reason: `Requesting admin review for ${targetWf.title}`,
    });
  }

  // 10 tasks across Today, This week, Later, and Completed
  const taskOffsets = [0, 0, 0, 2, 3, 5, 10, 14, -1, -2];
  for (let i = 0; i < 10; i++) {
    const isDone = i >= 8;
    dbStore.createTask({
      workspaceId,
      workflowId: createdWfs[i % createdWfs.length].id,
      createdByUserId: i % 2 === 0 ? teamUser.id : adminUser.id,
      title: `Operational task #${i + 1}: ${createdWfs[i % createdWfs.length].title}`,
      description: 'Sample seeded task',
      assignee: i % 2 === 0 ? 'Team Member' : 'Workspace Admin',
      department: createdWfs[i % createdWfs.length].category,
      priority: i < 3 ? 'high' : 'medium',
      status: isDone ? 'completed' : i < 3 ? 'in_progress' : 'todo',
      dueDate: new Date(now + taskOffsets[i] * day).toISOString().slice(0, 10),
      dependencies: [],
      comments: [],
      requiresApproval: false,
    });
  }

  await refreshWorkspaceDashboard(workspaceId, { triggerSource: 'manual' });
  console.log(
    `Seeded 2 users, ${createdWfs.length} workflows (2 shared), 3 pending approvals, and 10 tasks in ${workspaceId}.`
  );
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
