import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  KeyRound,
  MessageSquare,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Sparkles,
  Sun,
  Umbrella,
  X,
  XCircle,
} from 'lucide-react';
import { getStoredSessionToken } from '../../lib/api';
import { NotificationItem, PriorityLevel, RequestStatus, RequestType } from '../../types';

export const REQUEST_TYPE_OPTIONS: { value: RequestType; label: string }[] = [
  { value: 'workflow', label: 'Workflow' },
  { value: 'expense', label: 'Expense' },
  { value: 'purchase', label: 'Purchase' },
  { value: 'time_off', label: 'Time off' },
  { value: 'access', label: 'Access request' },
  { value: 'document_signoff', label: 'Document sign-off' },
  { value: 'other', label: 'Other' },
];

export const REQUEST_STATUS_META: Record<
  RequestStatus,
  { label: string; dotClass: string; badgeClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  submitted: {
    label: 'Submitted',
    dotClass: 'bg-amber-500',
    badgeClass: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-200/80 dark:border-amber-800/60',
    Icon: Clock,
  },
  in_review: {
    label: 'In review',
    dotClass: 'bg-blue-500',
    badgeClass: 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 border-blue-200/80 dark:border-blue-800/60',
    Icon: RefreshCw,
  },
  approved: {
    label: 'Approved',
    dotClass: 'bg-emerald-600',
    badgeClass: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-200/80 dark:border-emerald-800/60',
    Icon: CheckCircle2,
  },
  rejected: {
    label: 'Rejected',
    dotClass: 'bg-red-600',
    badgeClass: 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 border-red-200/80 dark:border-red-800/60',
    Icon: XCircle,
  },
  changes_requested: {
    label: 'Changes requested',
    dotClass: 'bg-orange-500',
    badgeClass: 'bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-200 border-orange-200/80 dark:border-orange-800/60',
    Icon: MessageSquare,
  },
};

export function RequestStatusPill({ status }: { status: RequestStatus }) {
  const meta = REQUEST_STATUS_META[status] || REQUEST_STATUS_META.submitted;
  const Icon = meta.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap ${meta.badgeClass}`}
    >
      <Icon className="w-3 h-3 shrink-0" />
      <span>{meta.label}</span>
    </span>
  );
}

export function RequestTypeLabel({
  type,
  customTypeTitle,
}: {
  type: RequestType;
  customTypeTitle?: string;
}) {
  const map: Record<RequestType, { label: string; Icon: React.ComponentType<{ className?: string }> }> = {
    workflow: { label: 'Workflow', Icon: RefreshCw },
    expense: { label: 'Expense', Icon: Receipt },
    purchase: { label: 'Purchase', Icon: ShoppingCart },
    time_off: { label: 'Time off', Icon: Umbrella },
    access: { label: 'Access', Icon: KeyRound },
    document_signoff: { label: 'Document', Icon: FileText },
    other: { label: customTypeTitle?.trim() || 'Other', Icon: Sparkles },
  };
  const info = map[type] || map.other;
  const Icon = info.Icon;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-[#525252] dark:text-[#A3A3A3]">
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{info.label}</span>
    </span>
  );
}

export function UrgencyLabel({ urgency }: { urgency: PriorityLevel }) {
  if (urgency === 'critical' || urgency === 'high') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 dark:text-red-300">
        <AlertCircle className="w-3 h-3 shrink-0" />
        <span>{urgency === 'critical' ? 'Urgent' : 'High'}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-[#737373] dark:text-[#A3A3A3]">
      <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60" />
      <span>{urgency === 'low' ? 'Low' : 'Normal'}</span>
    </span>
  );
}

export function isOver24Hours(createdAtMs: number): boolean {
  return Date.now() - createdAtMs > 24 * 60 * 60 * 1000;
}

export function formatRelativeTime(ts: number): string {
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatShortDate(dateStr?: string): string {
  if (!dateStr) return 'No due date';
  const today = new Date().toISOString().slice(0, 10);
  if (dateStr === today) return 'Due today';
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  if (dateStr === tomorrow) return 'Due tomorrow';
  return dateStr;
}

export function getInitials(name?: string): string {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/);
  return parts.length >= 2
    ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
    : parts[0].slice(0, 2).toUpperCase();
}

export function useWorkspaceLiveSync(enabled: boolean, onRefresh: () => void) {
  const callbackRef = useRef(onRefresh);
  callbackRef.current = onRefresh;

  useEffect(() => {
    if (!enabled) return;
    const token = getStoredSessionToken();
    if (!token) return;

    let closed = false;
    const source = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    source.onmessage = (event) => {
      if (closed) return;
      try {
        const parsed = JSON.parse(event.data || '{}');
        if (parsed.type === 'workspace_updated') {
          callbackRef.current();
        }
      } catch {
        // Ignore malformed ping frames
      }
    };

    const fallbackInterval = window.setInterval(() => {
      if (!closed) callbackRef.current();
    }, 15000);

    return () => {
      closed = true;
      source.close();
      window.clearInterval(fallbackInterval);
    };
  }, [enabled]);
}

export function PortalNotificationsMenu({
  notifications,
  onMarkRead,
  onMarkAllRead,
  onSelectNotification,
}: {
  notifications: NotificationItem[];
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onSelectNotification?: (n: NotificationItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications${unread > 0 ? ` (${unread} unread)` : ''}`}
        className="relative inline-flex items-center justify-center w-9 h-9 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#404040] dark:text-[#D4D4D4] transition-colors cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#2563EB] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 mt-2 w-80 sm:w-96 z-50 rounded-2xl bg-white dark:bg-[#16161A] border border-[#E6E4DE] dark:border-[#2A2A30] shadow-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#EFECE6] dark:border-[#242428] flex items-center justify-between">
              <span className="font-display text-sm font-semibold text-[#171717] dark:text-white">
                Notifications
              </span>
              <div className="flex items-center gap-3">
                {unread > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="text-xs font-medium text-[#2563EB] hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close notifications"
                  className="text-[#737373] hover:text-[#171717] dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-[#F0EDE7] dark:divide-[#242428]">
              {notifications.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[#737373]">
                  You&apos;re all caught up.
                </div>
              ) : (
                notifications.slice(0, 15).map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      if (!n.read) onMarkRead(n.id);
                      onSelectNotification?.(n);
                      setOpen(false);
                    }}
                    className={`w-full text-left px-4 py-3 hover:bg-[#FAF9F6] dark:hover:bg-[#1E1E24] transition-colors flex items-start gap-3 cursor-pointer ${
                      n.read ? 'opacity-70' : ''
                    }`}
                  >
                    <span
                      className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                        n.read ? 'bg-transparent' : 'bg-[#2563EB]'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#171717] dark:text-white">
                        {n.title}
                      </div>
                      <div className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-0.5 leading-relaxed">
                        {n.message}
                      </div>
                      <div className="text-[11px] text-[#8E8E93] mt-1">
                        {formatRelativeTime(n.createdAtMs)}
                      </div>
                    </div>
                    {!n.read && <Check className="w-3.5 h-3.5 text-[#2563EB] shrink-0 mt-1" />}
                  </button>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function ThemeToggleButton({
  dark,
  onToggle,
}: {
  dark: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      className="inline-flex items-center justify-center w-9 h-9 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#404040] dark:text-[#D4D4D4] transition-colors cursor-pointer"
    >
      {dark ? <Sun className="w-4 h-4" /> : <span className="text-xs font-medium">☾</span>}
    </button>
  );
}
