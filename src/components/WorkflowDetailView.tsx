import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  MessageSquare,
  Play,
  Plus,
  Send,
  Share2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Workflow, WorkflowStepItem, WorkspaceMember } from '../types';

interface WorkflowDetailViewProps {
  workflow: Workflow;
  currentUserId: string;
  members: WorkspaceMember[];
  departments: string[];
  onBack: () => void;
  onRecordView: (workflowId: string) => void;
  onUpdateFields: (workflowId: string, patch: Partial<Workflow>) => Promise<Workflow>;
  onShare: (
    workflowId: string,
    input: {
      targetType: 'user' | 'department';
      targetId: string;
      targetLabel: string;
      permission: 'view' | 'edit';
    }
  ) => Promise<Workflow>;
  onAddComment: (workflowId: string, text: string) => Promise<Workflow>;
  onSubmitForApproval: (workflowId: string, reason?: string) => Promise<unknown>;
  onDelete: (wf: Workflow) => Promise<void>;
}

const STEP_STATUS_LABELS: Record<WorkflowStepItem['status'], string> = {
  todo: 'To do',
  in_progress: 'In progress',
  completed: 'Done',
  blocked: 'Blocked',
};

export const WorkflowDetailView: React.FC<WorkflowDetailViewProps> = ({
  workflow,
  currentUserId,
  members,
  departments,
  onBack,
  onRecordView,
  onUpdateFields,
  onShare,
  onAddComment,
  onSubmitForApproval,
  onDelete,
}) => {
  const canEdit =
    !workflow.sharedWithMe || workflow.sharePermission === 'edit' || workflow.ownerId === currentUserId;

  const [steps, setSteps] = useState<WorkflowStepItem[]>(
    workflow.stepItems && workflow.stepItems.length > 0
      ? workflow.stepItems
      : workflow.steps.map((t, i) => ({
          id: `stp-${i + 1}`,
          title: t,
          ownerName: workflow.ownerName || 'Owner',
          dueDate: workflow.dueDate,
          status: workflow.status === 'completed' ? 'completed' : 'todo',
        }))
  );

  const [newStepTitle, setNewStepTitle] = useState('');
  const [newStepOwner, setNewStepOwner] = useState(workflow.ownerName || '');
  const [newStepDue, setNewStepDue] = useState(workflow.dueDate || '');
  const [newStepNotes, setNewStepNotes] = useState('');

  const [showShare, setShowShare] = useState(false);
  const [shareTargetType, setShareTargetType] = useState<'user' | 'department'>('user');
  const [shareTargetId, setShareTargetId] = useState('');
  const [sharePermission, setSharePermission] = useState<'view' | 'edit'>('view');

  const [showApprovalBox, setShowApprovalBox] = useState(false);
  const [approvalReason, setApprovalReason] = useState('');

  const [showBlockBox, setShowBlockBox] = useState(false);
  const [blockReason, setBlockReason] = useState(workflow.blockedReason || '');

  const [commentText, setCommentText] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setSteps(
      workflow.stepItems && workflow.stepItems.length > 0
        ? workflow.stepItems
        : workflow.steps.map((t, i) => ({
            id: `stp-${i + 1}`,
            title: t,
            ownerName: workflow.ownerName || 'Owner',
            dueDate: workflow.dueDate,
            status: workflow.status === 'completed' ? 'completed' : 'todo',
          }))
    );
  }, [workflow]);

  useEffect(() => {
    onRecordView(workflow.id);
  }, [workflow.id, onRecordView]);

  const persistSteps = async (nextSteps: WorkflowStepItem[], successMsg: string) => {
    if (!canEdit) {
      setFeedback({ type: 'error', text: 'You have view-only access to this shared workflow.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    const prev = steps;
    setSteps(nextSteps);
    try {
      await onUpdateFields(workflow.id, { stepItems: nextSteps });
      setFeedback({ type: 'success', text: successMsg });
    } catch (err) {
      setSteps(prev);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not update workflow steps.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStepTitle.trim()) return;
    const next: WorkflowStepItem[] = [
      ...steps,
      {
        id: `stp-${Date.now()}`,
        title: newStepTitle.trim(),
        ownerName: newStepOwner.trim() || workflow.ownerName || 'Unassigned',
        dueDate: newStepDue || workflow.dueDate || undefined,
        status: 'todo',
        notes: newStepNotes.trim() || undefined,
      },
    ];
    setNewStepTitle('');
    setNewStepNotes('');
    await persistSteps(next, 'Step added.');
  };

  const handleToggleStepStatus = async (idx: number) => {
    const order: WorkflowStepItem['status'][] = ['todo', 'in_progress', 'completed', 'blocked'];
    const current = steps[idx];
    const nextStatus = order[(order.indexOf(current.status) + 1) % order.length];
    const next = steps.map((s, i) => (i === idx ? { ...s, status: nextStatus } : s));
    await persistSteps(next, `Step marked as ${STEP_STATUS_LABELS[nextStatus]}.`);
  };

  const handleMoveStep = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    await persistSteps(next, 'Step order updated.');
  };

  const handleDeleteStep = async (idx: number) => {
    if (steps.length <= 1) {
      setFeedback({ type: 'error', text: 'A workflow needs at least one step.' });
      return;
    }
    const next = steps.filter((_, i) => i !== idx);
    await persistSteps(next, 'Step removed.');
  };

  const handleRunWorkflow = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const nextSteps = steps.map((s, i) =>
        i === 0 && s.status === 'todo' ? { ...s, status: 'in_progress' as const } : s
      );
      await onUpdateFields(workflow.id, {
        status: 'in_progress',
        stepItems: nextSteps,
      });
      setFeedback({ type: 'success', text: 'Workflow is now running.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Could not start workflow.' });
    } finally {
      setBusy(false);
    }
  };

  const handleBlockWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockReason.trim()) {
      setFeedback({ type: 'error', text: 'Please add a short reason so teammates know what is blocking this.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateFields(workflow.id, {
        status: 'blocked',
        blockedReason: blockReason.trim(),
      });
      setShowBlockBox(false);
      setFeedback({ type: 'success', text: 'Workflow marked as blocked.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Could not mark blocked.' });
    } finally {
      setBusy(false);
    }
  };

  const handleShareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareTargetId.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const matchedMember = members.find(
        (m) => m.email === shareTargetId || m.id === shareTargetId || m.uid === shareTargetId
      );
      const label = matchedMember ? `${matchedMember.name} (${matchedMember.email})` : shareTargetId.trim();
      await onShare(workflow.id, {
        targetType: shareTargetType,
        targetId: shareTargetId.trim(),
        targetLabel: label,
        permission: sharePermission,
      });
      setShareTargetId('');
      setShowShare(false);
      setFeedback({ type: 'success', text: `Shared with ${label}.` });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Could not share workflow.' });
    } finally {
      setBusy(false);
    }
  };

  const handleApprovalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await onSubmitForApproval(workflow.id, approvalReason.trim());
      setApprovalReason('');
      setShowApprovalBox(false);
      setFeedback({ type: 'success', text: 'Submitted to the Approvals inbox.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Could not submit for approval.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCommentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await onAddComment(workflow.id, commentText.trim());
      setCommentText('');
      setFeedback({ type: 'success', text: 'Comment posted.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Could not post comment.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-8 pb-16 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B6B6B] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to workflows</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && workflow.status === 'draft' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRunWorkflow()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run workflow</span>
            </button>
          )}
          {canEdit && workflow.status !== 'awaiting_approval' && workflow.status !== 'completed' && (
            <button
              type="button"
              onClick={() => setShowApprovalBox((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-black/15 dark:border-white/15 text-xs font-medium text-[#111111] dark:text-white hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Submit for approval</span>
            </button>
          )}
          {canEdit && workflow.status !== 'blocked' && workflow.status !== 'completed' && (
            <button
              type="button"
              onClick={() => setShowBlockBox((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-medium text-[#6B6B6B] dark:text-[#A3A3A3] hover:text-amber-600 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Mark blocked</span>
            </button>
          )}
          {!workflow.sharedWithMe && (
            <button
              type="button"
              onClick={() => setShowShare((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-black/15 dark:border-white/15 text-xs font-medium text-[#111111] dark:text-white hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
          )}
          {!workflow.sharedWithMe && (
            <button
              type="button"
              onClick={() => {
                void onDelete(workflow).then(() => onBack());
              }}
              aria-label="Delete workflow"
              className="p-2 rounded-full text-[#737373] hover:text-red-600 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Header */}
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#737373]">
          <span className="font-mono">{workflow.code}</span>
          <span>·</span>
          <span>{workflow.category}</span>
          <span>·</span>
          <span className="capitalize font-medium text-[#111111] dark:text-white">
            {workflow.status.replace('_', ' ')}
          </span>
          {workflow.sharedWithMe && (
            <>
              <span>·</span>
              <span className="px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-300 text-[11px]">
                Shared ({workflow.sharePermission || 'view'})
              </span>
            </>
          )}
        </div>

        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#111111] dark:text-[#F5F5F5]">
          {workflow.title}
        </h1>
        {workflow.description && (
          <p className="text-sm text-[#6B6B6B] dark:text-[#A3A3A3] leading-relaxed max-w-2xl">
            {workflow.description}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-[#737373]">
          <span>Owner: <strong className="text-[#111111] dark:text-white font-medium">{workflow.ownerName || 'Workspace Member'}</strong></span>
          {workflow.dueDate && (
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              <span>Due {workflow.dueDate}</span>
            </span>
          )}
          {workflow.viewers && workflow.viewers.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5" />
              <span>Seen by {workflow.viewers.map((v) => v.name).join(', ')}</span>
            </span>
          )}
        </div>
      </header>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`px-4 py-3 rounded-xl text-xs flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-500/10 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Share Panel */}
      {showShare && (
        <form
          onSubmit={(e) => void handleShareSubmit(e)}
          className="p-5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] space-y-4 text-xs"
        >
          <div className="font-semibold text-sm text-[#111111] dark:text-white">
            Share this workflow
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={shareTargetType}
              onChange={(e) => {
                setShareTargetType(e.target.value as 'user' | 'department');
                setShareTargetId('');
              }}
              className="px-3 py-2 rounded-xl bg-white dark:bg-[#161616] border border-black/10 dark:border-white/10"
            >
              <option value="user">Person (email)</option>
              <option value="department">Department</option>
            </select>

            {shareTargetType === 'user' ? (
              <input
                type="email"
                required
                value={shareTargetId}
                onChange={(e) => setShareTargetId(e.target.value)}
                list="share-member-emails"
                placeholder="teammate@company.com"
                className="px-3 py-2 rounded-xl bg-white dark:bg-[#161616] border border-black/10 dark:border-white/10"
              />
            ) : (
              <select
                required
                value={shareTargetId}
                onChange={(e) => setShareTargetId(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white dark:bg-[#161616] border border-black/10 dark:border-white/10"
              >
                <option value="">Choose department...</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}

            <select
              value={sharePermission}
              onChange={(e) => setSharePermission(e.target.value as 'view' | 'edit')}
              className="px-3 py-2 rounded-xl bg-white dark:bg-[#161616] border border-black/10 dark:border-white/10"
            >
              <option value="view">Can view</option>
              <option value="edit">Can edit</option>
            </select>
          </div>

          <datalist id="share-member-emails">
            {members.map((m) => (
              <option key={m.id} value={m.email}>
                {m.name}
              </option>
            ))}
          </datalist>

          {workflow.sharedWith && workflow.sharedWith.length > 0 && (
            <div className="text-[11px] text-[#737373]">
              Currently shared with:{' '}
              {workflow.sharedWith.map((s) => `${s.targetLabel} (${s.permission})`).join(', ')}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowShare(false)}
              className="px-3.5 py-2 rounded-full text-[#737373] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] font-semibold cursor-pointer"
            >
              Share workflow
            </button>
          </div>
        </form>
      )}

      {/* Submit for Approval Box */}
      {showApprovalBox && (
        <form
          onSubmit={(e) => void handleApprovalSubmit(e)}
          className="p-5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] space-y-3 text-xs"
        >
          <div className="font-semibold text-sm text-[#111111] dark:text-white">
            Submit for approval
          </div>
          <input
            type="text"
            value={approvalReason}
            onChange={(e) => setApprovalReason(e.target.value)}
            placeholder="Add context for the reviewer (optional)..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#161616] border border-black/10 dark:border-white/10"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowApprovalBox(false)}
              className="px-3.5 py-2 rounded-full text-[#737373] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] font-semibold cursor-pointer"
            >
              Send to Approvals
            </button>
          </div>
        </form>
      )}

      {/* Mark Blocked Box */}
      {showBlockBox && (
        <form
          onSubmit={(e) => void handleBlockWorkflow(e)}
          className="p-5 rounded-2xl bg-amber-500/10 space-y-3 text-xs"
        >
          <div className="font-semibold text-sm text-[#111111] dark:text-white">
            What is blocking this workflow?
          </div>
          <input
            type="text"
            required
            value={blockReason}
            onChange={(e) => setBlockReason(e.target.value)}
            placeholder="e.g., Waiting on vendor security questionnaire"
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#161616] border border-black/10 dark:border-white/10"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowBlockBox(false)}
              className="px-3.5 py-2 rounded-full text-[#737373] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-full bg-amber-600 text-white font-semibold cursor-pointer"
            >
              Mark blocked
            </button>
          </div>
        </form>
      )}

      {/* Vertical Step Timeline */}
      <section className="space-y-4">
        <h2 className="text-xs font-medium uppercase tracking-wider text-[#737373]">
          Steps ({steps.filter((s) => s.status === 'completed').length} of {steps.length} done)
        </h2>

        <div className="space-y-1">
          {steps.map((step, idx) => (
            <div
              key={step.id}
              className="group flex items-start gap-4 py-3.5 px-3 rounded-xl hover:bg-black/[0.025] dark:hover:bg-white/[0.03] transition-colors"
            >
              <button
                type="button"
                disabled={!canEdit || busy}
                onClick={() => void handleToggleStepStatus(idx)}
                title="Click to cycle step status"
                className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  step.status === 'completed'
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : step.status === 'in_progress'
                    ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-400'
                    : step.status === 'blocked'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-600'
                    : 'border-[#A3A3A3] dark:border-[#525252]'
                }`}
              >
                {step.status === 'completed' && <Check className="w-3 h-3" />}
              </button>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`text-sm font-medium ${
                      step.status === 'completed'
                        ? 'line-through text-[#737373]'
                        : 'text-[#111111] dark:text-[#F5F5F5]'
                    }`}
                  >
                    {step.title}
                  </span>
                  <span className="text-[11px] text-[#737373]">
                    {STEP_STATUS_LABELS[step.status]}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-[#737373]">
                  <span>{step.ownerName}</span>
                  {step.dueDate && <span>· Due {step.dueDate}</span>}
                  {step.notes && <span>· {step.notes}</span>}
                </div>
              </div>

              {canEdit && (
                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0 || busy}
                    onClick={() => void handleMoveStep(idx, -1)}
                    aria-label="Move step up"
                    className="p-1 text-[#737373] hover:text-[#111111] dark:hover:text-white disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === steps.length - 1 || busy}
                    onClick={() => void handleMoveStep(idx, 1)}
                    aria-label="Move step down"
                    className="p-1 text-[#737373] hover:text-[#111111] dark:hover:text-white disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteStep(idx)}
                    aria-label="Delete step"
                    className="p-1 text-[#737373] hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {canEdit && (
          <form
            onSubmit={(e) => void handleAddStep(e)}
            className="pt-3 flex flex-col sm:flex-row gap-2.5 text-xs"
          >
            <input
              type="text"
              value={newStepTitle}
              onChange={(e) => setNewStepTitle(e.target.value)}
              placeholder="Add a step..."
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] focus:outline-none focus:ring-2 focus:ring-black/20 dark:focus:ring-white/20"
            />
            <input
              type="text"
              value={newStepOwner}
              onChange={(e) => setNewStepOwner(e.target.value)}
              placeholder="Owner"
              className="sm:w-36 px-3.5 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] focus:outline-none"
            />
            <input
              type="date"
              value={newStepDue}
              onChange={(e) => setNewStepDue(e.target.value)}
              className="sm:w-36 px-3 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !newStepTitle.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] font-semibold cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add step</span>
            </button>
          </form>
        )}
      </section>

      {/* Comments */}
      <section className="space-y-4 pt-4 border-t border-black/[0.06] dark:border-white/[0.06]">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[#737373]">
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Discussion ({(workflow.comments || []).length})</span>
        </div>

        {(workflow.comments || []).length > 0 && (
          <div className="space-y-3">
            {(workflow.comments || []).map((c) => (
              <div key={c.id} className="text-xs space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[#111111] dark:text-white">{c.authorName}</span>
                  <span className="text-[11px] text-[#737373]">
                    {new Date(c.createdAtMs).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="text-[#525252] dark:text-[#D4D4D4]">{c.text}</p>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={(e) => void handleCommentSubmit(e)} className="flex gap-2.5 text-xs">
          <input
            type="text"
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder="Write a note or update for your team..."
            className="flex-1 px-3.5 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] focus:outline-none focus:ring-2 focus:ring-black/20 dark:focus:ring-white/20"
          />
          <button
            type="submit"
            disabled={busy || !commentText.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] font-semibold cursor-pointer disabled:opacity-40"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Post</span>
          </button>
        </form>
      </section>
    </div>
  );
};
