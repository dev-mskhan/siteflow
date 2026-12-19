-- Migration: Trial Eligibility Tracking
-- Description: Add trial eligibility tracking to prevent trial abuse via email reuse
-- Created: 2024-12-01

-- Create trial eligibility table
CREATE TABLE app.saas_trial_eligibility (
  id TEXT PRIMARY KEY,
  
  -- Email tracking (normalized)
  normalized_email TEXT NOT NULL,
  
  -- Trial tracking
  has_used_trial BOOLEAN NOT NULL DEFAULT TRUE,
  first_trial_organization_id TEXT NOT NULL REFERENCES app.organizations(id) ON DELETE RESTRICT,
  first_trial_at TIMESTAMPTZ NOT NULL,
  
  -- Audit metadata
  ip_address TEXT,
  user_agent TEXT,
  
  -- Timestamp
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Create unique index on normalized email
CREATE UNIQUE INDEX saas_trial_eligibility_email_idx ON app.saas_trial_eligibility(normalized_email);

-- Add comment
COMMENT ON TABLE app.saas_trial_eligibility IS 'Tracks trial eligibility by normalized email to prevent users from creating multiple organizations to abuse free trials';
COMMENT ON COLUMN app.saas_trial_eligibility.normalized_email IS 'Email normalized for trial checking: lowercased, Gmail dots/aliases removed, plus aliases stripped';
