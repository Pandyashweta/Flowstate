import fs from 'fs';
import path from 'path';
import {
  DashboardSummaryRecord,
  refreshWorkspaceDashboard,
} from './dashboardService';
import { dbStore, makeId } from './db';

export interface InsightHeadlineMetric {
  label: string;
  value: string;
  changeLabel: string;
}

export interface InsightSuggestedAction {
  label: string;
  deepLink: string;
  section: 'workflows' | 'tasks' | 'knowledge_base' | 'approvals' | 'overview';
}

export interface OwnerInsightDigest {
  id: string;
  workspaceId: string;
  kind: 'digest' | 'alert' | 'onboarding_nudge';
  idempotencyKey: string;
  headline: string;
  summaryText: string;
  possibleReason?: string;
  headlineMetrics: InsightHeadlineMetric[];
  attentionHighlights: string[];
  suggestedActions: InsightSuggestedAction[];
  dashboardUrl: string;
  deliveredChannels: string[];
  createdAtMs: number;
  createdAt: string;
}

interface DigestStoreFile {
  digests: OwnerInsightDigest[];
  idempotencyKeys: Record<string, string>;
}

const DIGEST_FILE = path.resolve(process.cwd(), 'data', 'insight-digests.json');
const FAILURE_RATE_THRESHOLD_PCT = Number(process.env.INSIGHT_FAILURE_RATE_THRESHOLD || '10') || 10;
const STALE_APPROVAL_HOURS = Number(process.env.INSIGHT_APPROVAL_STALE_HOURS || '24') || 24;
const APP_URL = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');

function loadDigestFile(): DigestStoreFile {
  try {
    if (fs.existsSync(DIGEST_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DIGEST_FILE, 'utf-8')) as Partial<DigestStoreFile>;
      return {
        digests: Array.isArray(raw.digests) ? raw.digests : [],
        idempotencyKeys:
          raw.idempotencyKeys && typeof raw.idempotencyKeys === 'object'
            ? raw.idempotencyKeys
            : {},
      };
    }
  } catch {
    // ignore parse error
  }
  return { digests: [], idempotencyKeys: {} };
}

function saveDigestFileAtomic(data: DigestStoreFile): void {
  const dir = path.dirname(DIGEST_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmp = `${DIGEST_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, DIGEST_FILE);
}

function formatDeltaText(delta: number, noun: string): string {
  if (delta > 0) return `+${delta} ${noun} vs. prior 7 days`;
  if (delta < 0) return `${delta} ${noun} vs. prior 7 days`;
  return `No change vs. prior 7 days`;
}

export function buildOwnerDigest(
  summary: DashboardSummaryRecord,
  idempotencyKey: string
): OwnerInsightDigest {
  const dashboardUrl = `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=overview`;
  const nowMs = Date.now();

  // Onboarding nudge when there is no data yet
  if (summary.totalWorkflows === 0 && summary.totalTasks === 0) {
    return {
      id: makeId('ins'),
      workspaceId: summary.workspaceId,
      kind: 'onboarding_nudge',
      idempotencyKey,
      headline: 'Your FLOWSTATE workspace is ready for its first workflow',
      summaryText:
        'There are no workflows or tasks recorded yet. Create your first workflow or upload a team playbook so your dashboard starts tracking execution.',
      headlineMetrics: [
        { label: 'Workflows', value: '0', changeLabel: 'Ready to start' },
        { label: 'Tasks', value: '0', changeLabel: 'Ready to start' },
        { label: 'Approvals', value: String(summary.pendingApprovals), changeLabel: 'All clear' },
      ],
      attentionHighlights: [],
      suggestedActions: [
        {
          label: 'Create your first workflow',
          deepLink: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=workflows`,
          section: 'workflows',
        },
        {
          label: 'Upload a playbook to Knowledge Base',
          deepLink: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=knowledge_base`,
          section: 'knowledge_base',
        },
      ],
      dashboardUrl,
      deliveredChannels: [],
      createdAtMs: nowMs,
      createdAt: new Date(nowMs).toISOString(),
    };
  }

  const wfDelta = summary.deltas.totalWorkflows.delta;
  const taskDelta = summary.deltas.completedTasks.delta;
  const failDelta = summary.deltas.failedWorkflows.delta;

  let whatChanged = 'Execution volume remained steady over the past 7 days.';
  let possibleReason =
    'Possible reason: workspace activity followed its usual weekly cadence with no unusual spikes.';

  if (failDelta > 0) {
    whatChanged = `Failed runs increased by ${failDelta} compared to the previous 7 days.`;
    possibleReason =
      'Possible reason: recent workflow changes, expired credentials, or upstream integration timeouts may be contributing.';
  } else if (summary.pendingApprovals > 0 && summary.deltas.pendingApprovals.delta > 0) {
    whatChanged = `Pending approvals grew by ${summary.deltas.pendingApprovals.delta} over the past 7 days.`;
    possibleReason =
      'Possible reason: more workflows may be reaching human-review gates faster than reviewers are clearing them.';
  } else if (taskDelta > 0) {
    whatChanged = `Completed tasks increased by ${taskDelta} compared to the prior 7-day period.`;
    possibleReason =
      'Possible reason: clearer task ownership or fewer blocked workflow steps may have helped throughput.';
  } else if (wfDelta > 0) {
    whatChanged = `${wfDelta} new workflows were added compared to the prior 7 days.`;
    possibleReason =
      'Possible reason: your team may be onboarding additional processes into the workspace.';
  }

  const attentionHighlights = summary.attentionItems.map((item) => `${item.title}: ${item.detail}`);

  const suggestedActions: InsightSuggestedAction[] = [];
  if (summary.pendingApprovals > 0) {
    suggestedActions.push({
      label: `Review ${summary.pendingApprovals} pending approval${summary.pendingApprovals === 1 ? '' : 's'}`,
      deepLink: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=approvals`,
      section: 'approvals',
    });
  }
  if (summary.failedWorkflows > 0) {
    suggestedActions.push({
      label: `Inspect ${summary.failedWorkflows} failed workflow${summary.failedWorkflows === 1 ? '' : 's'}`,
      deepLink: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=workflows&status=failed`,
      section: 'workflows',
    });
  }
  if (suggestedActions.length === 0) {
    suggestedActions.push({
      label: 'Open live workspace overview',
      deepLink: dashboardUrl,
      section: 'overview',
    });
  }

  return {
    id: makeId('ins'),
    workspaceId: summary.workspaceId,
    kind: 'digest',
    idempotencyKey,
    headline: `Weekly Operations Digest · ${summary.completionRate}% completion rate`,
    summaryText: whatChanged,
    possibleReason,
    headlineMetrics: [
      {
        label: 'Total Workflows',
        value: String(summary.totalWorkflows),
        changeLabel: formatDeltaText(wfDelta, 'created'),
      },
      {
        label: 'Completed Tasks',
        value: `${summary.completedTasks}/${summary.totalTasks}`,
        changeLabel: formatDeltaText(taskDelta, 'completed'),
      },
      {
        label: 'Completion Rate',
        value: `${summary.completionRate}%`,
        changeLabel: `${summary.pendingApprovals} awaiting approval`,
      },
    ],
    attentionHighlights,
    suggestedActions: suggestedActions.slice(0, 3),
    dashboardUrl,
    deliveredChannels: [],
    createdAtMs: nowMs,
    createdAt: new Date(nowMs).toISOString(),
  };
}

async function deliverInsightPayload(digest: OwnerInsightDigest): Promise<string[]> {
  const channels: string[] = ['in_app_notification', 'audit_log'];
  const slackUrl = process.env.INSIGHT_SLACK_WEBHOOK_URL?.trim();
  const emailWebhookUrl = process.env.INSIGHT_EMAIL_WEBHOOK_URL?.trim();
  const ownerEmail = process.env.INSIGHT_OWNER_EMAIL?.trim();

  const textSummary = [
    `*${digest.headline}*`,
    digest.summaryText,
    digest.possibleReason ? `_${digest.possibleReason}_` : '',
    ...digest.headlineMetrics.map((m) => `• *${m.label}*: ${m.value} (${m.changeLabel})`),
    ...digest.attentionHighlights.map((h) => `⚠ ${h}`),
    `Dashboard: ${digest.dashboardUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  if (slackUrl) {
    try {
      const resp = await fetch(slackUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: textSummary }),
      });
      if (resp.ok) channels.push('slack');
    } catch (err) {
      console.warn('[insightService] Slack webhook delivery failed:', err);
    }
  }

  if (emailWebhookUrl && ownerEmail) {
    try {
      const resp = await fetch(emailWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: ownerEmail,
          subject: digest.headline,
          text: textSummary,
          digest,
        }),
      });
      if (resp.ok) channels.push('email');
    } catch (err) {
      console.warn('[insightService] Email webhook delivery failed:', err);
    }
  }

  return channels;
}

async function persistAndLogDigest(digest: OwnerInsightDigest): Promise<OwnerInsightDigest> {
  const store = loadDigestFile();
  if (store.idempotencyKeys[digest.idempotencyKey]) {
    const existing = store.digests.find((d) => d.idempotencyKey === digest.idempotencyKey);
    if (existing) return existing;
  }

  const deliveredChannels = await deliverInsightPayload(digest);
  const finalized: OwnerInsightDigest = { ...digest, deliveredChannels };

  if (dbStore.isPostgres && dbStore.pgPool) {
    await dbStore.pgPool.query(
      `INSERT INTO insight_digests (
        id, workspace_id, kind, idempotency_key, headline, payload_json, delivered_channels
      ) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        finalized.id,
        finalized.workspaceId,
        finalized.kind,
        finalized.idempotencyKey,
        finalized.headline,
        JSON.stringify(finalized),
        JSON.stringify(deliveredChannels),
      ]
    );
  }

  store.digests = [finalized, ...store.digests].slice(0, 200);
  store.idempotencyKeys[finalized.idempotencyKey] = finalized.id;
  saveDigestFileAtomic(store);

  const ws = dbStore.getWorkspaceById(finalized.workspaceId);
  if (ws) {
    dbStore.addAuditLog({
      workspaceId: ws.id,
      actorUserId: ws.ownerId,
      actorName: 'FLOWSTATE Insights',
      workflowId: '',
      workflowTitle: finalized.headline,
      eventType: finalized.kind === 'alert' ? 'owner_alert_sent' : 'owner_digest_sent',
      summary: `${finalized.summaryText} (Channels: ${deliveredChannels.join(', ')})`,
      status: finalized.kind === 'alert' ? 'warning' : 'success',
      isSimulated: false,
      durationMs: 0,
    });

    dbStore.addNotification({
      workspaceId: ws.id,
      userId: ws.ownerId,
      type: finalized.kind === 'alert' ? 'workflow_failed' : 'system',
      title: finalized.headline,
      message: finalized.summaryText,
      linkSection: finalized.suggestedActions[0]?.section || 'overview',
    });
  }

  return finalized;
}

export async function evaluateImmediateAlerts(
  summary: DashboardSummaryRecord
): Promise<OwnerInsightDigest[]> {
  const alerts: OwnerInsightDigest[] = [];
  const dayKey = new Date(summary.lastUpdatedAtMs).toISOString().slice(0, 10);
  const failureRatePct =
    summary.totalWorkflows > 0
      ? Math.round((summary.failedWorkflows / summary.totalWorkflows) * 1000) / 10
      : 0;

  // 1. Failed workflow alert
  if (summary.failedWorkflows > 0) {
    const key = `alert:${summary.workspaceId}:failed:${summary.failedWorkflows}:${dayKey}`;
    const store = loadDigestFile();
    if (!store.idempotencyKeys[key]) {
      alerts.push(
        await persistAndLogDigest({
          id: makeId('alt'),
          workspaceId: summary.workspaceId,
          kind: 'alert',
          idempotencyKey: key,
          headline: `Alert: ${summary.failedWorkflows} failed workflow${summary.failedWorkflows === 1 ? '' : 's'} detected`,
          summaryText: `${summary.failedWorkflows} workflow${summary.failedWorkflows === 1 ? ' is' : 's are'} currently in a failed state.`,
          possibleReason:
            'Possible reason: an action step encountered an error, invalid input, or external integration timeout.',
          headlineMetrics: [
            { label: 'Failed Workflows', value: String(summary.failedWorkflows), changeLabel: 'Needs review' },
            { label: 'Failure Rate', value: `${failureRatePct}%`, changeLabel: `Threshold ${FAILURE_RATE_THRESHOLD_PCT}%` },
            { label: 'Pending Approvals', value: String(summary.pendingApprovals), changeLabel: 'In queue' },
          ],
          attentionHighlights: summary.attentionItems.map((i) => `${i.title}: ${i.detail}`),
          suggestedActions: [
            {
              label: 'Inspect failed workflows',
              deepLink: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=workflows&status=failed`,
              section: 'workflows',
            },
          ],
          dashboardUrl: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=overview`,
          deliveredChannels: [],
          createdAtMs: Date.now(),
          createdAt: new Date().toISOString(),
        })
      );
    }
  }

  // 2. Approval waiting > STALE_APPROVAL_HOURS (default 24h)
  const staleApprovals = summary.attentionItems.filter((i) => i.kind === 'stale_approval');
  if (staleApprovals.length > 0) {
    const key = `alert:${summary.workspaceId}:stale_approval:${staleApprovals.length}:${dayKey}`;
    const store = loadDigestFile();
    if (!store.idempotencyKeys[key]) {
      alerts.push(
        await persistAndLogDigest({
          id: makeId('alt'),
          workspaceId: summary.workspaceId,
          kind: 'alert',
          idempotencyKey: key,
          headline: `Alert: ${staleApprovals.length} approval${staleApprovals.length === 1 ? '' : 's'} waiting over ${STALE_APPROVAL_HOURS}h`,
          summaryText: `${staleApprovals.length} workflow action${staleApprovals.length === 1 ? ' has' : 's have'} been waiting in the Approvals Queue for more than ${STALE_APPROVAL_HOURS} hours.`,
          possibleReason:
            'Possible reason: assigned reviewers may have missed the request or need additional context.',
          headlineMetrics: [
            { label: 'Stale Approvals', value: String(staleApprovals.length), changeLabel: `> ${STALE_APPROVAL_HOURS}h old` },
            { label: 'Total Pending', value: String(summary.pendingApprovals), changeLabel: 'Approvals queue' },
            { label: 'Active Workflows', value: String(summary.activeWorkflows), changeLabel: 'In progress' },
          ],
          attentionHighlights: staleApprovals.map((s) => `${s.title}: ${s.detail}`),
          suggestedActions: [
            {
              label: 'Review Approvals Queue',
              deepLink: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=approvals`,
              section: 'approvals',
            },
          ],
          dashboardUrl: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=approvals`,
          deliveredChannels: [],
          createdAtMs: Date.now(),
          createdAt: new Date().toISOString(),
        })
      );
    }
  }

  // 3. Failure rate above threshold (default 10%)
  if (failureRatePct > FAILURE_RATE_THRESHOLD_PCT) {
    const key = `alert:${summary.workspaceId}:failure_rate:${dayKey}`;
    const store = loadDigestFile();
    if (!store.idempotencyKeys[key]) {
      alerts.push(
        await persistAndLogDigest({
          id: makeId('alt'),
          workspaceId: summary.workspaceId,
          kind: 'alert',
          idempotencyKey: key,
          headline: `Alert: Workflow failure rate reached ${failureRatePct}%`,
          summaryText: `The workspace failure rate (${failureRatePct}%) exceeded the ${FAILURE_RATE_THRESHOLD_PCT}% threshold.`,
          possibleReason:
            'Possible reason: multiple workflows may share a misconfigured step or external dependency.',
          headlineMetrics: [
            { label: 'Failure Rate', value: `${failureRatePct}%`, changeLabel: `Above ${FAILURE_RATE_THRESHOLD_PCT}%` },
            { label: 'Failed Workflows', value: String(summary.failedWorkflows), changeLabel: `of ${summary.totalWorkflows}` },
            { label: 'Completion Rate', value: `${summary.completionRate}%`, changeLabel: 'Overall' },
          ],
          attentionHighlights: summary.attentionItems.map((i) => `${i.title}: ${i.detail}`),
          suggestedActions: [
            {
              label: 'Open failed workflows',
              deepLink: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=workflows&status=failed`,
              section: 'workflows',
            },
          ],
          dashboardUrl: `${APP_URL}/?workspace=${encodeURIComponent(summary.workspaceId)}&section=overview`,
          deliveredChannels: [],
          createdAtMs: Date.now(),
          createdAt: new Date().toISOString(),
        })
      );
    }
  }

  return alerts;
}

export async function runOwnerDigestForWorkspace(
  summary: DashboardSummaryRecord,
  idempotencyKey: string
): Promise<OwnerInsightDigest> {
  const digest = buildOwnerDigest(summary, idempotencyKey);
  return persistAndLogDigest(digest);
}

export function getLatestWorkspaceDigest(workspaceId: string): OwnerInsightDigest | null {
  const store = loadDigestFile();
  return store.digests.find((d) => d.workspaceId === workspaceId) || null;
}

let schedulerTimer: NodeJS.Timeout | null = null;

function getIsoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function startDashboardScheduler(): void {
  if (schedulerTimer) return;
  const intervalMs = Math.max(
    15000,
    parseInt(process.env.DASHBOARD_REFRESH_INTERVAL_MS || '60000', 10) || 60000
  );
  const digestDay = parseInt(process.env.INSIGHT_DIGEST_DAY || '1', 10); // 1 = Monday
  const digestHour = parseInt(process.env.INSIGHT_DIGEST_HOUR || '8', 10); // 8:00 AM

  const tick = async () => {
    const now = new Date();
    const minuteBucket = Math.floor(now.getTime() / intervalMs);
    const workspaces = dbStore.listAllWorkspaces();

    for (const ws of workspaces) {
      const res = await refreshWorkspaceDashboard(ws.id, {
        triggerSource: 'scheduled',
        idempotencyKey: `sched:${ws.id}:${minuteBucket}`,
      });

      if (res.status === 'succeeded' && res.summary) {
        await evaluateImmediateAlerts(res.summary);

        if (now.getDay() === digestDay && now.getHours() === digestHour) {
          const weekKey = getIsoWeekKey(now);
          await runOwnerDigestForWorkspace(res.summary, `digest:${ws.id}:${weekKey}`);
        }
      }
    }
  };

  schedulerTimer = setInterval(() => {
    void tick();
  }, intervalMs);

  // Run an initial warm-up pass shortly after server boot
  setTimeout(() => {
    void tick();
  }, 1500);
}
