import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Briefcase,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  Paperclip,
  Plus,
  Settings,
  ShieldAlert,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  apiGetJson,
  apiPatchJson,
  apiPostJson,
  setStoredSessionToken,
} from '../../lib/api';
import {
  AdminNavPage,
  ApprovalRequestItem,
  AuditLogItem,
  NotificationItem,
  PortalPersonSummary,
  PriorityLevel,
  RequestStatus,
  RequestType,
  TaskItem,
  TeamPermissionsConfig,
  Workflow,
} from '../../types';
import {
  formatRelativeTime,
  formatShortDate,
  getInitials,
  isOver24Hours,
  PortalNotificationsMenu,
  REQUEST_TYPE_OPTIONS,
  RequestStatusPill,
  RequestTypeLabel,
  ThemeToggleButton,
  UrgencyLabel,
  useWorkspaceLiveSync,
} from './portalUtils';

interface AdminDashboardResponse {
  workspaceId: string;
  workspaceName: string;
  currentUser: {
    id: string;
    name: string;
    email: string;
    department: string;
    role: 'Admin';
    themePreference: 'light' | 'dark' | 'system';
    notifyApprovals: boolean;
  };
  summary: {
    needsDecisionCount: number;
    over24hCount: number;
    overloadedCount: number;
    totalRequests: number;
    approvalRate: number;
    avgApprovalHours: number;
    totalOpenTasks: number;
    overdueTasksCount: number;
    blockedWorkCount: number;
  };
  requests: ApprovalRequestItem[];
  people: PortalPersonSummary[];
  workflows: Workflow[];
  tasks: TaskItem[];
  departments: string[];
  teamPermissions: TeamPermissionsConfig;
  reports: {
    byType: { name: string; count: number }[];
    byPerson: { name: string; count: number }[];
    completedPerWeek: { week: string; completed: number }[];
    approvalRate: number;
    avgApprovalHours: number;
  };
  auditLogs: AuditLogItem[];
  notifications: NotificationItem[];
}

interface AdminPortalPageProps {
  onNavigate: (path: '/signin' | '/admin' | '/team') => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export const AdminPortalPage: React.FC<AdminPortalPageProps> = ({
  onNavigate,
  darkMode,
  onToggleDarkMode,
}) => {
  const [page, setPage] = useState<AdminNavPage>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<AdminDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [selectedRequest, setSelectedRequest] = useState<ApprovalRequestItem | null>(null);
  const [addPersonOpen, setAddPersonOpen] = useState(false);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await apiGetJson<AdminDashboardResponse>('/api/admin/dashboard');
        if (!res || !res.summary || !res.currentUser) {
          throw new Error('Unexpected response from server. Restart the server and reload.');
        }
        setForbidden(false);
        setData(res);
        setSelectedRequest((prev) =>
          prev ? res.requests.find((r) => r.id === prev.id) || prev : null
        );
      } catch (err) {
        const errWithStatus = err as Error & { status?: number };
        const msg = errWithStatus?.message || '';
        if (errWithStatus?.status === 401 || msg.toLowerCase().includes('signed in')) {
          setStoredSessionToken(null);
          onNavigate('/signin');
          return;
        }
        if (errWithStatus?.status === 403 || msg.includes("You don't have access")) {
          setForbidden(true);
        } else if (!silent) {
          setBanner({ type: 'error', text: msg || 'Unable to load admin dashboard.' });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onNavigate]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useWorkspaceLiveSync(Boolean(data) && !forbidden, () => {
    void loadData(true);
  });

  const showSuccess = (text: string) => setBanner({ type: 'success', text });
  const showError = (err: unknown, fallback = 'Action failed.') =>
    setBanner({ type: 'error', text: err instanceof Error ? err.message : fallback });

  const handleSignOut = () => {
    setStoredSessionToken(null);
    onNavigate('/signin');
  };

  if (forbidden) {
    return (
      <div className="min-h-screen bg-[#F6F5F1] dark:bg-[#0C0C0E] text-[#171717] dark:text-[#F5F5F5] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#141418] border border-[#E5E2DC] dark:border-[#242429] p-7 text-center space-y-4 shadow-sm">
          <div className="w-11 h-11 rounded-full bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <h1 className="font-display text-xl font-bold">You don&apos;t have access</h1>
          <p className="text-sm text-[#666666] dark:text-[#A3A3A3]">
            The admin monitor is restricted to workspace administrators.
          </p>
          <div className="flex items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('/team')}
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              Go to Team dashboard
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-4 py-2 rounded-xl border border-[#E5E2DC] dark:border-[#2C2C32] text-xs font-medium cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleMarkNotifRead = async (id: string) => {
    if (!data?.workspaceId) return;
    try {
      await apiPatchJson(`/api/workspaces/${data.workspaceId}/notifications/${id}/read`, {});
      await loadData(true);
    } catch {
      // Ignore transient error
    }
  };

  const handleMarkAllNotifRead = async () => {
    if (!data?.workspaceId) return;
    try {
      await apiPostJson(`/api/workspaces/${data.workspaceId}/notifications/read-all`, {});
      await loadData(true);
    } catch {
      // Ignore transient error
    }
  };

  const handleDecision = async (
    requestId: string,
    decision: 'approved' | 'rejected' | 'changes_requested' | 'in_review',
    comment?: string
  ) => {
    try {
      await apiPostJson(`/api/admin/requests/${requestId}/decision`, { decision, comment });
      const label =
        decision === 'approved'
          ? 'Request approved.'
          : decision === 'rejected'
          ? 'Request rejected.'
          : decision === 'changes_requested'
          ? 'Changes requested.'
          : 'Marked In review.';
      showSuccess(label);
      await loadData(true);
    } catch (err) {
      showError(err);
    }
  };

  const handleBulkDecision = async (
    requestIds: string[],
    decision: 'approved' | 'rejected' | 'changes_requested' | 'in_review',
    comment?: string
  ): Promise<boolean> => {
    try {
      const res = await apiPostJson<{ updated: unknown[]; skippedSelf: string[] }>(
        '/api/admin/requests/bulk-decision',
        { requestIds, decision, comment }
      );
      const count = res.updated.length;
      const skippedNote =
        res.skippedSelf.length > 0
          ? ` (${res.skippedSelf.length} submitted by you skipped)`
          : '';
      showSuccess(`${count} ${count === 1 ? 'request' : 'requests'} updated.${skippedNote}`);
      await loadData(true);
      return true;
    } catch (err) {
      showError(err);
      return false;
    }
  };

  const navItems: {
    id: AdminNavPage;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
    {
      id: 'approvals',
      label: 'Approvals',
      Icon: Inbox,
      badge: data?.summary.needsDecisionCount || undefined,
    },
    { id: 'people', label: 'People', Icon: Users },
    {
      id: 'all_work',
      label: 'All Work',
      Icon: Briefcase,
      badge:
        data && data.summary.overdueTasksCount + data.summary.blockedWorkCount > 0
          ? data.summary.overdueTasksCount + data.summary.blockedWorkCount
          : undefined,
    },
    { id: 'reports', label: 'Reports', Icon: BarChart3 },
    { id: 'settings', label: 'Settings', Icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[#F4F3EF] dark:bg-[#0B0B0E] text-[#171717] dark:text-[#F5F5F5] flex flex-col transition-colors">
      {/* Dense Monitoring Top Bar */}
      <header className="sticky top-0 z-30 h-13 bg-white/95 dark:bg-[#121216]/95 backdrop-blur-md border-b border-[#E5E3DC] dark:border-[#232329] px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Open menu"
            className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
          <img
            src="/icons/favicon_io/apple-touch-icon.png"
            alt="FLOWSTATE"
            className="w-7 h-7 rounded-lg object-cover shrink-0"
          />
          <span className="font-display font-bold text-sm tracking-tight">FLOWSTATE</span>
          <span className="px-2 py-0.5 rounded-md bg-[#EEF2FF] dark:bg-[#1E293B] text-[#1D4ED8] dark:text-[#93C5FD] text-[11px] font-semibold">
            Admin
          </span>
          <span className="text-xs text-[#737373] truncate hidden sm:inline">
            {data?.workspaceName}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setPage('approvals')}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>
              Inbox{data ? ` (${data.summary.needsDecisionCount})` : ''}
            </span>
          </button>

          <PortalNotificationsMenu
            notifications={data?.notifications || []}
            onMarkRead={(id) => void handleMarkNotifRead(id)}
            onMarkAllRead={() => void handleMarkAllNotifRead()}
            onSelectNotification={() => setPage('approvals')}
          />

          <ThemeToggleButton dark={darkMode} onToggle={onToggleDarkMode} />

          <button
            type="button"
            onClick={() => setPage('settings')}
            title={`${data?.currentUser.name || 'Admin'} — Profile & Settings`}
            aria-label="Open admin profile and settings"
            className="w-8 h-8 rounded-full bg-[#171717] dark:bg-white text-white dark:text-[#171717] text-xs font-semibold flex items-center justify-center hover:opacity-85 transition-opacity cursor-pointer"
          >
            {getInitials(data?.currentUser.name)}
          </button>
        </div>
      </header>

      <div className="flex-1 max-w-7xl w-full mx-auto flex gap-6 px-4 sm:px-6 py-5">
        {/* Compact Monitoring Sidebar */}
        <aside className="hidden lg:flex w-48 shrink-0 flex-col justify-between">
          <nav aria-label="Admin navigation" className="space-y-0.5">
            {navItems.map((item) => {
              const Icon = item.Icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPage(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#19191F] text-[#171717] dark:text-white font-semibold shadow-2xs'
                      : 'text-[#525252] dark:text-[#A3A3A3] hover:bg-white/60 dark:hover:bg-[#16161B]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#2563EB]' : ''}`} />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-full tabular-nums ${
                        item.id === 'approvals' && data && data.summary.over24hCount > 0
                          ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200'
                          : 'bg-[#E9E7E1] dark:bg-[#26262E] text-[#404040] dark:text-[#D4D4D4]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="pt-4 border-t border-[#E5E3DC] dark:border-[#232329]">
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-[#737373] hover:text-[#171717] dark:hover:text-white cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-40 flex">
            <div className="fixed inset-0 bg-black/35" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative z-10 w-60 bg-[#F4F3EF] dark:bg-[#121216] p-4 flex flex-col justify-between shadow-xl">
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.Icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setPage(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs cursor-pointer ${
                        page === item.id ? 'bg-white dark:bg-[#1E1E24] font-semibold' : ''
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Icon className="w-4 h-4" />
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && <span>{item.badge}</span>}
                    </button>
                  );
                })}
              </nav>
              <button
                type="button"
                onClick={handleSignOut}
                className="flex items-center gap-2 px-3 py-2 text-xs text-[#737373] cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        )}

        {/* Main Monitoring Area */}
        <main className="flex-1 min-w-0 space-y-5">
          {banner && (
            <div
              role={banner.type === 'error' ? 'alert' : 'status'}
              className={`px-4 py-2.5 rounded-xl text-xs flex items-center justify-between gap-3 ${
                banner.type === 'error'
                  ? 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-900'
                  : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-900'
              }`}
            >
              <div className="flex items-center gap-2">
                {banner.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                )}
                <span>{banner.text}</span>
              </div>
              <button type="button" onClick={() => setBanner(null)} className="cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {loading && !data ? (
            <div className="space-y-4 py-6">
              <div className="h-7 w-80 rounded-lg bg-[#E9E7E1] dark:bg-[#1B1B22] animate-pulse" />
              <div className="h-56 rounded-2xl bg-white dark:bg-[#141418] animate-pulse" />
            </div>
          ) : data ? (
            <>
              {page === 'overview' && (
                <AdminOverviewView
                  data={data}
                  onOpenRequest={(r) => setSelectedRequest(r)}
                  onQuickApprove={(id) => void handleDecision(id, 'approved')}
                  onGoToApprovals={() => setPage('approvals')}
                  onGoToPeople={() => setPage('people')}
                />
              )}

              {page === 'approvals' && (
                <AdminApprovalsView
                  data={data}
                  onSelectRequest={(r) => setSelectedRequest(r)}
                  onBulkDecision={handleBulkDecision}
                />
              )}

              {page === 'people' && (
                <AdminPeopleView
                  data={data}
                  onAddPersonClick={() => setAddPersonOpen(true)}
                  onUpdateMember={async (memberId, patch) => {
                    try {
                      await apiPatchJson(`/api/admin/people/${memberId}`, patch);
                      showSuccess('Member updated.');
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                  onTogglePermission={async (key, val) => {
                    try {
                      await apiPatchJson('/api/admin/team-permissions', { [key]: val });
                      showSuccess('Team permission updated.');
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                />
              )}

              {page === 'all_work' && (
                <AdminAllWorkView
                  data={data}
                  onOpenRequest={(r) => setSelectedRequest(r)}
                  onUpdateTaskStatus={async (taskId, status) => {
                    try {
                      await apiPatchJson(`/api/admin/tasks/${taskId}`, { status });
                      showSuccess('Task updated.');
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                />
              )}

              {page === 'reports' && <AdminReportsView data={data} />}

              {page === 'settings' && (
                <AdminSettingsView
                  data={data}
                  darkMode={darkMode}
                  onToggleDarkMode={onToggleDarkMode}
                  onSaveProfile={async (patch) => {
                    try {
                      await apiPatchJson('/api/admin/profile', patch);
                      showSuccess('Profile saved.');
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                  onUpdateWorkspace={async (patch) => {
                    try {
                      await apiPatchJson('/api/admin/workspace', patch);
                      showSuccess('Workspace settings saved.');
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                  onChangePassword={async (currentPassword, newPassword) => {
                    await apiPostJson('/api/auth/change-password', {
                      currentPassword,
                      newPassword,
                    });
                    showSuccess('Password updated.');
                  }}
                  onSignOut={handleSignOut}
                />
              )}
            </>
          ) : null}
        </main>
      </div>

      {/* Request Detail Drawer */}
      {selectedRequest && data && (
        <AdminRequestDrawer
          request={selectedRequest}
          currentUserId={data.currentUser.id}
          onClose={() => setSelectedRequest(null)}
          onDecision={handleDecision}
          onAddComment={async (reqId, text) => {
            try {
              await apiPostJson(`/api/admin/requests/${reqId}/comment`, { text });
              showSuccess('Comment sent.');
              await loadData(true);
            } catch (err) {
              showError(err);
            }
          }}
        />
      )}

      {/* Add Member Modal */}
      {addPersonOpen && data && (
        <AddMemberModal
          departments={data.departments}
          onClose={() => setAddPersonOpen(false)}
          onAdd={async (payload) => {
            try {
              await apiPostJson('/api/admin/people', payload);
              showSuccess(`${payload.email} added.`);
              setAddPersonOpen(false);
              await loadData(true);
            } catch (err) {
              showError(err);
            }
          }}
        />
      )}
    </div>
  );
};

/* ---------- ADMIN SUB-VIEWS ---------- */

function AdminOverviewView({
  data,
  onOpenRequest,
  onQuickApprove,
  onGoToApprovals,
  onGoToPeople,
}: {
  data: AdminDashboardResponse;
  onOpenRequest: (r: ApprovalRequestItem) => void;
  onQuickApprove: (id: string) => void;
  onGoToApprovals: () => void;
  onGoToPeople: () => void;
}) {
  const { needsDecisionCount, over24hCount, overloadedCount } = data.summary;
  const pending = data.requests.filter(
    (r) => r.status === 'submitted' || r.status === 'in_review'
  );
  const activePeople = data.people.filter((p) => p.status === 'active');

  const summaryLine =
    needsDecisionCount === 0 && overloadedCount === 0
      ? 'Nothing needs your attention right now.'
      : `${needsDecisionCount} ${needsDecisionCount === 1 ? 'request needs' : 'requests need'} you, ${over24hCount} ${over24hCount === 1 ? 'is' : 'are'} over a day old, ${overloadedCount} ${overloadedCount === 1 ? 'person is' : 'people are'} overloaded.`;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight">Overview</h1>
        <p className="text-sm text-[#525252] dark:text-[#A3A3A3]">{summaryLine}</p>
      </div>

      {/* Needs your decision list */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#666666] dark:text-[#A3A3A3]">
            Needs your decision ({pending.length})
          </h2>
          <button
            type="button"
            onClick={onGoToApprovals}
            className="text-xs font-medium text-[#2563EB] hover:underline cursor-pointer"
          >
            Open full inbox
          </button>
        </div>

        <div className="bg-white dark:bg-[#141418] rounded-xl divide-y divide-[#ECEAE4] dark:divide-[#232329] px-4">
          {pending.length === 0 ? (
            <div className="py-8 text-center text-sm text-[#737373]">
              Nothing needs your decision right now.
            </div>
          ) : (
            pending.slice(0, 8).map((req) => {
              const stale = isOver24Hours(req.createdAtMs);
              const isOwn = req.requestedByUserId === data.currentUser.id;
              return (
                <div
                  key={req.id}
                  className={`py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    stale ? 'bg-amber-50/40 dark:bg-amber-950/15 -mx-4 px-4' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenRequest(req)}
                    className="flex items-center gap-3 text-left min-w-0 flex-1 cursor-pointer group"
                  >
                    <div className="w-8 h-8 rounded-full bg-[#EFECE6] dark:bg-[#222229] text-xs font-semibold flex items-center justify-center shrink-0">
                      {getInitials(req.requestedByName)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold group-hover:text-[#2563EB] truncate">
                          {req.title}
                        </span>
                        {stale && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-[11px] font-medium">
                            <Clock className="w-3 h-3" />
                            <span>Over 24h</span>
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#737373] flex flex-wrap items-center gap-2 mt-0.5">
                        <span>{req.requestedByName}</span>
                        <span>·</span>
                        <RequestTypeLabel type={req.type} customTypeTitle={req.customTypeTitle} />
                        <span>· {formatRelativeTime(req.createdAtMs)}</span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <UrgencyLabel urgency={req.urgency} />
                    {isOwn ? (
                      <span className="text-[11px] text-[#737373]">Another admin must review</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onQuickApprove(req.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        <span>Approve</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenRequest(req)}
                      className="px-2.5 py-1 rounded-lg bg-[#F4F2ED] dark:bg-[#222229] text-xs font-medium cursor-pointer"
                    >
                      Review
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Team at a glance list */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#666666] dark:text-[#A3A3A3]">
            Team at a glance
          </h2>
          <button
            type="button"
            onClick={onGoToPeople}
            className="text-xs font-medium text-[#2563EB] hover:underline cursor-pointer"
          >
            Manage people
          </button>
        </div>

        <div className="bg-white dark:bg-[#141418] rounded-xl divide-y divide-[#ECEAE4] dark:divide-[#232329] px-4">
          {activePeople.map((person) => (
            <div
              key={person.id}
              className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-7 h-7 rounded-full bg-[#EFECE6] dark:bg-[#222229] font-semibold flex items-center justify-center shrink-0">
                  {getInitials(person.name)}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-[#171717] dark:text-white truncate">
                    {person.name}
                  </div>
                  <div className="text-[#737373]">
                    {person.department} · {person.role}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 tabular-nums">
                <span className="text-[#525252] dark:text-[#A3A3A3]">
                  {person.openTasksCount} open {person.openTasksCount === 1 ? 'task' : 'tasks'}
                </span>
                {person.overdueTasksCount > 0 && (
                  <span className="text-red-700 dark:text-red-300 font-medium">
                    {person.overdueTasksCount} overdue
                  </span>
                )}
                <span className="text-[#737373]">
                  {person.pendingRequestsCount} pending
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                    person.workloadStatus === 'overloaded'
                      ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                      : person.workloadStatus === 'busy'
                      ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                  }`}
                >
                  {person.workloadStatus === 'overloaded' && <AlertTriangle className="w-3 h-3" />}
                  <span className="capitalize">{person.workloadStatus}</span>
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function AdminApprovalsView({
  data,
  onSelectRequest,
  onBulkDecision,
}: {
  data: AdminDashboardResponse;
  onSelectRequest: (r: ApprovalRequestItem) => void;
  onBulkDecision: (
    ids: string[],
    decision: 'approved' | 'rejected' | 'changes_requested' | 'in_review',
    comment?: string
  ) => Promise<boolean>;
}) {
  const [statusFilter, setStatusFilter] = useState<'needs_decision' | 'all' | RequestStatus>(
    'needs_decision'
  );
  const [typeFilter, setTypeFilter] = useState<'all' | RequestType>('all');
  const [personFilter, setPersonFilter] = useState<string>('all');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [urgencyFilter, setUrgencyFilter] = useState<'all' | PriorityLevel>('all');
  const [ageFilter, setAgeFilter] = useState<'all' | 'over_24h' | 'under_24h'>('all');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkActionModal, setBulkActionModal] = useState<'rejected' | 'changes_requested' | null>(
    null
  );
  const [bulkReason, setBulkReason] = useState('');
  const [bulkReasonError, setBulkReasonError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return data.requests.filter((r) => {
      if (statusFilter === 'needs_decision') {
        if (r.status !== 'submitted' && r.status !== 'in_review') return false;
      } else if (statusFilter !== 'all' && r.status !== statusFilter) {
        return false;
      }
      if (typeFilter !== 'all' && r.type !== typeFilter) return false;
      if (personFilter !== 'all' && r.requestedByName !== personFilter) return false;
      if (deptFilter !== 'all' && r.department !== deptFilter) return false;
      if (urgencyFilter !== 'all' && r.urgency !== urgencyFilter) return false;
      const stale = isOver24Hours(r.createdAtMs);
      if (ageFilter === 'over_24h' && !stale) return false;
      if (ageFilter === 'under_24h' && stale) return false;
      return true;
    });
  }, [data.requests, statusFilter, typeFilter, personFilter, deptFilter, urgencyFilter, ageFilter]);

  const selectableIds = useMemo(
    () =>
      filtered
        .filter(
          (r) =>
            (r.status === 'submitted' || r.status === 'in_review') &&
            r.requestedByUserId !== data.currentUser.id
        )
        .map((r) => r.id),
    [filtered, data.currentUser.id]
  );

  const allSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedIds.includes(id));

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleAll = () => {
    if (allSelected) setSelectedIds([]);
    else setSelectedIds(selectableIds);
  };

  const peopleNames = Array.from(new Set(data.requests.map((r) => r.requestedByName))).sort();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Approvals</h1>
          <p className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-0.5">
            Every request from the team. Select multiple items for bulk decisions.
          </p>
        </div>
      </div>

      {/* Filters Row */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as typeof statusFilter);
            setSelectedIds([]);
          }}
          className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#242429]"
        >
          <option value="needs_decision">Needs decision</option>
          <option value="all">All statuses</option>
          <option value="submitted">Submitted</option>
          <option value="in_review">In review</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="changes_requested">Changes requested</option>
        </select>

        <select
          aria-label="Filter by type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
          className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#242429]"
        >
          <option value="all">All types</option>
          {REQUEST_TYPE_OPTIONS.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by person"
          value={personFilter}
          onChange={(e) => setPersonFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#242429]"
        >
          <option value="all">All people</option>
          {peopleNames.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by department"
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#242429]"
        >
          <option value="all">All departments</option>
          {data.departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by urgency"
          value={urgencyFilter}
          onChange={(e) => setUrgencyFilter(e.target.value as typeof urgencyFilter)}
          className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#242429]"
        >
          <option value="all">All urgencies</option>
          <option value="critical">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Normal</option>
          <option value="low">Low</option>
        </select>

        <select
          aria-label="Filter by age"
          value={ageFilter}
          onChange={(e) => setAgeFilter(e.target.value as typeof ageFilter)}
          className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#242429]"
        >
          <option value="all">Any age</option>
          <option value="over_24h">Over 24 hours</option>
          <option value="under_24h">Last 24 hours</option>
        </select>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="px-4 py-2.5 rounded-xl bg-[#171717] dark:bg-[#1E293B] text-white flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-semibold">{selectedIds.length} selected</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void onBulkDecision(selectedIds, 'approved').then((ok) => {
                  if (ok) setSelectedIds([]);
                });
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
            >
              Approve selected
            </button>
            <button
              type="button"
              onClick={() => {
                setBulkReasonError(null);
                setBulkActionModal('changes_requested');
              }}
              className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-semibold cursor-pointer"
            >
              Request changes
            </button>
            <button
              type="button"
              onClick={() => {
                setBulkReasonError(null);
                setBulkActionModal('rejected');
              }}
              className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
            >
              Reject selected
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 text-neutral-300 hover:text-white cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Bulk Reason Modal */}
      {bulkActionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/40" onClick={() => setBulkActionModal(null)} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (bulkActionModal === 'rejected' && !bulkReason.trim()) {
                setBulkReasonError('A reason is required when rejecting requests.');
                return;
              }
              void onBulkDecision(selectedIds, bulkActionModal, bulkReason).then((ok) => {
                if (ok) {
                  setSelectedIds([]);
                  setBulkReason('');
                  setBulkReasonError(null);
                  setBulkActionModal(null);
                }
              });
            }}
            className="relative z-10 w-full max-w-md bg-white dark:bg-[#141418] rounded-2xl p-5 space-y-4 shadow-2xl"
          >
            <h2 className="font-display text-base font-bold">
              {bulkActionModal === 'rejected'
                ? `Reject ${selectedIds.length} selected`
                : `Request changes on ${selectedIds.length} selected`}
            </h2>
            <textarea
              rows={3}
              value={bulkReason}
              onChange={(e) => {
                setBulkReason(e.target.value);
                setBulkReasonError(null);
              }}
              placeholder={
                bulkActionModal === 'rejected'
                  ? 'Reason for rejection (required)...'
                  : 'What needs to be changed?'
              }
              className="w-full px-3 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-xs"
            />
            {bulkReasonError && (
              <p className="text-xs text-red-700 dark:text-red-300">{bulkReasonError}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBulkActionModal(null)}
                className="px-3 py-1.5 text-xs text-[#737373] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className={`px-4 py-1.5 rounded-xl text-white text-xs font-semibold cursor-pointer ${
                  bulkActionModal === 'rejected' ? 'bg-red-600' : 'bg-orange-600'
                }`}
              >
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inbox List */}
      <div className="bg-white dark:bg-[#141418] rounded-xl divide-y divide-[#ECEAE4] dark:divide-[#232329] px-4">
        {selectableIds.length > 0 && (
          <div className="py-2.5 flex items-center gap-3 text-xs text-[#737373]">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              aria-label="Select all pending requests"
              className="w-4 h-4 accent-[#2563EB] cursor-pointer"
            />
            <span>Select all pending ({selectableIds.length})</span>
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#737373]">
            No requests match your filters.
          </div>
        ) : (
          filtered.map((req) => {
            const isPending = req.status === 'submitted' || req.status === 'in_review';
            const isOwn = req.requestedByUserId === data.currentUser.id;
            const stale = isPending && isOver24Hours(req.createdAtMs);
            const checked = selectedIds.includes(req.id);

            return (
              <div
                key={req.id}
                className={`py-3 flex items-center gap-3 ${
                  stale ? 'bg-amber-50/40 dark:bg-amber-950/15 -mx-4 px-4' : ''
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!isPending || isOwn}
                  checked={checked}
                  onChange={() => toggleSelect(req.id)}
                  aria-label={`Select ${req.title}`}
                  className="w-4 h-4 accent-[#2563EB] cursor-pointer disabled:opacity-30 shrink-0"
                />

                <button
                  type="button"
                  onClick={() => onSelectRequest(req)}
                  className="flex-1 min-w-0 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer group"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold group-hover:text-[#2563EB] truncate">
                        {req.title}
                      </span>
                      {stale && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-[11px] font-medium">
                          <Clock className="w-3 h-3" />
                          <span>Over 24h</span>
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#737373] flex flex-wrap items-center gap-2">
                      <span>{req.requestedByName}</span>
                      <span>· {req.department}</span>
                      <span>·</span>
                      <RequestTypeLabel type={req.type} customTypeTitle={req.customTypeTitle} />
                      <span>· {formatRelativeTime(req.createdAtMs)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <UrgencyLabel urgency={req.urgency} />
                    <RequestStatusPill status={req.status} />
                  </div>
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function AdminPeopleView({
  data,
  onAddPersonClick,
  onUpdateMember,
  onTogglePermission,
}: {
  data: AdminDashboardResponse;
  onAddPersonClick: () => void;
  onUpdateMember: (
    memberId: string,
    patch: { role?: 'Admin' | 'Team'; status?: 'active' | 'suspended'; department?: string }
  ) => Promise<void>;
  onTogglePermission: (key: keyof TeamPermissionsConfig, value: boolean) => Promise<void>;
}) {
  const permItems: { key: keyof TeamPermissionsConfig; label: string }[] = [
    { key: 'canCreateWorkflows', label: 'Team can create workflows' },
    { key: 'canCreateTasks', label: 'Team can create tasks' },
    { key: 'canUploadKnowledge', label: 'Team can upload Knowledge documents' },
    { key: 'canSubmitWorkflowRequests', label: 'Team can submit workflow requests' },
    { key: 'canSubmitExpenseRequests', label: 'Team can submit expense requests' },
    { key: 'canSubmitPurchaseRequests', label: 'Team can submit purchase requests' },
    { key: 'canSubmitTimeOffRequests', label: 'Team can submit time off requests' },
    { key: 'canSubmitAccessRequests', label: 'Team can submit access requests' },
    { key: 'canSubmitDocumentSignoffRequests', label: 'Team can submit document sign-off requests' },
    { key: 'canSubmitOtherRequests', label: 'Team can submit other custom requests' },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">People</h1>
          <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-0.5">
            Manage team members, roles, and what Team can do.
          </p>
        </div>
        <button
          type="button"
          onClick={onAddPersonClick}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>Add member</span>
        </button>
      </div>

      {/* Member Directory */}
      <div className="bg-white dark:bg-[#141418] rounded-xl divide-y divide-[#ECEAE4] dark:divide-[#232329] px-4">
        {data.people.map((person) => {
          const isSelf = person.userId === data.currentUser.id;
          return (
            <div
              key={person.id}
              className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-full bg-[#EFECE6] dark:bg-[#222229] font-semibold flex items-center justify-center shrink-0">
                  {getInitials(person.name)}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <span className="truncate">{person.name}</span>
                    {person.status === 'suspended' && (
                      <span className="px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-[11px]">
                        Deactivated
                      </span>
                    )}
                  </div>
                  <div className="text-[#737373]">
                    {person.email} · {person.department}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`Role for ${person.name}`}
                  value={person.role}
                  disabled={isSelf}
                  onChange={(e) =>
                    void onUpdateMember(person.id, {
                      role: e.target.value as 'Admin' | 'Team',
                    })
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32] disabled:opacity-60"
                >
                  <option value="Team">Team</option>
                  <option value="Admin">Admin</option>
                </select>

                {!isSelf && (
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateMember(person.id, {
                        status: person.status === 'active' ? 'suspended' : 'active',
                      })
                    }
                    className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                      person.status === 'active'
                        ? 'text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30'
                        : 'text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                    }`}
                  >
                    {person.status === 'active' ? 'Deactivate' : 'Reactivate'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Team Permissions Toggles */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold">Team permissions</h2>
          <p className="text-xs text-[#737373]">
            Control what Team members can create or submit across the workspace.
          </p>
        </div>

        <div className="bg-white dark:bg-[#141418] rounded-xl divide-y divide-[#ECEAE4] dark:divide-[#232329] px-4">
          {permItems.map((item) => {
            const enabled = data.teamPermissions[item.key];
            const switchId = `perm-switch-${item.key}`;
            return (
              <div
                key={item.key}
                className="py-3 flex items-center justify-between gap-4"
              >
                <label htmlFor={switchId} className="text-sm cursor-pointer flex-1">
                  {item.label}
                </label>
                <button
                  id={switchId}
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  onClick={() => void onTogglePermission(item.key, !enabled)}
                  className={`w-10 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                    enabled ? 'bg-[#2563EB]' : 'bg-[#D6D3CB] dark:bg-[#33333C]'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                      enabled ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function AdminAllWorkView({
  data,
  onOpenRequest,
  onUpdateTaskStatus,
}: {
  data: AdminDashboardResponse;
  onOpenRequest: (r: ApprovalRequestItem) => void;
  onUpdateTaskStatus: (taskId: string, status: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<'all' | 'overdue' | 'blocked' | 'waiting_24h'>('all');
  const todayStr = new Date().toISOString().slice(0, 10);

  const staleRequests = data.requests.filter(
    (r) =>
      (r.status === 'submitted' || r.status === 'in_review') && isOver24Hours(r.createdAtMs)
  );
  const overdueTasks = data.tasks.filter(
    (t) => t.status !== 'completed' && t.dueDate && t.dueDate < todayStr
  );
  const blockedTasks = data.tasks.filter((t) => t.status === 'blocked');
  const blockedWorkflows = data.workflows.filter((w) => w.status === 'blocked');

  const visibleTasks =
    filter === 'overdue'
      ? overdueTasks
      : filter === 'blocked'
      ? blockedTasks
      : filter === 'waiting_24h'
      ? []
      : data.tasks;

  const visibleWorkflows =
    filter === 'blocked'
      ? blockedWorkflows
      : filter === 'overdue'
      ? data.workflows.filter(
          (w) => w.status !== 'completed' && w.dueDate && w.dueDate < todayStr
        )
      : filter === 'waiting_24h'
      ? []
      : data.workflows;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold">All Work</h1>
        <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-0.5">
          Who is working on what, overdue tasks, blocked items, and requests waiting over 24 hours.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {[
          { id: 'all', label: 'All work' },
          { id: 'overdue', label: `Overdue (${overdueTasks.length})` },
          {
            id: 'blocked',
            label: `Blocked (${blockedTasks.length + blockedWorkflows.length})`,
          },
          { id: 'waiting_24h', label: `Waiting > 24h (${staleRequests.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id as typeof filter)}
            className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
              filter === tab.id
                ? 'bg-[#171717] dark:bg-white text-white dark:text-[#171717]'
                : 'bg-white dark:bg-[#141418] text-[#525252] dark:text-[#A3A3A3]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {(filter === 'all' || filter === 'waiting_24h') && staleRequests.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
            Requests waiting over 24 hours
          </h2>
          <div className="bg-amber-50/60 dark:bg-amber-950/20 rounded-xl divide-y divide-amber-200/60 dark:divide-amber-900/40 px-4">
            {staleRequests.map((req) => (
              <button
                key={req.id}
                type="button"
                onClick={() => onOpenRequest(req)}
                className="w-full py-3 text-left flex items-center justify-between gap-4 cursor-pointer"
              >
                <div>
                  <div className="text-sm font-semibold">{req.title}</div>
                  <div className="text-xs text-[#666666] dark:text-[#A3A3A3]">
                    {req.requestedByName} · {req.department} · Waiting {formatRelativeTime(req.createdAtMs)}
                  </div>
                </div>
                <RequestStatusPill status={req.status} />
              </button>
            ))}
          </div>
        </section>
      )}

      {filter !== 'waiting_24h' && (
        <>
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#666666] dark:text-[#A3A3A3]">
              Tasks ({visibleTasks.length})
            </h2>
            <div className="bg-white dark:bg-[#141418] rounded-xl divide-y divide-[#ECEAE4] dark:divide-[#232329] px-4">
              {visibleTasks.length === 0 ? (
                <div className="py-6 text-sm text-[#737373]">No tasks match this filter.</div>
              ) : (
                visibleTasks.map((t) => {
                  const overdue = t.status !== 'completed' && t.dueDate && t.dueDate < todayStr;
                  return (
                    <div
                      key={t.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium">{t.title}</div>
                        <div className="text-[#737373] mt-0.5">
                          {t.assignee} · {t.department} ·{' '}
                          <span className={overdue ? 'text-red-700 dark:text-red-300 font-medium' : ''}>
                            {overdue ? `Overdue (${t.dueDate})` : formatShortDate(t.dueDate)}
                          </span>
                        </div>
                      </div>
                      <select
                        aria-label={`Status for ${t.title}`}
                        value={t.status}
                        onChange={(e) => void onUpdateTaskStatus(t.id, e.target.value)}
                        className="px-2.5 py-1 rounded-lg bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32]"
                      >
                        <option value="todo">To do</option>
                        <option value="in_progress">In progress</option>
                        <option value="blocked">Blocked</option>
                        <option value="completed">Completed</option>
                      </select>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#666666] dark:text-[#A3A3A3]">
              Workflows ({visibleWorkflows.length})
            </h2>
            <div className="bg-white dark:bg-[#141418] rounded-xl divide-y divide-[#ECEAE4] dark:divide-[#232329] px-4">
              {visibleWorkflows.length === 0 ? (
                <div className="py-6 text-sm text-[#737373]">No workflows match this filter.</div>
              ) : (
                visibleWorkflows.map((wf) => (
                  <div
                    key={wf.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="text-sm font-medium">{wf.title}</div>
                      <div className="text-[#737373] mt-0.5">
                        Owner: {wf.ownerName || 'Teammate'} · {wf.category}
                        {wf.blockedReason && ` · Blocked: ${wf.blockedReason}`}
                      </div>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#F4F3EF] dark:bg-[#222229] capitalize">
                      {wf.status.replace('_', ' ')}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function AdminReportsView({ data }: { data: AdminDashboardResponse }) {
  const [tab, setTab] = useState<'charts' | 'audit'>('charts');
  const [auditQuery, setAuditQuery] = useState('');

  const topType = [...data.reports.byType].sort((a, b) => b.count - a.count)[0];
  const topPerson = [...data.reports.byPerson].sort((a, b) => b.count - a.count)[0];
  const latestWeek = data.reports.completedPerWeek[data.reports.completedPerWeek.length - 1];

  const filteredLogs = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return data.auditLogs;
    return data.auditLogs.filter(
      (l) =>
        l.summary.toLowerCase().includes(q) ||
        l.actor.toLowerCase().includes(q) ||
        l.eventType.toLowerCase().includes(q)
    );
  }, [data.auditLogs, auditQuery]);

  const exportLogs = (format: 'csv' | 'json') => {
    const rows = data.auditLogs;
    const content =
      format === 'json'
        ? JSON.stringify(rows, null, 2)
        : [
            'Time,Actor,Event,Title,Summary,Status',
            ...rows.map((r) =>
              [
                new Date(r.createdAtMs).toISOString(),
                `"${r.actor.replace(/"/g, '""')}"`,
                r.eventType,
                `"${r.workflowTitle.replace(/"/g, '""')}"`,
                `"${r.summary.replace(/"/g, '""')}"`,
                r.status,
              ].join(',')
            ),
          ].join('\n');
    const blob = new Blob([content], {
      type: format === 'json' ? 'application/json' : 'text/csv',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `flowstate-audit-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">Reports &amp; Audit</h1>
          <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-0.5">
            Approval rate: <strong>{data.reports.approvalRate}%</strong> · Average approval time:{' '}
            <strong>{data.reports.avgApprovalHours} hours</strong>
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setTab('charts')}
            className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
              tab === 'charts'
                ? 'bg-[#171717] dark:bg-white text-white dark:text-[#171717]'
                : 'bg-white dark:bg-[#141418]'
            }`}
          >
            Reports
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
              tab === 'audit'
                ? 'bg-[#171717] dark:bg-white text-white dark:text-[#171717]'
                : 'bg-white dark:bg-[#141418]'
            }`}
          >
            Audit log ({data.auditLogs.length})
          </button>
        </div>
      </div>

      {tab === 'charts' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Requests by Type */}
          <div className="min-w-0 bg-white dark:bg-[#141418] rounded-xl p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold">Requests by type</h2>
              <p className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-0.5">
                {topType
                  ? `${topType.name} requests are most common (${topType.count} total).`
                  : 'No requests submitted yet.'}
              </p>
            </div>
            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
                <BarChart data={data.reports.byType}>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.12} vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'currentColor' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'currentColor' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#17171C',
                      border: 'none',
                      borderRadius: '10px',
                      color: '#F4F4F5',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" fill="#2563EB" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Requests by Person */}
          <div className="min-w-0 bg-white dark:bg-[#141418] rounded-xl p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold">Requests by person</h2>
              <p className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-0.5">
                {topPerson
                  ? `${topPerson.name} has submitted the most requests (${topPerson.count}).`
                  : 'No requests submitted yet.'}
              </p>
            </div>
            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
                <BarChart data={data.reports.byPerson}>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.12} vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'currentColor' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'currentColor' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#17171C',
                      border: 'none',
                      borderRadius: '10px',
                      color: '#F4F4F5',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" fill="#2563EB" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Work Completed per Week */}
          <div className="min-w-0 lg:col-span-2 bg-white dark:bg-[#141418] rounded-xl p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold">Work completed per week</h2>
              <p className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-0.5">
                {latestWeek
                  ? `${latestWeek.completed} items completed or approved this week across the team.`
                  : 'Completion history will appear as work finishes.'}
              </p>
            </div>
            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
                <AreaChart data={data.reports.completedPerWeek}>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.12} vertical={false} />
                  <XAxis dataKey="week" tick={{ fontSize: 11, fill: 'currentColor' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'currentColor' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#17171C',
                      border: 'none',
                      borderRadius: '10px',
                      color: '#F4F4F5',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="completed"
                    stroke="#2563EB"
                    fill="#2563EB"
                    fillOpacity={0.14}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={auditQuery}
              onChange={(e) => setAuditQuery(e.target.value)}
              placeholder="Filter audit log by person, decision, or item..."
              className="w-full sm:w-80 px-3.5 py-2 rounded-xl bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#242429] text-xs"
            />
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => exportLogs('csv')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#242429] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => exportLogs('json')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#242429] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>JSON</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-[#141418] rounded-xl divide-y divide-[#ECEAE4] dark:divide-[#232329] px-4">
            {filteredLogs.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#737373]">
                No audit entries match your search.
              </div>
            ) : (
              filteredLogs.map((log) => (
                <div
                  key={log.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#171717] dark:text-white">{log.summary}</div>
                    <div className="text-[#737373] mt-0.5">
                      {log.actor} · {log.eventType}
                    </div>
                  </div>
                  <span className="text-[11px] text-[#8E8E93] shrink-0">
                    {new Date(log.createdAtMs).toLocaleString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function AdminSettingsView({
  data,
  darkMode,
  onToggleDarkMode,
  onSaveProfile,
  onUpdateWorkspace,
  onChangePassword,
  onSignOut,
}: {
  data: AdminDashboardResponse;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSaveProfile: (patch: { displayName: string; notifyApprovals: boolean }) => Promise<void>;
  onUpdateWorkspace: (patch: { name?: string; addDepartment?: string }) => Promise<void>;
  onChangePassword: (cur: string, next: string) => Promise<void>;
  onSignOut: () => void;
}) {
  const [adminName, setAdminName] = useState(data.currentUser.name);
  const [notifyApprovals, setNotifyApprovals] = useState(data.currentUser.notifyApprovals);
  const [wsName, setWsName] = useState(data.workspaceName);
  const [newDept, setNewDept] = useState('');
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [passError, setPassError] = useState<string | null>(null);

  useEffect(() => {
    setAdminName(data.currentUser.name);
    setNotifyApprovals(data.currentUser.notifyApprovals);
    setWsName(data.workspaceName);
  }, [data.currentUser.name, data.currentUser.notifyApprovals, data.workspaceName]);

  return (
    <div className="max-w-xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold">Profile &amp; Settings</h1>
        <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-0.5">
          {data.currentUser.name} ({data.currentUser.email}) · Admin · {data.currentUser.department}
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSaveProfile({ displayName: adminName, notifyApprovals });
        }}
        className="bg-white dark:bg-[#141418] rounded-xl p-5 space-y-3 text-xs"
      >
        <div className="font-semibold text-sm">Your profile</div>
        <div className="space-y-1.5">
          <label className="block text-[#525252] dark:text-[#A3A3A3]">Display name</label>
          <input
            type="text"
            required
            value={adminName}
            onChange={(e) => setAdminName(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32] text-sm"
          />
        </div>
        <label className="flex items-center justify-between py-1 cursor-pointer">
          <span className="text-sm">Notify me on new requests and 24h reminders</span>
          <input
            type="checkbox"
            checked={notifyApprovals}
            onChange={(e) => setNotifyApprovals(e.target.checked)}
            className="w-4 h-4 accent-[#2563EB]"
          />
        </label>
        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-semibold cursor-pointer"
          >
            Save profile
          </button>
        </div>
      </form>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onUpdateWorkspace({ name: wsName });
        }}
        className="bg-white dark:bg-[#141418] rounded-xl p-5 space-y-3 text-xs"
      >
        <label className="block font-semibold text-sm">Company name</label>
        <div className="flex gap-2">
          <input
            type="text"
            value={wsName}
            onChange={(e) => setWsName(e.target.value)}
            className="flex-1 px-3 py-2 rounded-lg bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32] text-sm"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-semibold cursor-pointer"
          >
            Save
          </button>
        </div>
      </form>

      <div className="bg-white dark:bg-[#141418] rounded-xl p-5 space-y-3 text-xs">
        <div className="font-semibold text-sm">Departments</div>
        <div className="flex flex-wrap gap-1.5">
          {data.departments.map((d) => (
            <span
              key={d}
              className="px-2.5 py-1 rounded-full bg-[#F4F3EF] dark:bg-[#1C1C20] text-[#404040] dark:text-[#D4D4D4]"
            >
              {d}
            </span>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newDept.trim()) return;
            void onUpdateWorkspace({ addDepartment: newDept }).then(() => setNewDept(''));
          }}
          className="flex gap-2 pt-1"
        >
          <input
            type="text"
            value={newDept}
            onChange={(e) => setNewDept(e.target.value)}
            placeholder="Add department..."
            className="flex-1 px-3 py-2 rounded-lg bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32]"
          />
          <button
            type="submit"
            className="px-3.5 py-2 rounded-lg bg-[#171717] dark:bg-white text-white dark:text-[#171717] font-semibold cursor-pointer"
          >
            Add
          </button>
        </form>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPassError(null);
          void onChangePassword(curPass, newPass)
            .then(() => {
              setCurPass('');
              setNewPass('');
            })
            .catch((err) => {
              setPassError(err instanceof Error ? err.message : 'Failed to update password.');
            });
        }}
        className="bg-white dark:bg-[#141418] rounded-xl p-5 space-y-3 text-xs"
      >
        <div className="font-semibold text-sm">Password &amp; theme</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="password"
            placeholder="Current password"
            value={curPass}
            onChange={(e) => setCurPass(e.target.value)}
            required
            className="px-3 py-2 rounded-lg bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32]"
          />
          <input
            type="password"
            placeholder="New password"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            required
            minLength={6}
            className="px-3 py-2 rounded-lg bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32]"
          />
        </div>
        {passError && <p className="text-xs text-red-700 dark:text-red-300">{passError}</p>}
        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="text-xs text-[#525252] dark:text-[#A3A3A3] hover:underline cursor-pointer"
          >
            Theme: {darkMode ? 'Dark' : 'Light'} (switch)
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-semibold cursor-pointer"
          >
            Update password
          </button>
        </div>
      </form>

      <button
        type="button"
        onClick={onSignOut}
        className="inline-flex items-center gap-2 text-xs font-medium text-red-700 dark:text-red-300 hover:underline cursor-pointer"
      >
        <LogOut className="w-3.5 h-3.5" />
        <span>Sign out</span>
      </button>
    </div>
  );
}

/* ---------- ADMIN DRAWERS & MODALS ---------- */

function AdminRequestDrawer({
  request,
  currentUserId,
  onClose,
  onDecision,
  onAddComment,
}: {
  request: ApprovalRequestItem;
  currentUserId: string;
  onClose: () => void;
  onDecision: (
    id: string,
    decision: 'approved' | 'rejected' | 'changes_requested' | 'in_review',
    comment?: string
  ) => Promise<void>;
  onAddComment: (id: string, text: string) => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const [commentText, setCommentText] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);

  useEffect(() => {
    setNote('');
    setCommentText('');
    setRejectError(null);
  }, [request.id]);

  const isOwn = request.requestedByUserId === currentUserId;
  const isDecided = request.status === 'approved' || request.status === 'rejected';

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/35" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg bg-white dark:bg-[#141418] h-full overflow-y-auto p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <RequestStatusPill status={request.status} />
              {isOver24Hours(request.createdAtMs) && !isDecided && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-[11px] font-medium">
                  <Clock className="w-3 h-3" />
                  <span>Over 24h</span>
                </span>
              )}
            </div>
            <h2 className="font-display text-lg font-bold">{request.title}</h2>
            <div className="text-xs text-[#737373] flex flex-wrap items-center gap-2">
              <span>From {request.requestedByName}</span>
              <span>· {request.department}</span>
              <span>·</span>
              <RequestTypeLabel type={request.type} customTypeTitle={request.customTypeTitle} />
              {request.dueDate && <span>· Due {request.dueDate}</span>}
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-sm text-[#333333] dark:text-[#D4D4D4] whitespace-pre-wrap">
          {request.details}
        </p>

        {request.attachmentName && (
          <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#F4F3EF] dark:bg-[#1C1C20] text-xs">
            <span className="inline-flex items-center gap-2 truncate">
              <Paperclip className="w-3.5 h-3.5" />
              <span className="truncate">{request.attachmentName}</span>
            </span>
            {request.attachmentData && (
              <a
                href={request.attachmentData}
                download={request.attachmentName}
                className="text-[#2563EB] font-medium hover:underline"
              >
                Download
              </a>
            )}
          </div>
        )}

        {!isDecided && (
          <div className="p-4 rounded-xl bg-[#F4F3EF] dark:bg-[#1C1C20] space-y-3">
            {isOwn ? (
              <p className="text-xs text-amber-800 dark:text-amber-200">
                You submitted this request. Another Admin must review and decide it.
              </p>
            ) : (
              <>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    setRejectError(null);
                  }}
                  placeholder="Decision comment (required if rejecting)..."
                  className="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#2C2C32] text-xs"
                />
                {rejectError && (
                  <p className="text-xs text-red-700 dark:text-red-300">{rejectError}</p>
                )}
                <div className="flex flex-wrap gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => void onDecision(request.id, 'approved', note)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Approve</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!note.trim()) {
                        setRejectError('Please enter a reason before rejecting.');
                        return;
                      }
                      void onDecision(request.id, 'rejected', note);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Reject</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDecision(request.id, 'changes_requested', note)}
                    className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-semibold cursor-pointer"
                  >
                    Request changes
                  </button>
                  {request.status === 'submitted' && (
                    <button
                      type="button"
                      onClick={() => void onDecision(request.id, 'in_review')}
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#141418] border border-[#E5E3DC] dark:border-[#2C2C32] font-medium cursor-pointer"
                    >
                      Mark In review
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        <div className="space-y-2.5 pt-3 border-t border-[#ECEAE4] dark:border-[#232329]">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#737373]">
            History
          </h3>
          <div className="space-y-2 text-xs">
            {(request.history || []).map((h) => (
              <div key={h.id} className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-medium">{h.actorName}</span>{' '}
                  <span className="text-[#666666] dark:text-[#A3A3A3]">{h.action}</span>
                  {h.note && <div className="text-[#737373]">&ldquo;{h.note}&rdquo;</div>}
                </div>
                <span className="text-[11px] text-[#8E8E93] shrink-0">
                  {formatRelativeTime(h.createdAtMs)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-2.5 pt-3 border-t border-[#ECEAE4] dark:border-[#232329]">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#737373]">
            Comments
          </h3>
          <div className="space-y-2 text-xs">
            {(request.comments || []).length === 0 ? (
              <p className="text-[#737373]">No comments yet.</p>
            ) : (
              request.comments.map((c) => (
                <div key={c.id}>
                  <span className="font-semibold">{c.authorName}</span>{' '}
                  <span className="text-[#8E8E93]">
                    ({c.authorRole}) · {formatRelativeTime(c.createdAtMs)}
                  </span>
                  <p className="text-[#525252] dark:text-[#D4D4D4]">{c.text}</p>
                </div>
              ))
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!commentText.trim()) return;
              void onAddComment(request.id, commentText).then(() => setCommentText(''));
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Write a comment..."
              className="flex-1 px-3 py-2 rounded-lg bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32] text-xs"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function AddMemberModal({
  departments,
  onClose,
  onAdd,
}: {
  departments: string[];
  onClose: () => void;
  onAdd: (payload: {
    name: string;
    email: string;
    password: string;
    role: 'Admin' | 'Team';
    department: string;
  }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('Team@12345');
  const [role, setRole] = useState<'Admin' | 'Team'>('Team');
  const [department, setDepartment] = useState(departments[0] || 'Operations');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/35" onClick={onClose} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onAdd({ name, email, password, role, department });
        }}
        className="relative z-10 w-full max-w-md bg-white dark:bg-[#141418] rounded-2xl p-6 space-y-3 text-xs shadow-2xl"
      >
        <div className="flex items-center justify-between pb-1">
          <h2 className="font-display text-base font-bold">Add team member</h2>
          <button type="button" onClick={onClose} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <input
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Full name"
          className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32] text-sm"
        />
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email address"
          className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32] text-sm"
        />
        <input
          type="text"
          required
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Temporary password"
          className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32] text-sm"
        />
        <div className="grid grid-cols-2 gap-2">
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as 'Admin' | 'Team')}
            className="px-3 py-2 rounded-xl bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32]"
          >
            <option value="Team">Team</option>
            <option value="Admin">Admin</option>
          </select>
          <select
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[#F4F3EF] dark:bg-[#1C1C20] border border-[#E5E3DC] dark:border-[#2C2C32]"
          >
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3 py-2 text-[#737373] cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-semibold cursor-pointer"
          >
            Add member
          </button>
        </div>
      </form>
    </div>
  );
}
