import fs from 'fs';
import path from 'path';
import { dbStore, makeId } from './db';

export interface ExecutionSeriesPoint {
  day: string;
  dateIso: string;
  successful: number;
  humanReview: number;
  failed: number;
}

export interface StatusDistributionSlice {
  status: 'Completed' | 'In Progress' | 'Awaiting Approval' | 'Failed' | 'Other';
  count: number;
}

export interface MetricDelta {
  current: number;
  previous: number;
  delta: number;
  percentChange: number | null;
}

export interface DashboardAttentionItem {
  id: string;
  kind: 'stale_approval' | 'repeated_failure';
  title: string;
  detail: string;
  severity: 'high' | 'medium';
  linkSection: 'approvals' | 'workflows';
  ageHours?: number;
  failureCount?: number;
}

export interface DashboardSummaryRecord {
  workspaceId: string;
  totalWorkflows: number;
  activeWorkflows: number;
  completedWorkflows: number;
  awaitingApprovalWorkflows: number;
  failedWorkflows: number;
  otherWorkflows: number;
  completionRate: number;
  pendingApprovals: number;
  totalTasks: number;
  completedTasks: number;
  executionSeries: ExecutionSeriesPoint[];
  statusDistribution: StatusDistributionSlice[];
  deltas: {
    hasComparisonData: boolean;
    totalWorkflows: MetricDelta;
    activeWorkflows: MetricDelta;
    pendingApprovals: MetricDelta;
    completedTasks: MetricDelta;
    failedWorkflows: MetricDelta;
  };
  attentionItems: DashboardAttentionItem[];
  lastUpdatedAtMs: number;
  lastUpdatedAt: string;
  version: number;
}

export interface RefreshJobRecord {
  id: string;
  workspaceId: string;
  idempotencyKey: string;
  triggerSource: 'scheduled' | 'event' | 'manual';
  status: 'succeeded' | 'failed' | 'skipped';
  attempts: number;
  errorMessage?: string;
  startedAtMs: number;
  finishedAtMs: number;
}

interface SummaryStoreFile {
  summaries: Record<string, DashboardSummaryRecord>;
  jobs: RefreshJobRecord[];
  idempotencyIndex: Record<string, string>;
}

const SUMMARY_FILE = path.resolve(process.cwd(), 'data', 'dashboard-summaries.json');
const CACHE_TTL_MS = Math.max(
  1000,
  parseInt(process.env.DASHBOARD_CACHE_TTL_MS || '15000', 10) || 15000
);
const STALE_APPROVAL_HOURS = Math.max(
  1,
  parseInt(process.env.INSIGHT_APPROVAL_STALE_HOURS || '24', 10) || 24
);

const memoryCache = new Map<string, { summary: DashboardSummaryRecord; expiresAtMs: number }>();

function loadSummaryFile(): SummaryStoreFile {
  try {
    if (fs.existsSync(SUMMARY_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SUMMARY_FILE, 'utf-8')) as Partial<SummaryStoreFile>;
      return {
        summaries: raw.summaries && typeof raw.summaries === 'object' ? raw.summaries : {},
        jobs: Array.isArray(raw.jobs) ? raw.jobs : [],
        idempotencyIndex:
          raw.idempotencyIndex && typeof raw.idempotencyIndex === 'object'
            ? raw.idempotencyIndex
            : {},
      };
    }
  } catch (err) {
    console.warn('[dashboardService] Failed to parse summary store; starting fresh:', err);
  }
  return { summaries: {}, jobs: [], idempotencyIndex: {} };
}

function saveSummaryFileAtomic(data: SummaryStoreFile): void {
  const dir = path.dirname(SUMMARY_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpFile = `${SUMMARY_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpFile, SUMMARY_FILE);
}

function buildDelta(current: number, previous: number): MetricDelta {
  const delta = current - previous;
  const percentChange =
    previous > 0 ? Math.round(((current - previous) / previous) * 100) : current > 0 ? 100 : null;
  return { current, previous, delta, percentChange };
}

export function computeDashboardSummary(
  workspaceId: string,
  ownerId: string,
  nowMs = Date.now(),
  previousVersion = 0
): DashboardSummaryRecord {
  const data = dbStore.getWorkspaceData(workspaceId, ownerId);
  const workflows = data.workflows;
  const tasks = data.tasks;
  const approvals = data.approvals;
  const auditLogs = data.auditLogs;

  let completedWorkflows = 0;
  let activeWorkflows = 0;
  let awaitingApprovalWorkflows = 0;
  let failedWorkflows = 0;
  let otherWorkflows = 0;

  for (const wf of workflows) {
    if (wf.status === 'completed') completedWorkflows += 1;
    else if (wf.status === 'in_progress' || wf.status === 'approved') activeWorkflows += 1;
    else if (wf.status === 'awaiting_approval') awaitingApprovalWorkflows += 1;
    else if (wf.status === 'failed') failedWorkflows += 1;
    else otherWorkflows += 1;
  }

  const totalWorkflows = workflows.length;
  const completionRate =
    totalWorkflows > 0 ? Math.round((completedWorkflows / totalWorkflows) * 10000) / 100 : 0;

  const pendingApprovals = approvals.filter((a) => a.status === 'pending').length;
  const totalTasks = tasks.length;
  const completedTasks = tasks.filter((t) => t.status === 'completed').length;

  // 7-day execution series from audit logs
  const executionSeries: ExecutionSeriesPoint[] = [];
  for (let i = 6; i >= 0; i--) {
    const dayStart = new Date(nowMs - i * 86400000);
    dayStart.setHours(0, 0, 0, 0);
    const startMs = dayStart.getTime();
    const endMs = startMs + 86400000;
    const dayLogs = auditLogs.filter((l) => l.createdAtMs >= startMs && l.createdAtMs < endMs);
    executionSeries.push({
      day: dayStart.toLocaleDateString('en-US', { weekday: 'short' }),
      dateIso: dayStart.toISOString().slice(0, 10),
      successful: dayLogs.filter((l) => l.status === 'success').length,
      humanReview: dayLogs.filter((l) => l.status === 'pending' || l.status === 'warning').length,
      failed: dayLogs.filter((l) => l.status === 'failed').length,
    });
  }

  const statusDistribution: StatusDistributionSlice[] = [
    { status: 'Completed', count: completedWorkflows },
    { status: 'In Progress', count: activeWorkflows },
    { status: 'Awaiting Approval', count: awaitingApprovalWorkflows },
    { status: 'Failed', count: failedWorkflows },
    { status: 'Other', count: otherWorkflows },
  ];

  // Compare current 7-day window vs prior 7-day window
  const oneWeekAgo = nowMs - 7 * 86400000;
  const twoWeeksAgo = nowMs - 14 * 86400000;

  const curWf = workflows.filter((w) => w.createdAtMs >= oneWeekAgo).length;
  const prevWf = workflows.filter((w) => w.createdAtMs >= twoWeeksAgo && w.createdAtMs < oneWeekAgo).length;

  const curActive = workflows.filter(
    (w) => ['in_progress', 'approved'].includes(w.status) && w.updatedAtMs >= oneWeekAgo
  ).length;
  const prevActive = workflows.filter(
    (w) =>
      ['in_progress', 'approved'].includes(w.status) &&
      w.updatedAtMs >= twoWeeksAgo &&
      w.updatedAtMs < oneWeekAgo
  ).length;

  const curApprovals = approvals.filter((a) => a.status === 'pending' && a.createdAtMs >= oneWeekAgo).length;
  const prevApprovals = approvals.filter(
    (a) => a.status === 'pending' && a.createdAtMs >= twoWeeksAgo && a.createdAtMs < oneWeekAgo
  ).length;

  const curTasksDone = tasks.filter((t) => t.status === 'completed' && t.updatedAtMs >= oneWeekAgo).length;
  const prevTasksDone = tasks.filter(
    (t) => t.status === 'completed' && t.updatedAtMs >= twoWeeksAgo && t.updatedAtMs < oneWeekAgo
  ).length;

  const curFailed = auditLogs.filter((l) => l.status === 'failed' && l.createdAtMs >= oneWeekAgo).length;
  const prevFailed = auditLogs.filter(
    (l) => l.status === 'failed' && l.createdAtMs >= twoWeeksAgo && l.createdAtMs < oneWeekAgo
  ).length;

  const hasComparisonData =
    prevWf + prevActive + prevApprovals + prevTasksDone + prevFailed > 0 ||
    curWf + curActive + curApprovals + curTasksDone + curFailed > 0;

  // Attention items: approvals waiting > STALE_APPROVAL_HOURS, or repeated workflow failures (>= 2)
  const attentionItems: DashboardAttentionItem[] = [];
  for (const apr of approvals) {
    if (apr.status === 'pending') {
      const ageHours = Math.floor((nowMs - apr.createdAtMs) / 3600000);
      if (ageHours >= STALE_APPROVAL_HOURS) {
        attentionItems.push({
          id: `apr-${apr.id}`,
          kind: 'stale_approval',
          title: apr.workflowTitle,
          detail: `${apr.actionType} waiting ${ageHours}h for approval`,
          severity: 'high',
          linkSection: 'approvals',
          ageHours,
        });
      }
    }
  }

  const failureCountsByWorkflow = new Map<string, { title: string; count: number }>();
  for (const log of auditLogs) {
    if (log.status === 'failed' && log.workflowId) {
      const prev = failureCountsByWorkflow.get(log.workflowId) || {
        title: log.workflowTitle || log.workflowId,
        count: 0,
      };
      prev.count += 1;
      failureCountsByWorkflow.set(log.workflowId, prev);
    }
  }
  for (const [wfId, info] of failureCountsByWorkflow.entries()) {
    if (info.count >= 2) {
      attentionItems.push({
        id: `fail-${wfId}`,
        kind: 'repeated_failure',
        title: info.title,
        detail: `Failed ${info.count} times in recorded runs`,
        severity: 'high',
        linkSection: 'workflows',
        failureCount: info.count,
      });
    }
  }

  return {
    workspaceId,
    totalWorkflows,
    activeWorkflows,
    completedWorkflows,
    awaitingApprovalWorkflows,
    failedWorkflows,
    otherWorkflows,
    completionRate,
    pendingApprovals,
    totalTasks,
    completedTasks,
    executionSeries,
    statusDistribution,
    deltas: {
      hasComparisonData,
      totalWorkflows: buildDelta(curWf, prevWf),
      activeWorkflows: buildDelta(curActive, prevActive),
      pendingApprovals: buildDelta(curApprovals, prevApprovals),
      completedTasks: buildDelta(curTasksDone, prevTasksDone),
      failedWorkflows: buildDelta(curFailed, prevFailed),
    },
    attentionItems,
    lastUpdatedAtMs: nowMs,
    lastUpdatedAt: new Date(nowMs).toISOString(),
    version: previousVersion + 1,
  };
}

export function validateDashboardSummary(
  summary: DashboardSummaryRecord,
  refreshStartedMs: number
): void {
  const nonNegativeFields: Array<[string, number]> = [
    ['totalWorkflows', summary.totalWorkflows],
    ['activeWorkflows', summary.activeWorkflows],
    ['completedWorkflows', summary.completedWorkflows],
    ['awaitingApprovalWorkflows', summary.awaitingApprovalWorkflows],
    ['failedWorkflows', summary.failedWorkflows],
    ['otherWorkflows', summary.otherWorkflows],
    ['pendingApprovals', summary.pendingApprovals],
    ['totalTasks', summary.totalTasks],
    ['completedTasks', summary.completedTasks],
  ];

  for (const [name, val] of nonNegativeFields) {
    if (!Number.isFinite(val) || val < 0) {
      throw new Error(`Dashboard validation failed: ${name} cannot be negative (${val}).`);
    }
  }

  const statusSum =
    summary.completedWorkflows +
    summary.activeWorkflows +
    summary.awaitingApprovalWorkflows +
    summary.failedWorkflows +
    summary.otherWorkflows;

  if (summary.totalWorkflows !== statusSum) {
    throw new Error(
      `Dashboard validation failed: totalWorkflows (${summary.totalWorkflows}) !== sum of statuses (${statusSum}).`
    );
  }

  if (summary.completedTasks > summary.totalTasks) {
    throw new Error(
      `Dashboard validation failed: completedTasks (${summary.completedTasks}) > totalTasks (${summary.totalTasks}).`
    );
  }

  if (summary.completionRate < 0 || summary.completionRate > 100) {
    throw new Error(`Dashboard validation failed: completionRate out of range (${summary.completionRate}).`);
  }

  if (!Number.isFinite(summary.lastUpdatedAtMs) || summary.lastUpdatedAtMs < refreshStartedMs - 5000) {
    throw new Error('Dashboard validation failed: stale or invalid lastUpdatedAtMs timestamp.');
  }
}

export function invalidateDashboardCache(workspaceId: string): void {
  memoryCache.delete(workspaceId);
}

export function getStoredSummary(workspaceId: string): DashboardSummaryRecord | null {
  const fileData = loadSummaryFile();
  return fileData.summaries[workspaceId] || null;
}

export async function refreshWorkspaceDashboard(
  workspaceId: string,
  options: {
    triggerSource: 'scheduled' | 'event' | 'manual';
    idempotencyKey?: string;
    simulateValidationFailure?: boolean;
  }
): Promise<{ status: 'succeeded' | 'skipped' | 'failed'; summary: DashboardSummaryRecord | null; error?: string }> {
  const ws = dbStore.getWorkspaceById(workspaceId);
  if (!ws) {
    return { status: 'failed', summary: null, error: `Workspace ${workspaceId} not found.` };
  }

  const idempotencyKey =
    options.idempotencyKey || `${options.triggerSource}:${workspaceId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

  const existingFile = loadSummaryFile();
  if (existingFile.idempotencyIndex[idempotencyKey]) {
    const cached = existingFile.summaries[workspaceId] || null;
    return { status: 'skipped', summary: cached };
  }

  const startedAtMs = Date.now();
  const maxAttempts = 3;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const prev = existingFile.summaries[workspaceId];
      const nextSummary = computeDashboardSummary(
        workspaceId,
        ws.ownerId,
        Date.now(),
        prev?.version || 0
      );

      if (options.simulateValidationFailure) {
        nextSummary.totalWorkflows = nextSummary.totalWorkflows + 99;
      }

      validateDashboardSummary(nextSummary, startedAtMs);

      // Transactional PostgreSQL write when DATABASE_URL is active
      if (dbStore.isPostgres && dbStore.pgPool) {
        const client = await dbStore.pgPool.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            `INSERT INTO dashboard_summaries (
              workspace_id, total_workflows, active_workflows, completed_workflows,
              awaiting_approval_workflows, failed_workflows, other_workflows,
              completion_rate, pending_approvals, total_tasks, completed_tasks,
              execution_series_json, status_distribution_json, deltas_json,
              last_updated_at, version
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,to_timestamp($15/1000.0),$16)
            ON CONFLICT (workspace_id) DO UPDATE SET
              total_workflows = EXCLUDED.total_workflows,
              active_workflows = EXCLUDED.active_workflows,
              completed_workflows = EXCLUDED.completed_workflows,
              awaiting_approval_workflows = EXCLUDED.awaiting_approval_workflows,
              failed_workflows = EXCLUDED.failed_workflows,
              other_workflows = EXCLUDED.other_workflows,
              completion_rate = EXCLUDED.completion_rate,
              pending_approvals = EXCLUDED.pending_approvals,
              total_tasks = EXCLUDED.total_tasks,
              completed_tasks = EXCLUDED.completed_tasks,
              execution_series_json = EXCLUDED.execution_series_json,
              status_distribution_json = EXCLUDED.status_distribution_json,
              deltas_json = EXCLUDED.deltas_json,
              last_updated_at = EXCLUDED.last_updated_at,
              version = EXCLUDED.version`,
            [
              nextSummary.workspaceId,
              nextSummary.totalWorkflows,
              nextSummary.activeWorkflows,
              nextSummary.completedWorkflows,
              nextSummary.awaitingApprovalWorkflows,
              nextSummary.failedWorkflows,
              nextSummary.otherWorkflows,
              nextSummary.completionRate,
              nextSummary.pendingApprovals,
              nextSummary.totalTasks,
              nextSummary.completedTasks,
              JSON.stringify(nextSummary.executionSeries),
              JSON.stringify(nextSummary.statusDistribution),
              JSON.stringify(nextSummary.deltas),
              nextSummary.lastUpdatedAtMs,
              nextSummary.version,
            ]
          );
          await client.query(
            `INSERT INTO dashboard_refresh_jobs (
              id, workspace_id, idempotency_key, trigger_source, status, attempts, started_at, finished_at
            ) VALUES ($1,$2,$3,$4,'succeeded',$5,to_timestamp($6/1000.0),NOW())
            ON CONFLICT (idempotency_key) DO NOTHING`,
            [
              makeId('job'),
              workspaceId,
              idempotencyKey,
              options.triggerSource,
              attempt,
              startedAtMs,
            ]
          );
          await client.query('COMMIT');
        } catch (pgErr) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw pgErr;
        } finally {
          client.release();
        }
      }

      // Atomic file-backed summary store update
      const updatedFile = loadSummaryFile();
      const jobRecord: RefreshJobRecord = {
        id: makeId('job'),
        workspaceId,
        idempotencyKey,
        triggerSource: options.triggerSource,
        status: 'succeeded',
        attempts: attempt,
        startedAtMs,
        finishedAtMs: Date.now(),
      };
      updatedFile.summaries[workspaceId] = nextSummary;
      updatedFile.idempotencyIndex[idempotencyKey] = jobRecord.id;
      updatedFile.jobs = [jobRecord, ...updatedFile.jobs].slice(0, 200);
      saveSummaryFileAtomic(updatedFile);

      memoryCache.set(workspaceId, {
        summary: nextSummary,
        expiresAtMs: Date.now() + CACHE_TTL_MS,
      });

      return { status: 'succeeded', summary: nextSummary };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 100 * attempt));
      }
    }
  }

  // Keep last good summary intact on failure and alert workspace owner
  const errorMsg = lastError?.message || 'Unknown dashboard refresh error';
  console.error(`[dashboardService] Refresh failed for ${workspaceId}: ${errorMsg}`);

  const failFile = loadSummaryFile();
  failFile.jobs = [
    {
      id: makeId('job'),
      workspaceId,
      idempotencyKey,
      triggerSource: options.triggerSource,
      status: 'failed' as const,
      attempts: maxAttempts,
      errorMessage: errorMsg,
      startedAtMs,
      finishedAtMs: Date.now(),
    },
    ...failFile.jobs,
  ].slice(0, 200);
  saveSummaryFileAtomic(failFile);

  try {
    dbStore.addAuditLog({
      workspaceId,
      actorUserId: ws.ownerId,
      actorName: 'Dashboard Scheduler',
      workflowId: '',
      workflowTitle: 'Dashboard Summary Refresh',
      eventType: 'dashboard_refresh_failed',
      summary: `Dashboard refresh failed (${errorMsg}). Retained last good snapshot.`,
      status: 'failed',
      isSimulated: false,
      durationMs: Date.now() - startedAtMs,
    });
    dbStore.addNotification({
      workspaceId,
      userId: ws.ownerId,
      type: 'system',
      title: 'Dashboard refresh failed',
      message: `Kept last known good metrics. Error: ${errorMsg}`,
      linkSection: 'overview',
    });
  } catch {
    // Ignore secondary notification errors
  }

  return {
    status: 'failed',
    summary: failFile.summaries[workspaceId] || null,
    error: errorMsg,
  };
}

export async function getDashboardPayload(workspaceId: string, userId: string) {
  const nowMs = Date.now();
  const cached = memoryCache.get(workspaceId);
  let summary: DashboardSummaryRecord | null = null;
  let cacheHit = false;

  if (cached && cached.expiresAtMs > nowMs) {
    summary = cached.summary;
    cacheHit = true;
  } else {
    const stored = getStoredSummary(workspaceId);
    if (stored) {
      summary = stored;
      memoryCache.set(workspaceId, { summary, expiresAtMs: nowMs + CACHE_TTL_MS });
    } else {
      const refreshed = await refreshWorkspaceDashboard(workspaceId, {
        triggerSource: 'manual',
      });
      summary = refreshed.summary;
    }
  }

  const wsData = dbStore.getWorkspaceData(workspaceId, userId);
  return {
    summary,
    cacheHit,
    cacheTtlMs: CACHE_TTL_MS,
    lastUpdatedAt: summary?.lastUpdatedAt || null,
    recentWorkflows: wsData.workflows.slice(0, 5),
    pendingApprovalsList: wsData.approvals.filter((a) => a.status === 'pending').slice(0, 5),
    recentActivity: wsData.auditLogs.slice(0, 8),
  };
}
