import { ApprovalItem, TaskItem, Workflow } from '../types';

export interface UnifiedWorkspaceMetrics {
  totalWorkflows: number;
  activeWorkflows: number;
  awaitingApprovalWorkflows: number;
  blockedWorkflows: number;
  completedWorkflows: number;
  failedWorkflows: number;
  completionRate: number;
  pendingApprovals: number;
  totalTasks: number;
  completedTasks: number;
  openTasks: number;
  avgCompletionMs: number | null;
  avgCompletionLabel: string;
}

export function formatDurationHuman(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) {
    return 'No finished workflows yet';
  }
  const hours = ms / 3600000;
  if (hours < 1) {
    const mins = Math.max(1, Math.round(ms / 60000));
    return `${mins} min${mins === 1 ? '' : 's'}`;
  }
  if (hours < 24) {
    return `${hours.toFixed(1)} hrs`;
  }
  const days = hours / 24;
  return `${days.toFixed(1)} days`;
}

export function computeUnifiedWorkspaceMetrics(
  workflows: Workflow[],
  tasks: TaskItem[],
  approvals: ApprovalItem[]
): UnifiedWorkspaceMetrics {
  const totalWorkflows = workflows.length;
  const completedWorkflows = workflows.filter((w) => w.status === 'completed').length;
  const activeWorkflows = workflows.filter(
    (w) => w.status === 'in_progress' || w.status === 'approved'
  ).length;
  const awaitingApprovalWorkflows = workflows.filter(
    (w) => w.status === 'awaiting_approval'
  ).length;
  const blockedWorkflows = workflows.filter((w) => w.status === 'blocked').length;
  const failedWorkflows = workflows.filter((w) => w.status === 'failed').length;

  const completionRate =
    totalWorkflows > 0 ? Math.round((completedWorkflows / totalWorkflows) * 100) : 0;

  const pendingApprovals = approvals.filter((a) => a.status === 'pending').length;
  const totalTasks = tasks.length;
  const completedTasks = tasks.filter((t) => t.status === 'completed').length;
  const openTasks = Math.max(0, totalTasks - completedTasks);

  const durations: number[] = [];
  for (const wf of workflows) {
    if (wf.status === 'completed') {
      if (wf.completedAtMs && wf.startedAtMs && wf.completedAtMs >= wf.startedAtMs) {
        durations.push(wf.completedAtMs - wf.startedAtMs);
      } else if (wf.durationMs > 0) {
        durations.push(wf.durationMs);
      }
    }
  }

  const avgCompletionMs =
    durations.length > 0
      ? Math.round(durations.reduce((acc, v) => acc + v, 0) / durations.length)
      : null;

  return {
    totalWorkflows,
    activeWorkflows,
    awaitingApprovalWorkflows,
    blockedWorkflows,
    completedWorkflows,
    failedWorkflows,
    completionRate,
    pendingApprovals,
    totalTasks,
    completedTasks,
    openTasks,
    avgCompletionMs,
    avgCompletionLabel: formatDurationHuman(avgCompletionMs),
  };
}
