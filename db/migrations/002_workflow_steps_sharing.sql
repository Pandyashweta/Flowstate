-- Migration 002: Rich Workflow Steps, Sharing Permissions, Activity & Timestamps
ALTER TABLE workflows
  ADD COLUMN IF NOT EXISTS owner_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS blocked_reason TEXT,
  ADD COLUMN IF NOT EXISTS step_items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS shared_with_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS comments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS viewers_json JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE approvals
  ADD COLUMN IF NOT EXISTS requested_by_user_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS reviewer_id VARCHAR(128);
