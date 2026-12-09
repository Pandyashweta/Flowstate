import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  MessageSquare,
  X,
} from 'lucide-react';
import { ApprovalItem, UserProfile } from '../types';

interface ApprovalsViewProps {
  approvals: ApprovalItem[];
  profile: UserProfile | null;
  onResolveApproval: (
    approval: ApprovalItem,
    decision: 'approved' | 'rejected' | 'changes_requested',
    note: string
  ) => Promise<unknown>;
}

export const ApprovalsView: React.FC<ApprovalsViewProps> = ({
  approvals,
  profile,
  onResolveApproval,
}) => {
  const [tab, setTab] = useState<'pending' | 'history'>('pending');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canAuthorize = profile?.role !== 'Viewer';

  const pendingList = useMemo(
    () => approvals.filter((a) => a.status === 'pending' || a.status === 'changes_requested'),
    [approvals]
  );

  const historyList = useMemo(
    () => approvals.filter((a) => a.status === 'approved' || a.status === 'rejected'),
    [approvals]
  );

  const activeList = tab === 'pending' ? pendingList : historyList;

  const handleAction = async (
    apr: ApprovalItem,
    decision: 'approved' | 'rejected' | 'changes_requested'
  ) => {
    if (!canAuthorize || busyId) return;
    setBusyId(apr.id);
    setFeedback(null);
    try {
      await onResolveApproval(apr, decision, notes[apr.id] || '');
      setFeedback({
        type: 'success',
        text:
          decision === 'approved'
            ? `Approved "${apr.workflowTitle}".`
            : decision === 'rejected'
            ? `Rejected "${apr.workflowTitle}".`
            : `Requested changes on "${apr.workflowTitle}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save your decision.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-14 pt-2">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111111] dark:text-[#F5F5F5]">
            Approvals
          </h1>
          <p className="text-xs text-[#737373] mt-0.5">
            {pendingList.length === 0
              ? 'All caught up — nothing waiting for your review.'
              : `${pendingList.length} item${pendingList.length === 1 ? '' : 's'} waiting for a decision.`}
          </p>
        </div>

        <div className="inline-flex items-center p-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06]">
          <button
            type="button"
            onClick={() => setTab('pending')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
              tab === 'pending'
                ? 'bg-white dark:bg-[#222222] text-[#111111] dark:text-white shadow-xs'
                : 'text-[#737373] hover:text-[#111111] dark:hover:text-white'
            }`}
          >
            Inbox ({pendingList.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
              tab === 'history'
                ? 'bg-white dark:bg-[#222222] text-[#111111] dark:text-white shadow-xs'
                : 'text-[#737373] hover:text-[#111111] dark:hover:text-white'
            }`}
          >
            Decision history ({historyList.length})
          </button>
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

      {activeList.length === 0 ? (
        <div className="py-16 text-center space-y-2">
          <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 mx-auto" />
          <p className="text-sm font-medium text-[#111111] dark:text-[#F5F5F5]">
            {tab === 'pending' ? 'Nothing needs your approval right now.' : 'No decisions recorded yet.'}
          </p>
          <p className="text-xs text-[#737373]">
            {tab === 'pending'
              ? 'When someone submits a workflow for review, it will show up here.'
              : 'Approved and rejected requests will appear here for your records.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
          {activeList.map((apr) => (
            <div key={apr.id} className="py-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-[#111111] dark:text-[#F5F5F5]">
                    {apr.workflowTitle}
                  </div>
                  <div className="text-xs text-[#737373]">
                    Asked by <strong className="font-medium text-[#111111] dark:text-[#E5E5E5]">{apr.requestedBy}</strong> · {apr.actionType}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-[#737373]">
                  <Clock className="w-3 h-3" />
                  <span>
                    {new Date(apr.createdAtMs).toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </span>
                </span>
              </div>

              {apr.reason && (
                <p className="text-xs text-[#525252] dark:text-[#D4D4D4] leading-relaxed">
                  {apr.reason}
                </p>
              )}

              {tab === 'pending' && canAuthorize ? (
                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <input
                    type="text"
                    value={notes[apr.id] || ''}
                    onChange={(e) => setNotes((p) => ({ ...p, [apr.id]: e.target.value }))}
                    placeholder="Add a comment (optional)..."
                    aria-label={`Review comment for ${apr.workflowTitle}`}
                    className="flex-1 px-3.5 py-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] text-xs focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === apr.id}
                      onClick={() => void handleAction(apr, 'approved')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === apr.id}
                      onClick={() => void handleAction(apr, 'changes_requested')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-black/15 dark:border-white/15 text-xs font-medium text-[#111111] dark:text-white cursor-pointer disabled:opacity-50"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Request changes</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === apr.id}
                      onClick={() => void handleAction(apr, 'rejected')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-[#737373]">
                  Decision: <span className="capitalize font-medium text-[#111111] dark:text-white">{apr.status.replace('_', ' ')}</span>
                  {apr.reviewedBy ? ` by ${apr.reviewedBy}` : ''}
                  {apr.reviewerNote ? ` — "${apr.reviewerNote}"` : ''}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
