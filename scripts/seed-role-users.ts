import dotenv from 'dotenv';
import { dbStore } from '../server/db';
import { ensureRolePortalSeeded } from '../server/rolePortalService';

dotenv.config();

async function main() {
  await dbStore.init();
  const { workspaceId, seeded } = ensureRolePortalSeeded();

  if (!workspaceId) {
    console.log(
      'Set SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD and SEED_TEAM_EMAIL / SEED_TEAM_PASSWORD in .env first.'
    );
    return;
  }

  const wsData = dbStore.getWorkspaceData(workspaceId, dbStore.getWorkspaceById(workspaceId)!.ownerId);
  if (wsData.workflows.length === 0) {
    const ownerId = dbStore.getWorkspaceById(workspaceId)!.ownerId;
    const wf = dbStore.createWorkflow({
      workspaceId,
      createdByUserId: ownerId,
      title: 'Vendor Access Provisioning',
      description: 'Grant temporary staging access and await admin sign-off.',
      category: 'Operations',
      status: 'awaiting_approval',
      priority: 'high',
      recommendedTeam: 'Operations',
      triggerType: 'manual',
      durationMs: 220,
      steps: ['Verify request', 'Route for admin approval'],
      ragSources: [],
    });

    dbStore.createTask({
      workspaceId,
      workflowId: wf.id,
      createdByUserId: ownerId,
      title: 'Prepare vendor staging credentials',
      description: 'Assigned to Team Member',
      assignee: 'Team Member',
      department: 'Operations',
      priority: 'high',
      status: 'in_progress',
      dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      dependencies: [],
      comments: [],
      requiresApproval: true,
    });
  }

  console.log(
    `Role portal seed complete for workspace ${workspaceId}. Newly created users: ${
      seeded.length > 0 ? seeded.join(', ') : 'already existed'
    }`
  );
}

main().catch((err) => {
  console.error('Role seed failed:', err);
  process.exit(1);
});
