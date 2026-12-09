import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Columns3,
  List,
  Plus,
  Share2,
  Users,
} from 'lucide-react';
import { Workflow, WorkflowStatus, WorkspaceMember, WorkspaceRole } from '../types';
import { WorkflowDetailView } from './WorkflowDetailView';

interface WorkflowsViewProps {
  workflows: Workflow[];
  currentUserId: string;
  userRole: WorkspaceRole;
  members: WorkspaceMember[];
  departments?: string[];
  initialDepartmentFilter: string;
  searchQuery: string;
  selectedWorkflow: Workflow | null;
  onSelectWorkflow: (wf: Workflow | null) => void;
  onUpdateStatus: (wf: Workflow, status: WorkflowStatus, note?: string) => Promise<void>;
  onUpdateFields: (workflowId: string, patch: Partial<Workflow>) => Promise<Workflow>;
  onShareWorkflow: (
    workflowId: string,
    input: {
      targetType: 'user' | 'department';
      targetId: string;
      targetLabel: string;
      permission: 'view' | 'edit';
    }
  ) => Promise<Workflow>;
  onAddComment: (workflowId: string, text: string) => Promise<Workflow>;
  onRecordView: (workflowId: string) => void;
  onSubmitForApproval: (workflowId: string, reason?: string) => Promise<unknown>;
  onDeleteWorkflow: (wf: Workflow) => Promise<void>;
  onOpenNewWorkflow: () => void;
}

const STATUS_GROUPS: { id: WorkflowStatus; label: string; dotClass: string }[] = [
  { id: 'in_progress', label: 'In progress', dotClass: 'bg-blue-500' },
  { id: 'awaiting_approval', label: 'Awaiting approval', dotClass: 'bg-amber-500' },
  { id: 'draft', label: 'Draft', dotClass: 'bg-neutral-400' },
  { id: 'blocked', label: 'Blocked', dotClass: 'bg-amber-600' },
  { id: 'completed', label: 'Completed', dotClass: 'bg-emerald-500' },
  { id: 'failed', label: 'Failed', dotClass: 'bg-red-500' },
];

export const WorkflowsView: React.FC<WorkflowsViewProps> = ({
  workflows,
  currentUserId,
  userRole,
  members,
  departments = [],
  initialDepartmentFilter,
  searchQuery,
  selectedWorkflow,
  onSelectWorkflow,
  onUpdateStatus,
  onUpdateFields,
  onShareWorkflow,
  onAddComment,
  onRecordView,
  onSubmitForApproval,
  onDeleteWorkflow,
  onOpenNewWorkflow,
}) => {
  const isAdmin = userRole === 'Owner' || userRole === 'Admin';
  const [scopeTab, setScopeTab] = useState<'mine' | 'shared' | 'team' | 'all'>(
    isAdmin ? 'all' : 'mine'
  );
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [departmentFilter, setDepartmentFilter] = useState<string>(initialDepartmentFilter || 'All');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [boardFeedback, setBoardFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  React.useEffect(() => {
    setDepartmentFilter(initialDepartmentFilter || 'All');
  }, [initialDepartmentFilter]);

  const liveSelected = useMemo(() => {
    if (!selectedWorkflow) return null;
    return workflows.find((w) => w.id === selectedWorkflow.id) || selectedWorkflow;
  }, [selectedWorkflow, workflows]);

  const scopedWorkflows = useMemo(() => {
    return workflows.filter((wf) => {
      if (scopeTab === 'mine' && (wf.ownerId !== currentUserId || wf.sharedWithMe)) return false;
      if (scopeTab === 'shared' && !wf.sharedWithMe && (wf.sharedWith || []).length === 0) return false;
      if (scopeTab === 'team' && wf.ownerId === currentUserId && !wf.sharedWithMe) return false;
      if (departmentFilter !== 'All' && wf.category !== departmentFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match =
          wf.title.toLowerCase().includes(q) ||
          wf.code.toLowerCase().includes(q) ||
          wf.category.toLowerCase().includes(q) ||
          (wf.ownerName || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [workflows, scopeTab, currentUserId, departmentFilter, searchQuery]);

  if (liveSelected) {
    return (
      <WorkflowDetailView
        workflow={liveSelected}
        currentUserId={currentUserId}
        members={members}
        departments={departments}
        onBack={() => onSelectWorkflow(null)}
        onRecordView={onRecordView}
        onUpdateFields={onUpdateFields}
        onShare={onShareWorkflow}
        onAddComment={onAddComment}
        onSubmitForApproval={onSubmitForApproval}
        onDelete={onDeleteWorkflow}
      />
    );
  }

  const handleDropOnColumn = async (targetStatus: WorkflowStatus) => {
    if (!draggedId) return;
    const wf = workflows.find((w) => w.id === draggedId);
    setDraggedId(null);
    if (!wf || wf.status === targetStatus) return;
    setBoardFeedback(null);
    try {
      await onUpdateStatus(wf, targetStatus);
      setBoardFeedback({
        type: 'success',
        text: `Moved "${wf.title}" to ${targetStatus.replace('_', ' ')}.`,
      });
    } catch (err) {
      setBoardFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not move workflow.',
      });
    }
  };

  const scopeTabs: Array<{ id: 'mine' | 'shared' | 'team' | 'all'; label: string }> = [
    { id: 'mine', label: 'Mine' },
    { id: 'shared', label: 'Shared with me' },
    { id: 'team', label: 'Team' },
    ...(isAdmin ? [{ id: 'all' as const, label: 'All' }] : []),
  ];

  const allDepartments = Array.from(new Set(['All', ...departments, ...workflows.map((w) => w.category)]));

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-14 pt-2">
      {/* Top Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111111] dark:text-[#F5F5F5]">
            Workflows
          </h1>
          <p className="text-xs text-[#737373] mt-0.5">
            {scopedWorkflows.length} workflow{scopedWorkflows.length === 1 ? '' : 's'} shown
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            aria-label="Filter by department"
            className="px-3 py-1.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-xs font-medium text-[#111111] dark:text-[#F5F5F5] focus:outline-none cursor-pointer"
          >
            {allDepartments.map((d) => (
              <option key={d} value={d} className="bg-white dark:bg-[#161616]">
                {d === 'All' ? 'All departments' : d}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center p-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06]">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-[#222222] text-[#111111] dark:text-white shadow-xs'
                  : 'text-[#737373] hover:text-[#111111] dark:hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>List</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                viewMode === 'board'
                  ? 'bg-white dark:bg-[#222222] text-[#111111] dark:text-white shadow-xs'
                  : 'text-[#737373] hover:text-[#111111] dark:hover:text-white'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Board</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenNewWorkflow}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#111111] dark:bg-[#F5F5F5] text-white dark:text-[#111111] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New workflow</span>
          </button>
        </div>
      </header>

      {/* Scope Tabs */}
      <div className="flex items-center gap-1 border-b border-black/[0.07] dark:border-white/[0.07]">
        {scopeTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setScopeTab(t.id)}
            className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              scopeTab === t.id
                ? 'border-[#111111] dark:border-white text-[#111111] dark:text-white font-semibold'
                : 'border-transparent text-[#737373] hover:text-[#111111] dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {boardFeedback && (
        <div
          role={boardFeedback.type === 'error' ? 'alert' : 'status'}
          className={`px-4 py-2.5 rounded-xl text-xs flex items-center gap-2 ${
            boardFeedback.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-500/10 text-red-700 dark:text-red-300'
          }`}
        >
          {boardFeedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{boardFeedback.text}</span>
        </div>
      )}

      {/* Empty State */}
      {scopedWorkflows.length === 0 ? (
        <div className="py-16 text-center space-y-3">
          <p className="text-sm font-medium text-[#111111] dark:text-[#F5F5F5]">
            {scopeTab === 'shared'
              ? 'No workflows have been shared with you yet.'
              : 'No workflows here yet.'}
          </p>
          <p className="text-xs text-[#737373]">
            {scopeTab === 'shared'
              ? 'When a teammate shares a workflow with you, it will appear right here.'
              : 'Create your first workflow with steps, an owner, and a due date.'}
          </p>
          {scopeTab !== 'shared' && (
            <button
              type="button"
              onClick={onOpenNewWorkflow}
              className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create workflow</span>
            </button>
          )}
        </div>
      ) : viewMode === 'list' ? (
        /* Clean Grouped List View */
        <div className="space-y-8">
          {STATUS_GROUPS.map((group) => {
            const items = scopedWorkflows.filter((w) => w.status === group.id);
            if (items.length === 0) return null;
            return (
              <section key={group.id} className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[#737373]">
                  <span className={`w-2 h-2 rounded-full ${group.dotClass}`} />
                  <span>{group.label}</span>
                  <span>({items.length})</span>
                </div>

                <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                  {items.map((wf) => {
                    const currentStep =
                      (wf.stepItems || []).find((s) => s.status !== 'completed')?.title ||
                      wf.steps[0] ||
                      'No steps';
                    const sharedSummary =
                      (wf.sharedWith || []).length > 0
                        ? wf.sharedWith!.map((s) => s.targetLabel).join(', ')
                        : wf.sharedWithMe
                        ? `Shared (${wf.sharePermission || 'view'})`
                        : null;

                    return (
                      <button
                        key={wf.id}
                        type="button"
                        onClick={() => onSelectWorkflow(wf)}
                        className="w-full py-3.5 px-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.03] rounded-xl transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-[#111111] dark:text-[#F5F5F5] truncate">
                              {wf.title}
                            </span>
                            <span className="font-mono text-[11px] text-[#737373] shrink-0">
                              {wf.code}
                            </span>
                          </div>
                          <div className="text-xs text-[#737373] truncate">
                            Step: {currentStep}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 text-xs text-[#737373] shrink-0">
                          {sharedSummary && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400">
                              <Share2 className="w-3 h-3" />
                              <span className="max-w-[160px] truncate">{sharedSummary}</span>
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            <span>{wf.ownerName || 'Owner'}</span>
                          </span>
                          {wf.dueDate && (
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>{wf.dueDate}</span>
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        /* Properly Scrolling Board View */
        <div className="overflow-x-auto pb-4 -mx-2 px-2">
          <div className="flex gap-4 min-w-max">
            {STATUS_GROUPS.map((col) => {
              const items = scopedWorkflows.filter((w) => w.status === col.id);
              return (
                <div
                  key={col.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => void handleDropOnColumn(col.id)}
                  className="w-[240px] shrink-0 rounded-2xl bg-black/[0.025] dark:bg-white/[0.03] p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between px-1 text-xs font-medium text-[#737373]">
                    <span className="inline-flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${col.dotClass}`} />
                      <span>{col.label}</span>
                    </span>
                    <span className="font-mono">{items.length}</span>
                  </div>

                  <div className="space-y-2 min-h-[120px]">
                    {items.map((wf) => (
                      <div
                        key={wf.id}
                        draggable
                        onDragStart={() => setDraggedId(wf.id)}
                        onClick={() => onSelectWorkflow(wf)}
                        className="p-3 rounded-xl bg-white dark:bg-[#161616] shadow-xs hover:shadow-md transition-shadow cursor-grab active:cursor-grabbing space-y-1.5"
                      >
                        <div className="text-xs font-semibold text-[#111111] dark:text-[#F5F5F5] line-clamp-2">
                          {wf.title}
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[#737373]">
                          <span>{wf.category}</span>
                          <span>{wf.ownerName || 'Owner'}</span>
                        </div>
                      </div>
                    ))}
                    {items.length === 0 && (
                      <div className="py-8 text-center text-[11px] text-[#737373]">
                        Drop here
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
