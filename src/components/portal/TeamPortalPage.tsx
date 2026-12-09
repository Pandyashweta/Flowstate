import React, { useCallback, useEffect, useState } from 'react';
import { CheckSquare, Clock, GitBranch, LogOut } from 'lucide-react';
import { apiGetJson, setStoredSessionToken } from '../../lib/api';

interface TeamPortalData {
  myTasks: Array<{
    id: string;
    title: string;
    priority: string;
    status: string;
    dueDate: string;
  }>;
  myWorkflows: Array<{
    id: string;
    title: string;
    category: string;
    status: string;
  }>;
  waitingForApproval: Array<{
    id: string;
    workflowTitle: string;
    actionType: string;
    createdAtMs: number;
  }>;
}

interface TeamPortalPageProps {
  onNavigate: (path: '/signin' | '/admin' | '/team') => void;
}

export const TeamPortalPage: React.FC<TeamPortalPageProps> = ({ onNavigate }) => {
  const [data, setData] = useState<TeamPortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTeamData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGetJson<TeamPortalData>('/api/role-portal/team');
      setData(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load team workspace.';
      if (msg.toLowerCase().includes('signed in') || msg.toLowerCase().includes('session')) {
        onNavigate('/signin');
        return;
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [onNavigate]);

  useEffect(() => {
    void loadTeamData();
  }, [loadTeamData]);

  const handleSignOut = () => {
    setStoredSessionToken(null);
    onNavigate('/signin');
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#F5F5F5]">
      <header className="border-b border-[#262626] bg-[#121212]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/icons/favicon_io/apple-touch-icon.png"
              alt="FLOWSTATE"
              className="w-7 h-7 rounded-md object-cover"
            />
            <span className="font-display font-bold text-sm text-white">FLOWSTATE</span>
            <span className="px-2 py-0.5 rounded-md bg-[#1F1F1F] border border-[#2E2E2E] font-mono text-[11px] text-[#D4D4D4]">
              Team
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

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-[15px] bg-red-950/50 border border-red-900 text-xs text-red-200"
          >
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="h-44 rounded-[15px] bg-[#121212] border border-[#262626] animate-pulse" />
            <div className="h-44 rounded-[15px] bg-[#121212] border border-[#262626] animate-pulse" />
          </div>
        ) : (
          <>
            <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* My Tasks */}
              <div className="rounded-[15px] bg-[#121212] border border-[#262626] p-5 space-y-3">
                <div className="flex items-center gap-2 text-white">
                  <CheckSquare className="w-4 h-4 text-[#A3A3A3]" />
                  <h2 className="font-display text-base font-bold">My Tasks</h2>
                </div>
                {(data?.myTasks || []).length === 0 ? (
                  <p className="text-xs text-[#A3A3A3] py-6">
                    No tasks assigned to you yet. Tasks from active workflows will appear here.
                  </p>
                ) : (
                  <div className="divide-y divide-[#262626] text-xs">
                    {(data?.myTasks || []).map((t) => (
                      <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-medium text-white truncate">{t.title}</div>
                          {t.dueDate && (
                            <div className="text-[11px] text-[#737373]">Due {t.dueDate}</div>
                          )}
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-[#1A1A1A] border border-[#262626] font-mono text-[11px] text-[#D4D4D4] shrink-0">
                          {t.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* My Workflows */}
              <div className="rounded-[15px] bg-[#121212] border border-[#262626] p-5 space-y-3">
                <div className="flex items-center gap-2 text-white">
                  <GitBranch className="w-4 h-4 text-[#A3A3A3]" />
                  <h2 className="font-display text-base font-bold">My Workflows</h2>
                </div>
                {(data?.myWorkflows || []).length === 0 ? (
                  <p className="text-xs text-[#A3A3A3] py-6">
                    No workflows yet. Ask your workspace admin to assign or launch a workflow.
                  </p>
                ) : (
                  <div className="divide-y divide-[#262626] text-xs">
                    {(data?.myWorkflows || []).map((wf) => (
                      <div key={wf.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-medium text-white truncate">{wf.title}</div>
                          <div className="text-[11px] text-[#737373]">{wf.category}</div>
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-[#1A1A1A] border border-[#262626] font-mono text-[11px] text-[#D4D4D4] shrink-0">
                          {wf.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Waiting for approval */}
            <section className="rounded-[15px] bg-[#121212] border border-[#262626] p-5 space-y-3">
              <div className="flex items-center gap-2 text-white">
                <Clock className="w-4 h-4 text-amber-300" />
                <h2 className="font-display text-base font-bold">Waiting for approval</h2>
              </div>
              {(data?.waitingForApproval || []).length === 0 ? (
                <p className="text-xs text-[#A3A3A3] py-4">
                  Nothing waiting for admin review right now.
                </p>
              ) : (
                <div className="divide-y divide-[#262626] text-xs">
                  {(data?.waitingForApproval || []).map((item) => (
                    <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-white">{item.workflowTitle}</div>
                        <div className="text-[11px] text-[#737373]">{item.actionType}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-amber-950/60 border border-amber-900 font-mono text-[11px] text-amber-200">
                        Submitted
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
};
