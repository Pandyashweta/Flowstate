import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { computeUnifiedWorkspaceMetrics } from '../lib/workspaceMetrics';
import { ApprovalItem, AuditLogItem, TaskItem, Workflow } from '../types';

interface AnalyticsViewProps {
  workflows: Workflow[];
  tasks: TaskItem[];
  approvals?: ApprovalItem[];
  auditLogs: AuditLogItem[];
}

const CHART_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#6366F1', '#EF4444'];

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  workflows,
  tasks,
  approvals = [],
  auditLogs,
}) => {
  const metrics = useMemo(
    () => computeUnifiedWorkspaceMetrics(workflows, tasks, approvals),
    [workflows, tasks, approvals]
  );

  const departmentData = useMemo(() => {
    const map = new Map<string, { department: string; count: number }>();
    workflows.forEach((w) => {
      const curr = map.get(w.category) || { department: w.category, count: 0 };
      curr.count += 1;
      map.set(w.category, curr);
    });
    tasks.forEach((t) => {
      const curr = map.get(t.department) || { department: t.department, count: 0 };
      curr.count += 1;
      map.set(t.department, curr);
    });
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [workflows, tasks]);

  const triggerData = useMemo(() => {
    const map = new Map<string, number>();
    workflows.forEach((w) => {
      const key = w.triggerType.charAt(0).toUpperCase() + w.triggerType.slice(1);
      map.set(key, (map.get(key) || 0) + 1);
    });
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }, [workflows]);

  const trendData = useMemo(() => {
    const days: { date: string; key: string; completed: number; failed: number }[] = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      days.push({
        date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        key: d.toISOString().slice(0, 10),
        completed: 0,
        failed: 0,
      });
    }
    const dayMap = new Map(days.map((d) => [d.key, d]));
    workflows.forEach((w) => {
      const ts = w.completedAtMs || w.updatedAtMs;
      if (!Number.isFinite(ts)) return;
      const bucket = dayMap.get(new Date(ts).toISOString().slice(0, 10));
      if (!bucket) return;
      if (w.status === 'completed') bucket.completed += 1;
      else if (w.status === 'failed') bucket.failed += 1;
    });
    return days;
  }, [workflows, auditLogs]);

  const topDepartment = departmentData[0]?.department;
  const topTrigger = triggerData[0]?.name;

  return (
    <div className="max-w-5xl mx-auto space-y-10 pb-14 pt-2">
      <header className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111111] dark:text-[#F5F5F5]">
          Analytics
        </h1>
        <p className="text-xs text-[#737373]">
          Consistent numbers across Home, Workflows, and Analytics.
        </p>
      </header>

      {/* 4 Plain-Language Numbers */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-6 py-4 border-y border-black/[0.06] dark:border-white/[0.06]">
        <div className="space-y-1">
          <div className="text-xs text-[#737373]">Completion rate</div>
          <div className="font-display text-2xl font-semibold text-[#111111] dark:text-white tabular-nums">
            {metrics.completionRate}%
          </div>
          <div className="text-xs text-[#737373]">
            {metrics.completedWorkflows} of {metrics.totalWorkflows} workflows finished
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-xs text-[#737373]">Average time to finish</div>
          <div className="font-display text-2xl font-semibold text-[#111111] dark:text-white tabular-nums">
            {metrics.avgCompletionLabel}
          </div>
          <div className="text-xs text-[#737373]">
            From start to completion
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-xs text-[#737373]">Open tasks</div>
          <div className="font-display text-2xl font-semibold text-[#111111] dark:text-white tabular-nums">
            {metrics.openTasks}
          </div>
          <div className="text-xs text-[#737373]">
            {metrics.completedTasks} of {metrics.totalTasks} completed
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-xs text-[#737373]">Failed workflows</div>
          <div className="font-display text-2xl font-semibold text-[#111111] dark:text-white tabular-nums">
            {metrics.failedWorkflows}
          </div>
          <div className="text-xs text-[#737373]">
            {metrics.failedWorkflows === 0 ? 'Nothing has failed' : 'Needs your review'}
          </div>
        </div>
      </section>

      {/* 3 Charts Maximum, Each With One-Line Takeaway */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-[#111111] dark:text-[#F5F5F5]">
              Work by department
            </h2>
            <p className="text-xs text-[#737373]">
              {topDepartment
                ? `Most work is in ${topDepartment}.`
                : 'Create a workflow or task to see department breakdown.'}
            </p>
          </div>

          <div className="h-56 w-full rounded-2xl bg-black/[0.025] dark:bg-white/[0.03] p-4">
            {departmentData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#737373]">
                No department activity yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={departmentData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <XAxis dataKey="department" tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#161616',
                      border: 'none',
                      borderRadius: '10px',
                      fontSize: '11px',
                      color: '#F5F5F5',
                    }}
                  />
                  <Bar dataKey="count" name="Items" fill="#3B82F6" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-[#111111] dark:text-[#F5F5F5]">
              How workflows start
            </h2>
            <p className="text-xs text-[#737373]">
              {topTrigger
                ? `Most workflows are started via ${topTrigger}.`
                : 'No workflows started yet.'}
            </p>
          </div>

          <div className="h-56 w-full rounded-2xl bg-black/[0.025] dark:bg-white/[0.03] p-4 flex flex-col justify-center">
            {triggerData.length === 0 ? (
              <div className="text-center text-xs text-[#737373]">No workflows yet.</div>
            ) : (
              <>
                <div className="h-36">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={triggerData} dataKey="value" nameKey="name" innerRadius={40} outerRadius={62} paddingAngle={3}>
                        {triggerData.map((_, idx) => (
                          <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex flex-wrap justify-center gap-3 text-[11px] text-[#737373]">
                  {triggerData.map((d, idx) => (
                    <span key={d.name} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                      />
                      <span>{d.name}: {d.value}</span>
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-[#111111] dark:text-[#F5F5F5]">
            Last 7 days
          </h2>
          <p className="text-xs text-[#737373]">
            Completed vs. failed workflows from {trendData[0]?.date} to {trendData[trendData.length - 1]?.date}.
          </p>
        </div>

        <div className="h-48 w-full rounded-2xl bg-black/[0.025] dark:bg-white/[0.03] p-4">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={trendData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
              <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#161616',
                  border: 'none',
                  borderRadius: '10px',
                  fontSize: '11px',
                  color: '#F5F5F5',
                }}
              />
              <Area type="monotone" dataKey="completed" name="Completed" stroke="#10B981" fill="#10B981" fillOpacity={0.14} />
              <Area type="monotone" dataKey="failed" name="Failed" stroke="#EF4444" fill="#EF4444" fillOpacity={0.14} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
};
