import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Check,
  Clock,
  LogOut,
  ShieldAlert,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { apiGetJson, apiPostJson, setStoredSessionToken } from '../../lib/api';

interface AdminPortalData {
  stats: {
    pendingApprovals: number;
    activeWorkflows: number;
    failedWorkflows: number;
    teamMembers: number;
  };
  approvals: Array<{
    id: string;
    workflowTitle: string;
    actionType: string;
    integrationTarget: string;
    riskLevel: string;
    reason: string;
    requestedBy: string;
    status: string;
    createdAtMs: number;
  }>;
  members: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
  }>;
  recentActivity: Array<{
    id: string;
    actorName: string;
    workflowTitle: string;
    summary: string;
    status: string;
    createdAtMs: number;
  }>;
}

interface AdminPortalPageProps {
  onNavigate: (path: '/signin' | '/admin' | '/team') => void;
}

export const AdminPortalPage: React.FC<AdminPortalPageProps> = ({ onNavigate }) => {
  const [data, setData] = useState<AdminPortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await apiGetJson<AdminPortalData>('/api/role-portal/admin');
      setData(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load admin portal.';
      if (msg.toLowerCase().includes('signed in') || msg.toLowerCase().includes('session')) {
        onNavigate('/signin');
        return;
      }
      if (msg.includes("You don't have access") || msg.toLowerCase().includes('forbidden')) {
        setForbidden(true);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [onNavigate]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const handleSignOut = () => {
    setStoredSessionToken(null);
    onNavigate('/signin');
  };

  const handleDecision = async (approvalId: string, decision: 'approved' | 'rejected') => {
    setResolvingId(approvalId);
    setError(null);
    try {
      await apiPostJson(`/api/role-portal/admin/approvals/${approvalId}`, {
        decision,
        comment: comments[approvalId]?.trim() || '',
      });
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update approval.');
    } finally {
      setResolvingId(null);
    }
  };

  if (forbidden) {
    return (
      <div className="min-h-screen bg-[#0A0A0A] text-[#F5F5F5] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-[15px] bg-[#121212] border border-[#262626] p-7 text-center space-y-4">
          <div className="w-10 h-10 rounded-xl bg-red-950/60 border border-red-900 text-red-300 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <h1 className="font-display text-xl font-bold text-white">You don&apos;t have access</h1>
          <p className="text-xs text-[#A3A3A3]">
            This page is restricted to workspace Admins.
          </p>
          <div className="flex items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('/team')}
              className="px-4 py-2 rounded-xl bg-white text-[#0A0A0A] text-xs font-semibold cursor-pointer"
            >
              Go to Team page
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-4 py-2 rounded-xl border border-[#262626] text-xs font-medium text-[#D4D4D4] hover:text-white cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const pendingApprovals = (data?.approvals || []).filter((a) => a.status === 'pending');

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#F5F5F5]">
      <header className="border-b border-[#262626] bg-[#121212]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/icons/favicon_io/apple-touch-icon.png"
              alt="FLOWSTATE"
              className="w-7 h-7 rounded-md object-cover"
            />
            <span className="font-display font-bold text-sm text-white">FLOWSTATE</span>
            <span className="px-2 py-0.5 rounded-md bg-[#1F1F1F] border border-[#2E2E2E] font-mono text-[11px] text-[#D4D4D4]">
              Admin
            </span>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#262626] text-xs font-medium text-[#D4D4D4] hover:text-white hover:bg-[#1A1A1A] transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-[15px] bg-red-950/50 border border-red-900 text-xs text-red-200"
          >
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-24 rounded-[15px] bg-[#121212] border border-[#262626] animate-pulse"
              />
            ))}
          </div>
        ) : (
          <>
            {/* 4 Overview Cards */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              {[
                { label: 'Pending Approvals', value: data?.stats.pendingApprovals ?? 0, icon: Clock },
                { label: 'Active Workflows', value: data?.stats.activeWorkflows ?? 0, icon: Activity },
                { label: 'Failed Workflows', value: data?.stats.failedWorkflows ?? 0, icon: XCircle },
                { label: 'Team Members', value: data?.stats.teamMembers ?? 0, icon: Users },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.label}
                    className="rounded-[15px] bg-[#121212] border border-[#262626] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs text-[#A3A3A3]">
                      <span>{card.label}</span>
                      <Icon className="w-4 h-4 text-[#737373]" />
                    </div>
                    <div className="font-display text-2xl font-bold text-white tabular-nums">
                      {card.value}
                    </div>
                  </div>
                );
              })}
            </section>

            {/* Approval Queue */}
            <section className="rounded-[15px] bg-[#121212] border border-[#262626] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-white">Approval queue</h2>
                <span className="font-mono text-xs text-[#A3A3A3]">
                  {pendingApprovals.length} pending
                </span>
              </div>

              {pendingApprovals.length === 0 ? (
                <p className="text-xs text-[#A3A3A3] py-6 text-center">
                  No pending approvals right now.
                </p>
              ) : (
                <div className="space-y-3">
                  {pendingApprovals.map((apr) => (
                    <div
                      key={apr.id}
                      className="rounded-xl bg-[#161616] border border-[#262626] p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-white">
                            {apr.workflowTitle}
                          </div>
                          <div className="text-xs text-[#A3A3A3] mt-0.5">
                            {apr.actionType} · {apr.integrationTarget} · Requested by {apr.requestedBy}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-amber-950/60 border border-amber-900 text-[11px] font-mono text-amber-200">
                          {apr.riskLevel} risk
                        </span>
                      </div>
                      {apr.reason && <p className="text-xs text-[#D4D4D4]">{apr.reason}</p>}
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          value={comments[apr.id] || ''}
                          onChange={(e) =>
                            setComments((prev) => ({ ...prev, [apr.id]: e.target.value }))
                          }
                          placeholder="Add an optional review comment..."
                          aria-label={`Comment for ${apr.workflowTitle}`}
                          className="flex-1 px-3 py-2 rounded-xl bg-[#121212] border border-[#262626] text-xs text-white placeholder:text-[#737373]"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={resolvingId === apr.id}
                            onClick={() => void handleDecision(apr.id, 'approved')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-[#0A0A0A] text-xs font-semibold hover:bg-[#E5E5E5] disabled:opacity-50 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            disabled={resolvingId === apr.id}
                            onClick={() => void handleDecision(apr.id, 'rejected')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-800 bg-red-950/40 text-red-200 text-xs font-semibold hover:bg-red-950/70 disabled:opacity-50 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Team List & Recent Activity */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-[15px] bg-[#121212] border border-[#262626] p-5 space-y-3">
                <h2 className="font-display text-base font-bold text-white">Team</h2>
                <div className="divide-y divide-[#262626] text-xs">
                  {(data?.members || []).map((m) => (
                    <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">{m.name}</div>
                        <div className="text-[#A3A3A3] truncate">{m.email}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-2 py-0.5 rounded-md bg-[#1A1A1A] border border-[#262626] font-mono text-[11px] text-[#D4D4D4]">
                          {m.role}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-950/50 border border-emerald-900 text-[11px] text-emerald-300">
                          {m.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-[15px] bg-[#121212] border border-[#262626] p-5 space-y-3">
                <h2 className="font-display text-base font-bold text-white">Recent activity</h2>
                {(data?.recentActivity || []).length === 0 ? (
                  <p className="text-xs text-[#A3A3A3] py-6 text-center">
                    No approval or sign-in activity yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[#262626] text-xs">
                    {(data?.recentActivity || []).map((act) => (
                      <div key={act.id} className="py-3 space-y-1">
                        <div className="text-white font-medium">{act.summary}</div>
                        <div className="text-[11px] font-mono text-[#737373]">
                          {act.actorName} · {new Date(act.createdAtMs).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
};
