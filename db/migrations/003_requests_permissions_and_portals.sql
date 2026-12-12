-- Migration 003: Multi-Type Approval Requests, Team Permissions & Portal Notifications
-- Safe to run repeatedly (idempotent DDL).

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS team_permissions_json JSONB NOT NULL DEFAULT '{
    "canCreateWorkflows": true,
    "canCreateTasks": true,
    "canUploadKnowledge": true,
    "canSubmitWorkflowRequests": true,
    "canSubmitExpenseRequests": true,
    "canSubmitPurchaseRequests": true,
    "canSubmitTimeOffRequests": true,
    "canSubmitAccessRequests": true,
    "canSubmitDocumentSignoffRequests": true,
    "canSubmitOtherRequests": true
  }'::jsonb;

ALTER TABLE approvals
  ADD COLUMN IF NOT EXISTS request_type VARCHAR(40) NOT NULL DEFAULT 'workflow',
  ADD COLUMN IF NOT EXISTS custom_type_title VARCHAR(120),
  ADD COLUMN IF NOT EXISTS title VARCHAR(200),
  ADD COLUMN IF NOT EXISTS details TEXT,
  ADD COLUMN IF NOT EXISTS department VARCHAR(80) NOT NULL DEFAULT 'Operations',
  ADD COLUMN IF NOT EXISTS urgency VARCHAR(20) NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS due_date VARCHAR(40),
  ADD COLUMN IF NOT EXISTS attachment_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS attachment_data TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by_user_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS comments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS stale_notified BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS notifications (
  id VARCHAR(128) PRIMARY KEY,
  workspace_id VARCHAR(128) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id VARCHAR(128) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(40) NOT NULL,
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  link_section VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_ws_user ON notifications(workspace_id, user_id, created_at DESC);
