import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Plus,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from 'recharts';
import { apiGetJson, apiPostJson } from '../lib/api';
import { computeUnifiedWorkspaceMetrics } from '../lib/workspaceMetrics';
import {
  ApprovalItem,
  AuditLogItem,
  NavSection,
  TaskItem,
  UserProfile,
  Workflow,
  Workspace,
} from '../types';

interface DashboardViewProps {
  profile: UserProfile | null;
  workspace?: Workspace | null;
  workflows: Workflow[];
  tasks: TaskItem[];
  approvals: ApprovalItem[];
  auditLogs: AuditLogItem[];
  onNavigate: (section: NavSection) => void;
  onSelectWorkflow: (wf: Workflow) => void;
  onOpenNewWorkflow: () => void;
}

function getInitials(name?: string): string {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/);
  return parts.length >= 2
    ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
    : parts[0].slice(0, 2).toUpperCase();
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  profile,
  workspace,
  workflows,
  tasks,
  approvals,
  auditLogs,
  onNavigate,
  onSelectWorkflow,
  onOpenNewWorkflow,
}) => {
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const metrics = useMemo(
    () => computeUnifiedWorkspaceMetrics(workflows, tasks, approvals),
    [workflows, tasks, approvals]
  );

  const loadSnapshot = useCallback(async () => {
    if (!workspace?.id) return;
    setErrorBanner(null);
    try {
      const res = await apiGetJson<{ lastUpdatedAt: string | null }>(
        `/api/dashboard?workspaceId=${encodeURIComponent(workspace.id)}`
      );
      if (res.lastUpdatedAt) setLastUpdatedAt(res.lastUpdatedAt);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Could not sync latest summary.'
      );
    }
  }, [workspace?.id]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot, workflows.length, tasks.length, approvals.length]);

  const handleRefresh = async () => {
    if (!workspace?.id || refreshing) return;
    setRefreshing(true);
    setErrorBanner(null);
    try {
      const res = await apiPostJson<{ lastUpdatedAt: string | null }>(
        '/api/dashboard/refresh',
        { workspaceId: workspace.id }
      );
      if (res.lastUpdatedAt) setLastUpdatedAt(res.lastUpdatedAt);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Refresh failed.');
    } finally {
      setRefreshing(false);
    }
  };

  // Build 7-day activity series matching chart date labels
  const chartSeries = useMemo(() => {
    const days: { label: string; key: string; runs: number }[] = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      days.push({
        label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        key: d.toISOString().slice(0, 10),
        runs: 0,
      });
    }
    const map = new Map(days.map((d) => [d.key, d]));
    auditLogs.forEach((log) => {
      if (!Number.isFinite(log.createdAtMs)) return;
      const bucket = map.get(new Date(log.createdAtMs).toISOString().slice(0, 10));
      if (bucket) bucket.runs += 1;
    });
    return days;
  }, [auditLogs]);

  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === 'pending'),
    [approvals]
  );

  const issueWorkflows = useMemo(
    () => workflows.filter((w) => w.status === 'failed' || w.status === 'blocked'),
    [workflows]
  );

  const inProgressWorkflows = useMemo(
    () =>
      workflows.filter(
        (w) => w.status === 'in_progress' || w.status === 'approved' || w.status === 'awaiting_approval'
      ),
    [workflows]
  );

  const firstName = (profile?.displayName || 'there').split(' ')[0];
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const lastUpdatedLabel = lastUpdatedAt
    ? new Date(lastUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div className="max-w-4xl mx-auto space-y-10 pb-14 pt-2">
      {/* 1. Greeting & One-Sentence Clickable Status Summary */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#111111] dark:text-[#F5F5F5]">
              {greeting}, {firstName}
            </h1>
            <p className="text-sm text-[#6B6B6B] dark:text-[#A3A3A3] leading-relaxed">
              <button
                type="button"
                onClick={() => onNavigate('workflows')}
                className="font-semibold text-[#111111] dark:text-white underline decoration-[#D4D4D4] dark:decoration-[#404040] underline-offset-4 hover:decoration-current cursor-pointer"
              >
                {metrics.activeWorkflows} workflow{metrics.activeWorkflows === 1 ? '' : 's'}
              </button>{' '}
              {metrics.activeWorkflows === 1 ? 'is' : 'are'} running,{' '}
              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="font-semibold text-[#111111] dark:text-white underline decoration-[#D4D4D4] dark:decoration-[#404040] underline-offset-4 hover:decoration-current cursor-pointer"
              >
                {metrics.pendingApprovals}
              </button>{' '}
              {metrics.pendingApprovals === 1 ? 'is' : 'are'} waiting on you, and{' '}
              {metrics.failedWorkflows === 0 ? (
                <span>nothing has failed</span>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('workflows')}
                  className="font-semibold text-red-600 dark:text-red-400 underline underline-offset-4 cursor-pointer"
                >
                  {metrics.failedWorkflows} need{metrics.failedWorkflows === 1 ? 's' : ''} attention
                </button>
              )}
              .
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              title={lastUpdatedLabel ? `Last updated ${lastUpdatedLabel}` : 'Refresh'}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-medium text-[#6B6B6B] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{lastUpdatedLabel ? `Updated ${lastUpdatedLabel}` : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenNewWorkflow}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#111111] dark:bg-[#F5F5F5] text-white dark:text-[#111111] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New workflow</span>
            </button>
          </div>
        </div>

        {errorBanner && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs"
          >
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorBanner}</span>
            </span>
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              className="font-semibold underline cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
      </header>

      {/* 2. Needs Your Attention */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-medium uppercase tracking-wider text-[#737373]">
            Needs your attention
          </h2>
          {(pendingApprovals.length > 0 || issueWorkflows.length > 0) && (
            <button
              type="button"
              onClick={() => onNavigate(pendingApprovals.length > 0 ? 'approvals' : 'workflows')}
              className="text-xs font-medium text-[#525252] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white cursor-pointer"
            >
              Open inbox →
            </button>
          )}
        </div>

        {pendingApprovals.length === 0 && issueWorkflows.length === 0 ? (
          <div className="py-5 px-4 rounded-xl bg-black/[0.025] dark:bg-white/[0.03] flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-xs text-[#6B6B6B] dark:text-[#A3A3A3]">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Nothing needs your attention right now.</span>
            </div>
            {workflows.length === 0 && (
              <button
                type="button"
                onClick={onOpenNewWorkflow}
                className="text-xs font-semibold text-[#111111] dark:text-white hover:underline cursor-pointer shrink-0"
              >
                Create your first workflow →
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
            {pendingApprovals.slice(0, 4).map((apr) => (
              <button
                key={apr.id}
                type="button"
                onClick={() => onNavigate('approvals')}
                className="w-full py-3.5 px-2 flex items-center justify-between gap-4 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.03] rounded-lg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#111111] dark:text-[#F5F5F5] truncate">
                      {apr.workflowTitle}
                    </div>
                    <div className="text-xs text-[#737373] truncate">
                      {apr.requestedBy} asked to approve · {apr.actionType}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-medium text-amber-700 dark:text-amber-300 shrink-0">
                  Review →
                </span>
              </button>
            ))}

            {issueWorkflows.slice(0, 4).map((wf) => (
              <button
                key={wf.id}
                type="button"
                onClick={() => onSelectWorkflow(wf)}
                className="w-full py-3.5 px-2 flex items-center justify-between gap-4 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.03] rounded-lg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {wf.status === 'failed' ? (
                    <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#111111] dark:text-[#F5F5F5] truncate">
                      {wf.title}
                    </div>
                    <div className="text-xs text-[#737373] truncate">
                      {wf.status === 'failed' ? 'Failed' : 'Blocked'}
                      {wf.blockedReason ? ` · ${wf.blockedReason}` : ''}
                    </div>
                  </div>
                </div>
                <span className="text-xs text-[#737373] shrink-0">Inspect →</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 3. In Progress Workflows */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-medium uppercase tracking-wider text-[#737373]">
            In progress
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('workflows')}
            className="text-xs font-medium text-[#525252] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white cursor-pointer"
          >
            All workflows ({metrics.totalWorkflows}) →
          </button>
        </div>

        {inProgressWorkflows.length === 0 ? (
          <div className="py-5 px-4 rounded-xl bg-black/[0.025] dark:bg-white/[0.03] flex items-center justify-between gap-4 text-xs text-[#6B6B6B] dark:text-[#A3A3A3]">
            <span>No workflows are running right now.</span>
            <button
              type="button"
              onClick={onOpenNewWorkflow}
              className="inline-flex items-center gap-1 font-semibold text-[#111111] dark:text-white hover:underline cursor-pointer"
            >
              <span>Start one</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
            {inProgressWorkflows.slice(0, 6).map((wf) => {
              const currentStep =
                (wf.stepItems || []).find((s) => s.status !== 'completed')?.title ||
                wf.steps[0] ||
                'Ready to review';
              return (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => onSelectWorkflow(wf)}
                  className="w-full py-3.5 px-2 flex items-center justify-between gap-4 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.03] rounded-lg transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        wf.status === 'awaiting_approval'
                          ? 'bg-amber-500'
                          : 'bg-blue-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#111111] dark:text-[#F5F5F5] truncate">
                        {wf.title}
                      </div>
                      <div className="text-xs text-[#737373] truncate">
                        Current step: {currentStep}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {wf.dueDate && (
                      <span className="hidden sm:inline-flex items-center gap-1 text-xs text-[#737373]">
                        <Clock className="w-3 h-3" />
                        <span>{wf.dueDate}</span>
                      </span>
                    )}
                    <span
                      title={wf.ownerName || 'Owner'}
                      className="w-6 h-6 rounded-full bg-black/10 dark:bg-white/10 text-[10px] font-semibold text-[#111111] dark:text-white flex items-center justify-center"
                    >
                      {getInitials(wf.ownerName)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Quiet Activity Timeline + One Small 7-Day Chart */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 pt-2">
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-medium uppercase tracking-wider text-[#737373]">
              Recent activity
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs text-[#737373] hover:text-[#111111] dark:hover:text-white cursor-pointer"
            >
              Full history
            </button>
          </div>

          {auditLogs.length === 0 ? (
            <p className="text-xs text-[#737373] py-4">
              Activity will show up here as your team creates and updates workflows.
            </p>
          ) : (
            <div className="space-y-3">
              {auditLogs.slice(0, 5).map((log) => (
                <div key={log.id} className="flex items-start gap-3 text-xs">
                  <span
                    className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${
                      log.status === 'failed'
                        ? 'bg-red-500'
                        : log.status === 'warning' || log.status === 'pending'
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-[#111111] dark:text-[#F5F5F5]">
                      {log.summary}
                    </span>
                    <div className="text-[11px] text-[#737373] mt-0.5">
                      {log.actor || 'Workspace'} ·{' '}
                      {Number.isFinite(log.createdAtMs)
                        ? new Date(log.createdAtMs).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-medium uppercase tracking-wider text-[#737373]">
              Last 7 days
            </h2>
            <span className="text-xs text-[#737373]">
              {metrics.completionRate}% completed
            </span>
          </div>
          <div className="h-36 w-full rounded-xl bg-black/[0.025] dark:bg-white/[0.03] px-3 pt-3 pb-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartSeries} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: '#737373' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#161616',
                    border: 'none',
                    borderRadius: '10px',
                    fontSize: '11px',
                    color: '#F5F5F5',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="runs"
                  stroke="#737373"
                  strokeWidth={1.75}
                  fill="#737373"
                  fillOpacity={0.14}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>
    </div>
  );
};
