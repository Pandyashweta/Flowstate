-- Migration 001: Automated Dashboard Summaries, Idempotent Job Log & Owner Insights
-- Safe to run repeatedly (idempotent DDL).

-- 17. Materialized-style Summary Table for Workspace Dashboard
CREATE TABLE IF NOT EXISTS dashboard_summaries (
  workspace_id VARCHAR(128) PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  total_workflows INT NOT NULL DEFAULT 0 CHECK (total_workflows >= 0),
  active_workflows INT NOT NULL DEFAULT 0 CHECK (active_workflows >= 0),
  completed_workflows INT NOT NULL DEFAULT 0 CHECK (completed_workflows >= 0),
  awaiting_approval_workflows INT NOT NULL DEFAULT 0 CHECK (awaiting_approval_workflows >= 0),
  failed_workflows INT NOT NULL DEFAULT 0 CHECK (failed_workflows >= 0),
  other_workflows INT NOT NULL DEFAULT 0 CHECK (other_workflows >= 0),
  completion_rate NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (completion_rate >= 0 AND completion_rate <= 100),
  pending_approvals INT NOT NULL DEFAULT 0 CHECK (pending_approvals >= 0),
  total_tasks INT NOT NULL DEFAULT 0 CHECK (total_tasks >= 0),
  completed_tasks INT NOT NULL DEFAULT 0 CHECK (completed_tasks >= 0),
  execution_series_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status_distribution_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  deltas_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version INT NOT NULL DEFAULT 1,
  CONSTRAINT chk_dashboard_status_sum CHECK (
    total_workflows = (
      completed_workflows +
      active_workflows +
      awaiting_approval_workflows +
      failed_workflows +
      other_workflows
    )
  )
);

-- 18. Idempotent Dashboard Refresh Jobs Log
CREATE TABLE IF NOT EXISTS dashboard_refresh_jobs (
  id VARCHAR(128) PRIMARY KEY,
  workspace_id VARCHAR(128) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  trigger_source VARCHAR(32) NOT NULL, -- 'scheduled' | 'event' | 'manual'
  status VARCHAR(24) NOT NULL, -- 'succeeded' | 'failed' | 'skipped'
  attempts INT NOT NULL DEFAULT 1,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_dashboard_jobs_ws ON dashboard_refresh_jobs(workspace_id, started_at DESC);

-- 19. Owner Insight Digests & Immediate Alerts
CREATE TABLE IF NOT EXISTS insight_digests (
  id VARCHAR(128) PRIMARY KEY,
  workspace_id VARCHAR(128) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind VARCHAR(24) NOT NULL, -- 'digest' | 'alert'
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  headline TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  delivered_channels JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_insight_digests_ws ON insight_digests(workspace_id, created_at DESC);
