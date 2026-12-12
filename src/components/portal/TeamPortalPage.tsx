import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  FileText,
  GitBranch,
  Home,
  Inbox,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Paperclip,
  Plus,
  Search,
  Send,
  Share2,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import {
  apiDeleteJson,
  apiGetJson,
  apiPatchJson,
  apiPostJson,
  setStoredSessionToken,
} from '../../lib/api';
import {
  ApprovalRequestItem,
  KnowledgeDoc,
  NotificationItem,
  PriorityLevel,
  RequestType,
  TaskItem,
  TeamNavPage,
  TeamPermissionsConfig,
  Workflow,
  WorkflowStepItem,
} from '../../types';
import {
  formatRelativeTime,
  formatShortDate,
  getInitials,
  PortalNotificationsMenu,
  REQUEST_TYPE_OPTIONS,
  RequestStatusPill,
  RequestTypeLabel,
  ThemeToggleButton,
  UrgencyLabel,
  useWorkspaceLiveSync,
} from './portalUtils';

interface TeamDashboardResponse {
  workspaceId: string;
  workspaceName: string;
  currentUser: {
    id: string;
    name: string;
    email: string;
    department: string;
    jobTitle: string;
    role: 'Team';
    themePreference: 'light' | 'dark' | 'system';
    notifyApprovals: boolean;
  };
  summary: {
    dueTodayCount: number;
    overdueCount: number;
    waitingOnAdminCount: number;
    changesRequestedCount: number;
    openTasksCount: number;
    sharedCount: number;
  };
  myTasks: TaskItem[];
  myWorkflows: Workflow[];
  sharedWorkflows: Workflow[];
  myRequests: ApprovalRequestItem[];
  documents: KnowledgeDoc[];
  notifications: NotificationItem[];
  departments: string[];
  stepOwnerOptions: { id: string; name: string; department: string }[];
  teamPermissions: TeamPermissionsConfig;
}

interface TeamPortalPageProps {
  onNavigate: (path: '/signin' | '/admin' | '/team') => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

const REQUEST_PERM_KEY_MAP: Record<RequestType, keyof TeamPermissionsConfig> = {
  workflow: 'canSubmitWorkflowRequests',
  expense: 'canSubmitExpenseRequests',
  purchase: 'canSubmitPurchaseRequests',
  time_off: 'canSubmitTimeOffRequests',
  access: 'canSubmitAccessRequests',
  document_signoff: 'canSubmitDocumentSignoffRequests',
  other: 'canSubmitOtherRequests',
};

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export const TeamPortalPage: React.FC<TeamPortalPageProps> = ({
  onNavigate,
  darkMode,
  onToggleDarkMode,
}) => {
  const [page, setPage] = useState<TeamNavPage>('today');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<TeamDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Selected detail drawers
  const [selectedWorkflow, setSelectedWorkflow] = useState<Workflow | null>(null);
  const [selectedRequest, setSelectedRequest] = useState<ApprovalRequestItem | null>(null);
  const [selectedDoc, setSelectedDoc] = useState<KnowledgeDoc | null>(null);

  // Modals
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newWorkflowOpen, setNewWorkflowOpen] = useState(false);
  const [newRequestOpen, setNewRequestOpen] = useState(false);
  const [requestPresetWorkflow, setRequestPresetWorkflow] = useState<Workflow | null>(null);
  const [uploadDocOpen, setUploadDocOpen] = useState(false);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await apiGetJson<TeamDashboardResponse>('/api/team/dashboard');
        if (!res || !res.summary || !res.currentUser) {
          throw new Error('Unexpected response from server. Restart the server and reload.');
        }
        setData(res);
        setSelectedRequest((prev) =>
          prev ? res.myRequests.find((r) => r.id === prev.id) || prev : null
        );
        setSelectedWorkflow((prev) =>
          prev
            ? [...res.myWorkflows, ...res.sharedWorkflows].find((w) => w.id === prev.id) || prev
            : null
        );
      } catch (err) {
        const status = (err as Error & { status?: number })?.status;
        if (status === 401) {
          setStoredSessionToken(null);
          onNavigate('/signin');
          return;
        }
        if (!silent) {
          setBanner({
            type: 'error',
            text: err instanceof Error ? err.message : 'Unable to load your workspace.',
          });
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

  useWorkspaceLiveSync(Boolean(data), () => {
    void loadData(true);
  });

  const showSuccess = (text: string) => {
    setBanner({ type: 'success', text });
  };

  const showError = (err: unknown, fallback = 'Something went wrong.') => {
    setBanner({
      type: 'error',
      text: err instanceof Error ? err.message : fallback,
    });
  };

  const handleSignOut = () => {
    setStoredSessionToken(null);
    onNavigate('/signin');
  };

  const handleMarkNotifRead = async (id: string) => {
    if (!data?.workspaceId) return;
    try {
      await apiPatchJson(`/api/workspaces/${data.workspaceId}/notifications/${id}/read`, {});
      await loadData(true);
    } catch {
      // Ignore transient notification read error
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

  const navItems: {
    id: TeamNavPage;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'today', label: 'Today', Icon: Home },
    {
      id: 'my_work',
      label: 'My Work',
      Icon: CheckSquare,
      badge: data?.summary?.openTasksCount || undefined,
    },
    {
      id: 'my_requests',
      label: 'My Requests',
      Icon: Inbox,
      badge: data?.summary?.waitingOnAdminCount || undefined,
    },
    {
      id: 'shared',
      label: 'Shared with me',
      Icon: Share2,
      badge: data?.summary?.sharedCount || undefined,
    },
    { id: 'knowledge', label: 'Knowledge', Icon: BookOpen },
    { id: 'profile', label: 'Profile', Icon: User },
  ];

  const todayStr = new Date().toISOString().slice(0, 10);

  return (
    <div className="min-h-screen bg-[#FAF9F6] dark:bg-[#0F0F12] text-[#171717] dark:text-[#F5F5F5] flex flex-col transition-colors">
      {/* Top Bar (Light & Task-Focused) */}
      <header className="sticky top-0 z-30 h-14 bg-[#FAF9F6]/90 dark:bg-[#0F0F12]/90 backdrop-blur-md border-b border-[#EAE8E3] dark:border-[#242429] px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Open menu"
            className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
          <img
            src="/icons/favicon_io/apple-touch-icon.png"
            alt="FLOWSTATE"
            className="w-7 h-7 rounded-lg object-cover shrink-0"
          />
          <span className="font-display font-bold text-sm tracking-tight text-[#171717] dark:text-white">
            FLOWSTATE
          </span>
          <span className="text-xs text-[#737373] hidden sm:inline">·</span>
          <span className="text-xs text-[#666666] dark:text-[#A3A3A3] truncate hidden sm:inline">
            {data?.workspaceName || 'Team Workspace'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setNewRequestOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New request</span>
          </button>

          <PortalNotificationsMenu
            notifications={data?.notifications || []}
            onMarkRead={(id) => void handleMarkNotifRead(id)}
            onMarkAllRead={() => void handleMarkAllNotifRead()}
            onSelectNotification={(n) => {
              if (n.linkSection === 'my_requests') setPage('my_requests');
              else if (n.linkSection === 'workflows') setPage('shared');
            }}
          />

          <ThemeToggleButton dark={darkMode} onToggle={onToggleDarkMode} />

          <button
            type="button"
            onClick={() => setPage('profile')}
            title={data?.currentUser.name || 'Profile'}
            className="w-8 h-8 rounded-full bg-[#EAE8E3] dark:bg-[#242429] text-[#171717] dark:text-white text-xs font-semibold flex items-center justify-center cursor-pointer"
          >
            {getInitials(data?.currentUser.name)}
          </button>
        </div>
      </header>

      <div className="flex-1 max-w-6xl w-full mx-auto flex gap-8 px-4 sm:px-6 py-6 sm:py-8">
        {/* Left Navigation Rail */}
        <aside className="hidden lg:flex w-52 shrink-0 flex-col justify-between">
          <nav aria-label="Team navigation" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.Icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPage(item.id)}
                  className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-sm transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#EFECE6] dark:bg-[#1D1D22] text-[#171717] dark:text-white font-semibold'
                      : 'text-[#525252] dark:text-[#A3A3A3] hover:bg-[#F3F1EC] dark:hover:bg-[#17171B] hover:text-[#171717] dark:hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#2563EB]' : ''}`} />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white dark:bg-[#26262C] text-[#525252] dark:text-[#D4D4D4] tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="pt-6 border-t border-[#EAE8E3] dark:border-[#242429]">
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#737373] hover:text-[#171717] dark:hover:text-white hover:bg-[#F3F1EC] dark:hover:bg-[#17171B] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-40 flex">
            <div className="fixed inset-0 bg-black/30" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative z-10 w-64 bg-[#FAF9F6] dark:bg-[#141418] p-5 flex flex-col justify-between shadow-xl">
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.Icon;
                  const active = page === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setPage(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm cursor-pointer ${
                        active
                          ? 'bg-[#EFECE6] dark:bg-[#222228] font-semibold'
                          : 'text-[#525252] dark:text-[#A3A3A3]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Icon className="w-4 h-4" />
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span className="text-[11px] tabular-nums">{item.badge}</span>
                      )}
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

        {/* Main Content */}
        <main className="flex-1 min-w-0 space-y-6">
          {banner && (
            <div
              role={banner.type === 'error' ? 'alert' : 'status'}
              className={`px-4 py-3 rounded-xl text-xs flex items-center justify-between gap-3 ${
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
              <button
                type="button"
                onClick={() => setBanner(null)}
                aria-label="Dismiss message"
                className="opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {loading && !data ? (
            <div className="space-y-4 py-8">
              <div className="h-8 w-64 rounded-lg bg-[#EFECE6] dark:bg-[#1D1D22] animate-pulse" />
              <div className="h-4 w-96 rounded-lg bg-[#EFECE6] dark:bg-[#1D1D22] animate-pulse" />
              <div className="h-48 rounded-2xl bg-white dark:bg-[#141418] animate-pulse mt-6" />
            </div>
          ) : data ? (
            <>
              {page === 'today' && (
                <TeamTodayView
                  data={data}
                  todayStr={todayStr}
                  onToggleTask={async (task) => {
                    try {
                      const nextStatus = task.status === 'completed' ? 'todo' : 'completed';
                      await apiPatchJson(`/api/team/tasks/${task.id}`, { status: nextStatus });
                      showSuccess(
                        nextStatus === 'completed' ? 'Task completed.' : 'Task reopened.'
                      );
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                  onOpenRequest={(reqItem) => {
                    setSelectedRequest(reqItem);
                    setPage('my_requests');
                  }}
                  onOpenWorkflow={(wf) => {
                    setSelectedWorkflow(wf);
                  }}
                  onNewTask={() => setNewTaskOpen(true)}
                  onNewRequest={() => setNewRequestOpen(true)}
                />
              )}

              {page === 'my_work' && (
                <TeamMyWorkView
                  data={data}
                  onNewTask={() => setNewTaskOpen(true)}
                  onNewWorkflow={() => setNewWorkflowOpen(true)}
                  onToggleTask={async (task) => {
                    try {
                      const nextStatus = task.status === 'completed' ? 'todo' : 'completed';
                      await apiPatchJson(`/api/team/tasks/${task.id}`, { status: nextStatus });
                      showSuccess(
                        nextStatus === 'completed' ? 'Task completed.' : 'Task reopened.'
                      );
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                  onDeleteTask={async (taskId) => {
                    try {
                      await apiDeleteJson(`/api/team/tasks/${taskId}`);
                      showSuccess('Task removed.');
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                  onSelectWorkflow={(wf) => setSelectedWorkflow(wf)}
                  onDeleteWorkflow={async (wfId) => {
                    try {
                      await apiDeleteJson(`/api/team/workflows/${wfId}`);
                      showSuccess('Workflow deleted.');
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                />
              )}

              {page === 'my_requests' && (
                <TeamMyRequestsView
                  requests={data.myRequests}
                  onNewRequest={() => setNewRequestOpen(true)}
                  onSelectRequest={(r) => setSelectedRequest(r)}
                />
              )}

              {page === 'shared' && (
                <TeamSharedView
                  workflows={data.sharedWorkflows}
                  onSelectWorkflow={(wf) => setSelectedWorkflow(wf)}
                />
              )}

              {page === 'knowledge' && (
                <TeamKnowledgeView
                  docs={data.documents}
                  currentUserId={data.currentUser.id}
                  canUpload={data.teamPermissions.canUploadKnowledge}
                  onUploadClick={() => setUploadDocOpen(true)}
                  onSelectDoc={(doc) => setSelectedDoc(doc)}
                  onDeleteDoc={async (docId) => {
                    try {
                      await apiDeleteJson(`/api/team/documents/${docId}`);
                      showSuccess('Document removed.');
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                />
              )}

              {page === 'profile' && (
                <TeamProfileView
                  user={data.currentUser}
                  darkMode={darkMode}
                  onToggleDarkMode={onToggleDarkMode}
                  onSaveProfile={async (patch) => {
                    try {
                      await apiPatchJson('/api/team/profile', patch);
                      showSuccess('Profile saved.');
                      await loadData(true);
                    } catch (err) {
                      showError(err);
                    }
                  }}
                  onChangePassword={async (currentPassword, newPassword) => {
                    try {
                      await apiPostJson('/api/auth/change-password', {
                        currentPassword,
                        newPassword,
                      });
                      showSuccess('Password updated.');
                    } catch (err) {
                      showError(err);
                      throw err;
                    }
                  }}
                  onSignOut={handleSignOut}
                />
              )}
            </>
          ) : null}
        </main>
      </div>

      {/* Drawers & Modals */}
      {selectedWorkflow && data && (
        <TeamWorkflowDrawer
          workflow={selectedWorkflow}
          currentUserId={data.currentUser.id}
          currentUserName={data.currentUser.name}
          stepOwnerOptions={data.stepOwnerOptions}
          onClose={() => setSelectedWorkflow(null)}
          onUpdateWorkflow={async (wfId, patch) => {
            try {
              await apiPatchJson(`/api/team/workflows/${wfId}`, patch);
              showSuccess('Workflow updated.');
              await loadData(true);
            } catch (err) {
              showError(err);
            }
          }}
          onAddComment={async (wfId, text) => {
            try {
              await apiPostJson(`/api/team/workflows/${wfId}/comments`, { text });
              showSuccess('Comment posted.');
              await loadData(true);
            } catch (err) {
              showError(err);
            }
          }}
          onSubmitForApproval={(wf) => {
            setSelectedWorkflow(null);
            setRequestPresetWorkflow(wf);
            setNewRequestOpen(true);
          }}
        />
      )}

      {selectedRequest && (
        <TeamRequestDrawer
          request={selectedRequest}
          onClose={() => setSelectedRequest(null)}
          onAddComment={async (reqId, text) => {
            try {
              await apiPostJson(`/api/team/requests/${reqId}/comment`, { text });
              showSuccess('Comment sent.');
              await loadData(true);
            } catch (err) {
              showError(err);
            }
          }}
          onResubmit={async (reqId, patch) => {
            try {
              await apiPostJson(`/api/team/requests/${reqId}/resubmit`, patch);
              showSuccess('Request updated and resubmitted.');
              await loadData(true);
            } catch (err) {
              showError(err);
            }
          }}
        />
      )}

      {selectedDoc && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-black/30" onClick={() => setSelectedDoc(null)} />
          <div className="relative z-10 w-full max-w-lg bg-white dark:bg-[#141418] h-full overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs text-[#737373]">{selectedDoc.category}</div>
                <h2 className="font-display text-lg font-bold text-[#171717] dark:text-white mt-0.5">
                  {selectedDoc.title}
                </h2>
                <div className="text-xs text-[#737373] mt-1">{selectedDoc.fileName}</div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDoc(null)}
                aria-label="Close document"
                className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="pt-4 border-t border-[#EAE8E3] dark:border-[#242429] text-sm text-[#333333] dark:text-[#D4D4D4] whitespace-pre-wrap leading-relaxed">
              {selectedDoc.content}
            </div>
          </div>
        </div>
      )}

      {newTaskOpen && data && (
        <NewTeamTaskModal
          departments={data.departments}
          defaultDepartment={data.currentUser.department}
          defaultAssignee={data.currentUser.name}
          canCreate={data.teamPermissions.canCreateTasks}
          onClose={() => setNewTaskOpen(false)}
          onCreate={async (payload) => {
            try {
              await apiPostJson('/api/team/tasks', payload);
              showSuccess('Task created.');
              setNewTaskOpen(false);
              await loadData(true);
            } catch (err) {
              showError(err);
            }
          }}
        />
      )}

      {newWorkflowOpen && data && (
        <NewTeamWorkflowModal
          departments={data.departments}
          defaultDepartment={data.currentUser.department}
          stepOwnerOptions={data.stepOwnerOptions}
          canCreate={data.teamPermissions.canCreateWorkflows}
          onClose={() => setNewWorkflowOpen(false)}
          onCreate={async (payload) => {
            try {
              await apiPostJson('/api/team/workflows', payload);
              showSuccess('Workflow created.');
              setNewWorkflowOpen(false);
              await loadData(true);
            } catch (err) {
              showError(err);
            }
          }}
        />
      )}

      {newRequestOpen && data && (
        <NewTeamRequestModal
          departments={data.departments}
          defaultDepartment={data.currentUser.department}
          myWorkflows={data.myWorkflows}
          initialWorkflow={requestPresetWorkflow}
          teamPermissions={data.teamPermissions}
          onClose={() => {
            setNewRequestOpen(false);
            setRequestPresetWorkflow(null);
          }}
          onSubmit={async (payload) => {
            try {
              await apiPostJson('/api/team/requests', payload);
              showSuccess('Request sent for admin review.');
              setNewRequestOpen(false);
              setRequestPresetWorkflow(null);
              setPage('my_requests');
              await loadData(true);
            } catch (err) {
              showError(err);
            }
          }}
        />
      )}

      {uploadDocOpen && data && (
        <UploadKnowledgeModal
          departments={data.departments}
          onClose={() => setUploadDocOpen(false)}
          onUpload={async (payload) => {
            try {
              await apiPostJson('/api/team/documents', payload);
              showSuccess('Added to Knowledge.');
              setUploadDocOpen(false);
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

/* ---------- TEAM SUB-VIEWS ---------- */

function TeamTodayView({
  data,
  todayStr,
  onToggleTask,
  onOpenRequest,
  onOpenWorkflow,
  onNewTask,
  onNewRequest,
}: {
  data: TeamDashboardResponse;
  todayStr: string;
  onToggleTask: (task: TaskItem) => void;
  onOpenRequest: (req: ApprovalRequestItem) => void;
  onOpenWorkflow: (wf: Workflow) => void;
  onNewTask: () => void;
  onNewRequest: () => void;
}) {
  const firstName = data.currentUser.name.split(' ')[0] || 'there';
  const openTasks = data.myTasks.filter((t) => t.status !== 'completed');
  const dueOrOverdue = openTasks
    .filter((t) => !t.dueDate || t.dueDate <= todayStr)
    .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
  const changesRequests = data.myRequests.filter((r) => r.status === 'changes_requested');
  const waitingCount = data.summary.waitingOnAdminCount;
  const dueTodayCount = data.summary.dueTodayCount;

  const taskPart =
    dueTodayCount === 1 ? '1 task due today' : `${dueTodayCount} tasks due today`;
  const requestPart =
    waitingCount === 1
      ? '1 request waiting on an admin'
      : `${waitingCount} requests waiting on an admin`;

  const hasNothing =
    openTasks.length === 0 && changesRequests.length === 0 && data.sharedWorkflows.length === 0;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#171717] dark:text-white">
          {getGreeting()}, {firstName}
        </h1>
        <p className="text-sm sm:text-base text-[#525252] dark:text-[#A3A3A3]">
          You have {taskPart} and {requestPart}.
          {data.summary.overdueCount > 0 && (
            <span className="text-red-700 dark:text-red-300 font-medium">
              {' '}
              {data.summary.overdueCount}{' '}
              {data.summary.overdueCount === 1 ? 'task is overdue' : 'tasks are overdue'}.
            </span>
          )}
        </p>
      </div>

      {hasNothing ? (
        <div className="py-12 border-t border-[#EAE8E3] dark:border-[#242429] space-y-3">
          <p className="text-sm text-[#525252] dark:text-[#A3A3A3]">
            Nothing needs your attention right now.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onNewTask}
              className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              Add a task
            </button>
            <button
              type="button"
              onClick={onNewRequest}
              className="px-4 py-2 rounded-xl bg-[#EFECE6] dark:bg-[#1D1D22] text-xs font-medium cursor-pointer"
            >
              Submit a request
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {changesRequests.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-orange-700 dark:text-orange-300">
                Needs your update
              </h2>
              <div className="divide-y divide-[#EAE8E3] dark:divide-[#242429] bg-white dark:bg-[#141418] rounded-2xl px-4">
                {changesRequests.map((req) => (
                  <button
                    key={req.id}
                    type="button"
                    onClick={() => onOpenRequest(req)}
                    className="w-full py-3.5 text-left flex items-center justify-between gap-4 hover:opacity-85 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#171717] dark:text-white truncate">
                        {req.title}
                      </div>
                      {req.reviewerComment && (
                        <div className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-0.5 truncate">
                          Admin note: {req.reviewerComment}
                        </div>
                      )}
                    </div>
                    <RequestStatusPill status={req.status} />
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#171717] dark:text-white">
                What to do next
              </h2>
              <button
                type="button"
                onClick={onNewTask}
                className="text-xs font-medium text-[#2563EB] hover:underline cursor-pointer"
              >
                + Add task
              </button>
            </div>
            <div className="divide-y divide-[#EAE8E3] dark:divide-[#242429] bg-white dark:bg-[#141418] rounded-2xl px-4">
              {(dueOrOverdue.length > 0 ? dueOrOverdue : openTasks).slice(0, 8).map((task) => {
                const overdue = Boolean(task.dueDate && task.dueDate < todayStr);
                return (
                  <div
                    key={task.id}
                    className="py-3.5 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        disabled={task.requiresApproval}
                        onClick={() => onToggleTask(task)}
                        aria-label={`Mark "${task.title}" complete`}
                        className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                          task.requiresApproval
                            ? 'border-[#D4D4D4] text-[#A3A3A3] cursor-not-allowed'
                            : 'border-[#C7C4BC] dark:border-[#3A3A44] hover:border-[#2563EB] cursor-pointer'
                        }`}
                      >
                        {task.requiresApproval && <Lock className="w-2.5 h-2.5" />}
                      </button>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#171717] dark:text-white truncate">
                          {task.title}
                        </div>
                        <div className="text-xs text-[#737373] mt-0.5">
                          {task.department}
                          {task.requiresApproval && ' · Locked until admin approves'}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-xs whitespace-nowrap shrink-0 ${
                        overdue
                          ? 'text-red-700 dark:text-red-300 font-medium'
                          : 'text-[#737373]'
                      }`}
                    >
                      {overdue ? `Overdue (${task.dueDate})` : formatShortDate(task.dueDate)}
                    </span>
                  </div>
                );
              })}
              {openTasks.length === 0 && (
                <div className="py-6 text-sm text-[#737373]">
                  All your tasks are done.
                </div>
              )}
            </div>
          </section>

          {data.sharedWorkflows.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-[#171717] dark:text-white">
                Shared with you
              </h2>
              <div className="divide-y divide-[#EAE8E3] dark:divide-[#242429] bg-white dark:bg-[#141418] rounded-2xl px-4">
                {data.sharedWorkflows.slice(0, 4).map((wf) => (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => onOpenWorkflow(wf)}
                    className="w-full py-3.5 text-left flex items-center justify-between gap-4 hover:opacity-85 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#171717] dark:text-white truncate">
                        {wf.title}
                      </div>
                      <div className="text-xs text-[#737373] mt-0.5">
                        From {wf.ownerName || 'Teammate'} ·{' '}
                        {wf.sharePermission === 'edit' ? 'Can edit' : 'View only'}
                      </div>
                    </div>
                    <span className="text-xs text-[#2563EB] shrink-0">Open</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function TeamMyWorkView({
  data,
  onNewTask,
  onNewWorkflow,
  onToggleTask,
  onDeleteTask,
  onSelectWorkflow,
  onDeleteWorkflow,
}: {
  data: TeamDashboardResponse;
  onNewTask: () => void;
  onNewWorkflow: () => void;
  onToggleTask: (task: TaskItem) => void;
  onDeleteTask: (id: string) => void;
  onSelectWorkflow: (wf: Workflow) => void;
  onDeleteWorkflow: (id: string) => void;
}) {
  const [taskFilter, setTaskFilter] = useState<'open' | 'completed' | 'all'>('open');

  const visibleTasks = data.myTasks.filter((t) => {
    if (taskFilter === 'open') return t.status !== 'completed';
    if (taskFilter === 'completed') return t.status === 'completed';
    return true;
  });

  const isWorkflowLocked = (wf: Workflow) =>
    wf.status === 'awaiting_approval' ||
    data.myRequests.some(
      (r) =>
        r.workflowId === wf.id &&
        (r.status === 'submitted' || r.status === 'in_review')
    );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#171717] dark:text-white">
            My Work
          </h1>
          <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-0.5">
            Your tasks and workflows. Items waiting on approval stay locked until an admin decides.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onNewTask}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EFECE6] dark:bg-[#1D1D22] hover:bg-[#E4E0D8] text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New task</span>
          </button>
          {data.teamPermissions.canCreateWorkflows && (
            <button
              type="button"
              onClick={onNewWorkflow}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New workflow</span>
            </button>
          )}
        </div>
      </div>

      {/* Tasks Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#171717] dark:text-white">Tasks</h2>
          <div className="flex items-center gap-1 text-xs">
            {(['open', 'completed', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setTaskFilter(tab)}
                className={`px-2.5 py-1 rounded-lg capitalize cursor-pointer ${
                  taskFilter === tab
                    ? 'bg-[#EFECE6] dark:bg-[#222228] font-semibold text-[#171717] dark:text-white'
                    : 'text-[#737373] hover:text-[#171717] dark:hover:text-white'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-[#141418] rounded-2xl divide-y divide-[#EAE8E3] dark:divide-[#242429] px-4">
          {visibleTasks.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-[#737373]">No tasks in this view.</p>
              <button
                type="button"
                onClick={onNewTask}
                className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                Create a task
              </button>
            </div>
          ) : (
            visibleTasks.map((task) => {
              const done = task.status === 'completed';
              const isOwn = task.ownerId === data.currentUser.id;
              return (
                <div
                  key={task.id}
                  className="py-3.5 flex items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      disabled={task.requiresApproval}
                      onClick={() => onToggleTask(task)}
                      aria-label={done ? 'Reopen task' : 'Complete task'}
                      className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                        done
                          ? 'bg-emerald-600 border-emerald-600 text-white cursor-pointer'
                          : task.requiresApproval
                          ? 'border-[#D4D4D4] text-[#A3A3A3] cursor-not-allowed'
                          : 'border-[#C7C4BC] dark:border-[#3A3A44] hover:border-[#2563EB] cursor-pointer'
                      }`}
                    >
                      {done ? (
                        <Check className="w-3 h-3" />
                      ) : task.requiresApproval ? (
                        <Lock className="w-2.5 h-2.5" />
                      ) : null}
                    </button>
                    <div className="min-w-0">
                      <div
                        className={`text-sm font-medium truncate ${
                          done ? 'line-through text-[#8E8E93]' : 'text-[#171717] dark:text-white'
                        }`}
                      >
                        {task.title}
                      </div>
                      <div className="text-xs text-[#737373] mt-0.5">
                        {task.department} · {formatShortDate(task.dueDate)}
                        {task.status === 'blocked' && ' · Blocked'}
                      </div>
                    </div>
                  </div>
                  {isOwn && (
                    <button
                      type="button"
                      onClick={() => onDeleteTask(task.id)}
                      aria-label="Delete task"
                      className="p-1.5 rounded-lg text-[#8E8E93] hover:text-red-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Workflows Section */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#171717] dark:text-white">Workflows</h2>
        <div className="bg-white dark:bg-[#141418] rounded-2xl divide-y divide-[#EAE8E3] dark:divide-[#242429] px-4">
          {data.myWorkflows.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-[#737373]">You haven&apos;t created any workflows yet.</p>
              {data.teamPermissions.canCreateWorkflows && (
                <button
                  type="button"
                  onClick={onNewWorkflow}
                  className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
                >
                  Create your first workflow
                </button>
              )}
            </div>
          ) : (
            data.myWorkflows.map((wf) => {
              const locked = isWorkflowLocked(wf);
              const doneSteps = (wf.stepItems || []).filter((s) => s.status === 'completed').length;
              const totalSteps = (wf.stepItems || []).length || wf.steps.length;
              return (
                <div
                  key={wf.id}
                  className="py-4 flex items-center justify-between gap-4"
                >
                  <button
                    type="button"
                    onClick={() => onSelectWorkflow(wf)}
                    className="flex-1 text-left min-w-0 cursor-pointer group"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#171717] dark:text-white group-hover:text-[#2563EB] truncate">
                        {wf.title}
                      </span>
                      {locked && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-[11px] font-medium">
                          <Lock className="w-3 h-3" />
                          <span>Locked</span>
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#737373] mt-1">
                      {wf.category} · {doneSteps}/{totalSteps} steps done · Status: {wf.status.replace('_', ' ')}
                    </div>
                  </button>
                  {!locked && (
                    <button
                      type="button"
                      onClick={() => onDeleteWorkflow(wf.id)}
                      aria-label="Delete workflow"
                      className="p-1.5 rounded-lg text-[#8E8E93] hover:text-red-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

function TeamMyRequestsView({
  requests,
  onNewRequest,
  onSelectRequest,
}: {
  requests: ApprovalRequestItem[];
  onNewRequest: () => void;
  onSelectRequest: (r: ApprovalRequestItem) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#171717] dark:text-white">
            My Requests
          </h1>
          <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-0.5">
            Track requests you&apos;ve sent for admin approval.
          </p>
        </div>
        <button
          type="button"
          onClick={onNewRequest}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New request</span>
        </button>
      </div>

      <div className="bg-white dark:bg-[#141418] rounded-2xl divide-y divide-[#EAE8E3] dark:divide-[#242429] px-4">
        {requests.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm text-[#737373]">You haven&apos;t submitted any requests yet.</p>
            <button
              type="button"
              onClick={onNewRequest}
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              Submit a request
            </button>
          </div>
        ) : (
          requests.map((req) => (
            <button
              key={req.id}
              type="button"
              onClick={() => onSelectRequest(req)}
              className="w-full py-4 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:opacity-85 cursor-pointer"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[#171717] dark:text-white">
                    {req.title}
                  </span>
                  <RequestTypeLabel type={req.type} customTypeTitle={req.customTypeTitle} />
                </div>
                <div className="text-xs text-[#737373] flex flex-wrap items-center gap-2">
                  <span>{formatRelativeTime(req.createdAtMs)}</span>
                  {req.dueDate && <span>· Due {req.dueDate}</span>}
                  {req.attachmentName && (
                    <span className="inline-flex items-center gap-1">
                      · <Paperclip className="w-3 h-3" /> {req.attachmentName}
                    </span>
                  )}
                </div>
                {req.reviewerComment && (
                  <div className="text-xs text-[#404040] dark:text-[#D4D4D4] pt-1">
                    Admin ({req.reviewedByName || 'Admin'}): &ldquo;{req.reviewerComment}&rdquo;
                  </div>
                )}
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <RequestStatusPill status={req.status} />
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function TeamSharedView({
  workflows,
  onSelectWorkflow,
}: {
  workflows: Workflow[];
  onSelectWorkflow: (wf: Workflow) => void;
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#171717] dark:text-white">
          Shared with me
        </h1>
        <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-0.5">
          Workflows shared with you or your department.
        </p>
      </div>

      <div className="bg-white dark:bg-[#141418] rounded-2xl divide-y divide-[#EAE8E3] dark:divide-[#242429] px-4">
        {workflows.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#737373]">
            Nothing has been shared with you yet.
          </div>
        ) : (
          workflows.map((wf) => (
            <button
              key={wf.id}
              type="button"
              onClick={() => onSelectWorkflow(wf)}
              className="w-full py-4 text-left flex items-center justify-between gap-4 hover:opacity-85 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#171717] dark:text-white truncate">
                  {wf.title}
                </div>
                <div className="text-xs text-[#737373] mt-0.5">
                  Owner: {wf.ownerName || 'Teammate'} · {wf.category} ·{' '}
                  {wf.sharePermission === 'edit' ? 'Can edit steps & comment' : 'Can view & comment'}
                </div>
              </div>
              <span className="text-xs font-medium text-[#2563EB] shrink-0">Open</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function TeamKnowledgeView({
  docs,
  currentUserId,
  canUpload,
  onUploadClick,
  onSelectDoc,
  onDeleteDoc,
}: {
  docs: KnowledgeDoc[];
  currentUserId: string;
  canUpload: boolean;
  onUploadClick: () => void;
  onSelectDoc: (doc: KnowledgeDoc) => void;
  onDeleteDoc: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        d.content.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q)
    );
  }, [docs, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#171717] dark:text-white">
            Knowledge
          </h1>
          <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-0.5">
            Company policies, playbooks, and guides.
          </p>
        </div>
        {canUpload && (
          <button
            type="button"
            onClick={onUploadClick}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload document</span>
          </button>
        )}
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search guides and policies..."
          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white dark:bg-[#141418] border border-[#EAE8E3] dark:border-[#242429] text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
        />
      </div>

      <div className="bg-white dark:bg-[#141418] rounded-2xl divide-y divide-[#EAE8E3] dark:divide-[#242429] px-4">
        {filtered.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <p className="text-sm text-[#737373]">No matching documents found.</p>
            {canUpload && (
              <button
                type="button"
                onClick={onUploadClick}
                className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                Upload a guide
              </button>
            )}
          </div>
        ) : (
          filtered.map((doc) => (
            <div key={doc.id} className="py-4 flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => onSelectDoc(doc)}
                className="flex-1 text-left min-w-0 cursor-pointer group"
              >
                <div className="text-sm font-semibold text-[#171717] dark:text-white group-hover:text-[#2563EB] truncate">
                  {doc.title}
                </div>
                <div className="text-xs text-[#737373] mt-0.5 truncate">
                  {doc.category} · {doc.fileName} · {doc.summary}
                </div>
              </button>
              {doc.ownerId === currentUserId && (
                <button
                  type="button"
                  onClick={() => onDeleteDoc(doc.id)}
                  aria-label="Delete document"
                  className="p-1.5 rounded-lg text-[#8E8E93] hover:text-red-600 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function TeamProfileView({
  user,
  darkMode,
  onToggleDarkMode,
  onSaveProfile,
  onChangePassword,
  onSignOut,
}: {
  user: TeamDashboardResponse['currentUser'];
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSaveProfile: (patch: { displayName: string; jobTitle: string; notifyApprovals: boolean }) => Promise<void>;
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  onSignOut: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [jobTitle, setJobTitle] = useState(user.jobTitle || '');
  const [notifyApprovals, setNotifyApprovals] = useState(user.notifyApprovals);
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [passwordError, setPasswordError] = useState('');

  useEffect(() => {
    setName(user.name);
    setJobTitle(user.jobTitle || '');
    setNotifyApprovals(user.notifyApprovals);
  }, [user]);

  return (
    <div className="max-w-xl space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#171717] dark:text-white">Profile</h1>
        <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-0.5">
          {user.email} · {user.department} · Team member
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSaveProfile({ displayName: name, jobTitle, notifyApprovals });
        }}
        className="space-y-4 bg-white dark:bg-[#141418] rounded-2xl p-5"
      >
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[#525252] dark:text-[#A3A3A3]">
            Name
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[#525252] dark:text-[#A3A3A3]">
            Job title
          </label>
          <input
            type="text"
            value={jobTitle}
            onChange={(e) => setJobTitle(e.target.value)}
            placeholder="e.g., Operations Specialist"
            className="w-full px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
          />
        </div>
        <label className="flex items-center justify-between py-2 cursor-pointer">
          <span className="text-sm">Notify me when requests are decided or commented on</span>
          <input
            type="checkbox"
            checked={notifyApprovals}
            onChange={(e) => setNotifyApprovals(e.target.checked)}
            className="w-4 h-4 accent-[#2563EB]"
          />
        </label>
        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="text-xs font-medium text-[#525252] dark:text-[#A3A3A3] hover:underline cursor-pointer"
          >
            Theme: {darkMode ? 'Dark' : 'Light'} (switch)
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
          >
            Save profile
          </button>
        </div>
      </form>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setPasswordError('');
          try {
            await onChangePassword(curPass, newPass);
            setCurPass('');
            setNewPass('');
          } catch (err) {
            setPasswordError(err instanceof Error ? err.message : 'Unable to update password.');
          }
        }}
        className="space-y-4 bg-white dark:bg-[#141418] rounded-2xl p-5"
      >
        <h2 className="text-sm font-semibold">Change password</h2>
        {passwordError && (
          <p className="text-xs text-red-700 dark:text-red-300" role="alert">
            {passwordError}
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            type="password"
            placeholder="Current password"
            value={curPass}
            onChange={(e) => setCurPass(e.target.value)}
            required
            className="px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
          />
          <input
            type="password"
            placeholder="New password (6+ chars)"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            required
            minLength={6}
            className="px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
          />
        </div>
        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-[#EFECE6] dark:bg-[#222228] text-xs font-semibold cursor-pointer"
        >
          Update password
        </button>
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

/* ---------- TEAM DRAWERS & MODALS ---------- */

function TeamWorkflowDrawer({
  workflow,
  currentUserId,
  currentUserName,
  stepOwnerOptions,
  onClose,
  onUpdateWorkflow,
  onAddComment,
  onSubmitForApproval,
}: {
  workflow: Workflow;
  currentUserId: string;
  currentUserName: string;
  stepOwnerOptions: { id: string; name: string; department: string }[];
  onClose: () => void;
  onUpdateWorkflow: (id: string, patch: Partial<Workflow>) => Promise<void>;
  onAddComment: (id: string, text: string) => Promise<void>;
  onSubmitForApproval: (wf: Workflow) => void;
}) {
  const [commentText, setCommentText] = useState('');
  const [newStepTitle, setNewStepTitle] = useState('');
  const [newStepOwner, setNewStepOwner] = useState(stepOwnerOptions[0]?.name || '');

  useEffect(() => {
    setCommentText('');
    setNewStepTitle('');
    setNewStepOwner(stepOwnerOptions[0]?.name || '');
  }, [workflow.id, stepOwnerOptions]);

  const isLocked = workflow.status === 'awaiting_approval';
  const isOwner = workflow.ownerId === currentUserId;
  const canEdit =
    !isLocked && (isOwner || workflow.sharePermission === 'edit');
  const steps = workflow.stepItems || [];
  const currentShares = workflow.sharedWith || [];
  const teammateOptions = stepOwnerOptions.filter((o) => o.id !== currentUserId);

  const toggleShareMember = (member: { id: string; name: string; department: string }) => {
    if (!isOwner || isLocked) return;
    const alreadyShared = currentShares.some(
      (s) => s.targetType === 'user' && s.targetId === member.id
    );
    const nextShares = alreadyShared
      ? currentShares.filter((s) => !(s.targetType === 'user' && s.targetId === member.id))
      : [
          ...currentShares,
          {
            id: `shr-${Date.now()}-${member.id}`,
            targetType: 'user' as const,
            targetId: member.id,
            targetLabel: member.name,
            permission: 'edit' as const,
            sharedByName: currentUserName,
            sharedAtMs: Date.now(),
          },
        ];
    void onUpdateWorkflow(workflow.id, { sharedWith: nextShares });
  };

  const toggleStep = (step: WorkflowStepItem) => {
    if (!canEdit) return;
    const nextSteps = steps.map((s) =>
      s.id === step.id
        ? { ...s, status: s.status === 'completed' ? ('todo' as const) : ('completed' as const) }
        : s
    );
    void onUpdateWorkflow(workflow.id, { stepItems: nextSteps });
  };

  const addStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !newStepTitle.trim()) return;
    const nextSteps: WorkflowStepItem[] = [
      ...steps,
      {
        id: `stp-${Date.now()}`,
        title: newStepTitle.trim(),
        ownerName: newStepOwner || 'Team Member',
        status: 'todo',
      },
    ];
    void onUpdateWorkflow(workflow.id, { stepItems: nextSteps });
    setNewStepTitle('');
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/30" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg bg-white dark:bg-[#141418] h-full overflow-y-auto p-6 space-y-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs text-[#737373]">{workflow.category}</div>
            <h2 className="font-display text-lg font-bold text-[#171717] dark:text-white mt-0.5">
              {workflow.title}
            </h2>
            <p className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-1">
              {workflow.description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close workflow"
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isLocked && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            <span>Waiting on admin approval. Steps stay locked until an admin decides.</span>
          </div>
        )}

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#737373]">
              Steps
            </h3>
            {workflow.ownerId === currentUserId && !isLocked && (
              <button
                type="button"
                onClick={() => onSubmitForApproval(workflow)}
                className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                Request approval
              </button>
            )}
          </div>
          <div className="divide-y divide-[#EAE8E3] dark:divide-[#242429]">
            {steps.map((step) => (
              <div key={step.id} className="py-2.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleStep(step)}
                  className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer disabled:cursor-not-allowed"
                >
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                      step.status === 'completed'
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'border-[#C7C4BC] dark:border-[#3A3A44]'
                    }`}
                  >
                    {step.status === 'completed' && <Check className="w-2.5 h-2.5" />}
                  </span>
                  <span
                    className={`text-sm truncate ${
                      step.status === 'completed' ? 'line-through text-[#8E8E93]' : ''
                    }`}
                  >
                    {step.title}
                  </span>
                </button>
                <span className="text-xs text-[#737373] shrink-0">{step.ownerName}</span>
              </div>
            ))}
          </div>

          {canEdit && (
            <form onSubmit={addStep} className="flex gap-2 pt-2">
              <input
                type="text"
                value={newStepTitle}
                onChange={(e) => setNewStepTitle(e.target.value)}
                placeholder="Add a step..."
                className="flex-1 px-3 py-1.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-xs"
              />
              <select
                value={newStepOwner}
                onChange={(e) => setNewStepOwner(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-xs"
              >
                {stepOwnerOptions.map((o) => (
                  <option key={o.id} value={o.name}>
                    {o.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
              >
                Add
              </button>
            </form>
          )}
        </div>

        {isOwner && teammateOptions.length > 0 && (
          <div className="space-y-2.5 pt-4 border-t border-[#EAE8E3] dark:border-[#242429]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#737373]">
                Share with teammates
              </h3>
              <span className="text-[11px] text-[#8E8E93]">
                {currentShares.length} shared
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {teammateOptions.map((member) => {
                const isShared = currentShares.some(
                  (s) => s.targetType === 'user' && s.targetId === member.id
                );
                return (
                  <button
                    key={member.id}
                    type="button"
                    disabled={isLocked}
                    onClick={() => toggleShareMember(member)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition cursor-pointer disabled:opacity-50 ${
                      isShared
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-[#F5F4F0] dark:bg-[#1C1C20] text-[#525252] dark:text-[#D4D4D4] hover:bg-[#EAE8E3] dark:hover:bg-[#27272E]'
                    }`}
                  >
                    <Share2 className="w-3 h-3" />
                    <span>{member.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-3 pt-4 border-t border-[#EAE8E3] dark:border-[#242429]">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#737373]">
            Comments
          </h3>
          <div className="space-y-2.5">
            {(workflow.comments || []).length === 0 ? (
              <p className="text-xs text-[#737373]">No comments yet.</p>
            ) : (
              (workflow.comments || []).map((c) => (
                <div key={c.id} className="text-xs space-y-0.5">
                  <div className="font-semibold text-[#171717] dark:text-white">
                    {c.authorName}{' '}
                    <span className="font-normal text-[#8E8E93]">
                      · {formatRelativeTime(c.createdAtMs)}
                    </span>
                  </div>
                  <p className="text-[#525252] dark:text-[#D4D4D4]">{c.text}</p>
                </div>
              ))
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!commentText.trim()) return;
              void onAddComment(workflow.id, commentText).then(() => setCommentText(''));
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Write a comment..."
              className="flex-1 px-3 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-xs"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function TeamRequestDrawer({
  request,
  onClose,
  onAddComment,
  onResubmit,
}: {
  request: ApprovalRequestItem;
  onClose: () => void;
  onAddComment: (id: string, text: string) => Promise<void>;
  onResubmit: (id: string, patch: { details: string; dueDate?: string }) => Promise<void>;
}) {
  const [commentText, setCommentText] = useState('');
  const [editDetails, setEditDetails] = useState(request.details);
  const [editDueDate, setEditDueDate] = useState(request.dueDate || '');

  useEffect(() => {
    setCommentText('');
    setEditDetails(request.details);
    setEditDueDate(request.dueDate || '');
  }, [request]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/30" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg bg-white dark:bg-[#141418] h-full overflow-y-auto p-6 space-y-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <RequestStatusPill status={request.status} />
            <h2 className="font-display text-lg font-bold text-[#171717] dark:text-white">
              {request.title}
            </h2>
            <div className="flex items-center gap-3 text-xs text-[#737373]">
              <RequestTypeLabel type={request.type} customTypeTitle={request.customTypeTitle} />
              <span>· {request.department}</span>
              {request.dueDate && <span>· Due {request.dueDate}</span>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close request"
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-sm text-[#333333] dark:text-[#D4D4D4] whitespace-pre-wrap">
          {request.details}
        </div>

        {request.attachmentName && (
          <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] text-xs">
            <span className="inline-flex items-center gap-2 truncate">
              <Paperclip className="w-3.5 h-3.5 text-[#737373]" />
              <span className="truncate">{request.attachmentName}</span>
            </span>
            {request.attachmentData && (
              <a
                href={request.attachmentData}
                download={request.attachmentName}
                className="text-[#2563EB] font-medium hover:underline shrink-0"
              >
                Download
              </a>
            )}
          </div>
        )}

        {request.reviewerComment && (
          <div className="p-3.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] space-y-1 text-xs">
            <div className="font-semibold text-[#171717] dark:text-white">
              Admin decision note ({request.reviewedByName || 'Admin'})
            </div>
            <p className="text-[#525252] dark:text-[#D4D4D4]">{request.reviewerComment}</p>
          </div>
        )}

        {request.status === 'changes_requested' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void onResubmit(request.id, { details: editDetails, dueDate: editDueDate });
            }}
            className="space-y-3 pt-4 border-t border-[#EAE8E3] dark:border-[#242429]"
          >
            <h3 className="text-xs font-semibold uppercase tracking-wider text-orange-700 dark:text-orange-300">
              Update &amp; resubmit
            </h3>
            <textarea
              rows={3}
              value={editDetails}
              onChange={(e) => setEditDetails(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-xs"
            />
            <div className="flex items-center justify-between gap-3">
              <input
                type="date"
                value={editDueDate}
                onChange={(e) => setEditDueDate(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
              >
                Resubmit request
              </button>
            </div>
          </form>
        )}

        <div className="space-y-3 pt-4 border-t border-[#EAE8E3] dark:border-[#242429]">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#737373]">
            History
          </h3>
          <div className="space-y-2 text-xs">
            {(request.history || []).map((h) => (
              <div key={h.id} className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-medium text-[#171717] dark:text-white">{h.actorName}</span>{' '}
                  <span className="text-[#525252] dark:text-[#A3A3A3]">{h.action}</span>
                  {h.note && <div className="text-[#737373] mt-0.5">&ldquo;{h.note}&rdquo;</div>}
                </div>
                <span className="text-[11px] text-[#8E8E93] shrink-0">
                  {formatRelativeTime(h.createdAtMs)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-3 pt-4 border-t border-[#EAE8E3] dark:border-[#242429]">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#737373]">
            Comments
          </h3>
          <div className="space-y-2.5 text-xs">
            {(request.comments || []).length === 0 ? (
              <p className="text-[#737373]">No comments yet.</p>
            ) : (
              request.comments.map((c) => (
                <div key={c.id} className="space-y-0.5">
                  <div className="font-semibold">
                    {c.authorName}{' '}
                    <span className="font-normal text-[#8E8E93]">
                      ({c.authorRole}) · {formatRelativeTime(c.createdAtMs)}
                    </span>
                  </div>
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
              placeholder="Reply to admin..."
              className="flex-1 px-3 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-xs"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function NewTeamTaskModal({
  departments,
  defaultDepartment,
  defaultAssignee,
  canCreate,
  onClose,
  onCreate,
}: {
  departments: string[];
  defaultDepartment: string;
  defaultAssignee: string;
  canCreate: boolean;
  onClose: () => void;
  onCreate: (payload: {
    title: string;
    description: string;
    department: string;
    assignee: string;
    priority: PriorityLevel;
    dueDate: string;
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [department, setDepartment] = useState(defaultDepartment || departments[0] || 'Operations');
  const [priority, setPriority] = useState<PriorityLevel>('medium');
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/35" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md bg-white dark:bg-[#141418] rounded-2xl p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold">New task</h2>
          <button type="button" onClick={onClose} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {!canCreate ? (
          <p className="text-xs text-red-700 dark:text-red-300">
            Your admin has turned off task creation for Team members.
          </p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void onCreate({
                title,
                description,
                department,
                assignee: defaultAssignee,
                priority,
                dueDate,
              });
            }}
            className="space-y-3 text-xs"
          >
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What needs to be done?"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
            />
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Notes (optional)"
              className="w-full px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="px-2.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
              >
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                className="px-2.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
              >
                <option value="low">Low</option>
                <option value="medium">Normal</option>
                <option value="high">High</option>
                <option value="critical">Urgent</option>
              </select>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="px-2.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-[#737373] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-semibold cursor-pointer"
              >
                Create task
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function NewTeamWorkflowModal({
  departments,
  defaultDepartment,
  stepOwnerOptions,
  canCreate,
  onClose,
  onCreate,
}: {
  departments: string[];
  defaultDepartment: string;
  stepOwnerOptions: { id: string; name: string; department: string }[];
  canCreate: boolean;
  onClose: () => void;
  onCreate: (payload: {
    title: string;
    description: string;
    category: string;
    priority: PriorityLevel;
    dueDate: string;
    stepItems: WorkflowStepItem[];
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState(defaultDepartment || departments[0] || 'Operations');
  const [dueDate, setDueDate] = useState('');
  const [steps, setSteps] = useState<{ title: string; ownerName: string }[]>([
    { title: '', ownerName: stepOwnerOptions[0]?.name || '' },
  ]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/35" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-[#141418] rounded-2xl p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold">New workflow</h2>
          <button type="button" onClick={onClose} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {!canCreate ? (
          <p className="text-xs text-red-700 dark:text-red-300">
            Your admin has turned off workflow creation for Team members.
          </p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const validSteps: WorkflowStepItem[] = steps
                .filter((s) => s.title.trim())
                .map((s, i) => ({
                  id: `stp-${Date.now()}-${i}`,
                  title: s.title.trim(),
                  ownerName: s.ownerName || 'Team Member',
                  status: 'todo',
                }));
              void onCreate({
                title,
                description,
                category,
                priority: 'medium',
                dueDate,
                stepItems: validSteps,
              });
            }}
            className="space-y-3 text-xs"
          >
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Workflow title"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
            />
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What does this workflow accomplish?"
              className="w-full px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
              >
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
              />
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#525252] dark:text-[#A3A3A3]">
                  Steps &amp; owners
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSteps((prev) => [
                      ...prev,
                      { title: '', ownerName: stepOwnerOptions[0]?.name || '' },
                    ])
                  }
                  className="text-[#2563EB] font-medium cursor-pointer"
                >
                  + Add step
                </button>
              </div>
              {steps.map((s, idx) => (
                <div key={idx} className="flex gap-2">
                  <input
                    type="text"
                    value={s.title}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSteps((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, title: val } : item))
                      );
                    }}
                    placeholder={`Step ${idx + 1}`}
                    className="flex-1 px-3 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
                  />
                  <select
                    value={s.ownerName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSteps((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, ownerName: val } : item))
                      );
                    }}
                    className="px-2.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
                  >
                    {stepOwnerOptions.map((o) => (
                      <option key={o.id} value={o.name}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-[#737373] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-semibold cursor-pointer"
              >
                Create workflow
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function NewTeamRequestModal({
  departments,
  defaultDepartment,
  myWorkflows,
  initialWorkflow,
  teamPermissions,
  onClose,
  onSubmit,
}: {
  departments: string[];
  defaultDepartment: string;
  myWorkflows: Workflow[];
  initialWorkflow?: Workflow | null;
  teamPermissions: TeamPermissionsConfig;
  onClose: () => void;
  onSubmit: (payload: {
    type: RequestType;
    customTypeTitle?: string;
    title: string;
    details: string;
    department: string;
    urgency: PriorityLevel;
    dueDate?: string;
    attachmentName?: string;
    attachmentData?: string;
    workflowId?: string;
  }) => Promise<void>;
}) {
  const [type, setType] = useState<RequestType>(initialWorkflow ? 'workflow' : 'expense');
  const [customTypeTitle, setCustomTypeTitle] = useState('');
  const [title, setTitle] = useState(initialWorkflow?.title || '');
  const [details, setDetails] = useState('');
  const [department, setDepartment] = useState(
    initialWorkflow?.recommendedTeam || defaultDepartment || departments[0] || 'Operations'
  );
  const [urgency, setUrgency] = useState<PriorityLevel>(initialWorkflow?.priority || 'medium');
  const [dueDate, setDueDate] = useState(initialWorkflow?.dueDate || '');
  const [workflowId, setWorkflowId] = useState(initialWorkflow?.id || '');
  const [attachmentName, setAttachmentName] = useState('');
  const [attachmentData, setAttachmentData] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isAllowed = teamPermissions[REQUEST_PERM_KEY_MAP[type]];

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachmentName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAttachmentData(reader.result.slice(0, 450000));
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/35" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-[#141418] rounded-2xl p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold">Submit request for approval</h2>
            <p className="text-xs text-[#737373] mt-0.5">
              Requests stay pending until a human admin reviews and decides.
            </p>
          </div>
          <button type="button" onClick={onClose} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!isAllowed || submitting) return;
            setSubmitting(true);
            void onSubmit({
              type,
              customTypeTitle: type === 'other' ? customTypeTitle : undefined,
              title,
              details,
              department,
              urgency,
              dueDate: dueDate || undefined,
              attachmentName: attachmentName || undefined,
              attachmentData: attachmentData || undefined,
              workflowId: type === 'workflow' && workflowId ? workflowId : undefined,
            }).finally(() => setSubmitting(false));
          }}
          className="space-y-3 text-xs"
        >
          <div>
            <label className="block font-medium text-[#525252] dark:text-[#A3A3A3] mb-1">
              Request type
            </label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as RequestType)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
            >
              {REQUEST_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {!isAllowed && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
              Your admin has disabled submitting this request type.
            </div>
          )}

          {type === 'other' && (
            <input
              type="text"
              required
              value={customTypeTitle}
              onChange={(e) => setCustomTypeTitle(e.target.value)}
              placeholder="What kind of request is this? (e.g. Vendor exception)"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
            />
          )}

          {type === 'workflow' && myWorkflows.length > 0 && (
            <select
              value={workflowId}
              onChange={(e) => {
                const id = e.target.value;
                setWorkflowId(id);
                const wf = myWorkflows.find((w) => w.id === id);
                if (wf && !title) setTitle(wf.title);
              }}
              className="w-full px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
            >
              <option value="">Link a workflow (optional)</option>
              {myWorkflows.map((wf) => (
                <option key={wf.id} value={wf.id}>
                  {wf.title}
                </option>
              ))}
            </select>
          )}

          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Short title (e.g., Q4 Client Travel Reimbursement)"
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
          />

          <textarea
            rows={3}
            required
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Include context, amount, or why this is needed..."
            className="w-full px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
          />

          <div className="grid grid-cols-3 gap-2">
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="px-2.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
            >
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as PriorityLevel)}
              className="px-2.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
            >
              <option value="low">Low</option>
              <option value="medium">Normal</option>
              <option value="high">High</option>
              <option value="critical">Urgent</option>
            </select>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="px-2.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
            />
          </div>

          <label className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-dashed border-[#D6D3CB] dark:border-[#2C2C32] cursor-pointer">
            <span className="inline-flex items-center gap-2 text-[#525252] dark:text-[#A3A3A3]">
              <Paperclip className="w-3.5 h-3.5" />
              <span>{attachmentName || 'Attach receipt, quote, or file (optional)'}</span>
            </span>
            <input type="file" onChange={handleFileChange} className="hidden" />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-[#737373] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isAllowed || submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Submitting...' : 'Submit request'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function UploadKnowledgeModal({
  departments,
  onClose,
  onUpload,
}: {
  departments: string[];
  onClose: () => void;
  onUpload: (payload: {
    title: string;
    fileName: string;
    fileType: 'txt' | 'md' | 'pdf' | 'docx';
    category: string;
    content: string;
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(departments[0] || 'Operations');
  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState('');

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    if (!title) setTitle(file.name.replace(/\.[^.]+$/, ''));
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setContent(reader.result.slice(0, 50000));
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/35" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md bg-white dark:bg-[#141418] rounded-2xl p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold">Upload to Knowledge</h2>
          <button type="button" onClick={onClose} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const ext = fileName.split('.').pop()?.toLowerCase();
            const fileType: 'txt' | 'md' | 'pdf' | 'docx' =
              ext === 'md' || ext === 'pdf' || ext === 'docx' ? ext : 'txt';
            void onUpload({
              title,
              fileName: fileName || `${title.replace(/\s+/g, '_')}.txt`,
              fileType,
              category,
              content,
            });
          }}
          className="space-y-3 text-xs"
        >
          <label className="flex items-center justify-center gap-2 py-3 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-dashed border-[#D6D3CB] dark:border-[#2C2C32] cursor-pointer">
            <Upload className="w-4 h-4 text-[#737373]" />
            <span>{fileName || 'Choose a .txt or .md file, or write below'}</span>
            <input type="file" accept=".txt,.md,.csv" onChange={handleFile} className="hidden" />
          </label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Document title"
            className="w-full px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
          >
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <textarea
            rows={5}
            required
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Paste or write policy or playbook text..."
            className="w-full px-3.5 py-2 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32]"
          />
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-[#737373] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-semibold cursor-pointer"
            >
              Save document
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
