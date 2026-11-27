-- GrowthOS schema. One SQLite file, three workspaces, one shared metrics engine.
-- Every source table is workspace-scoped so the immutable 2025 baseline, the
-- editable 2025 sandbox and the 2027 planning workspace never mix.

CREATE TABLE IF NOT EXISTS db_guard (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  locked  INTEGER NOT NULL DEFAULT 0   -- 1 = baseline source tables are write-protected
);
INSERT OR IGNORE INTO db_guard (id, locked) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS workspaces (
  ws               TEXT PRIMARY KEY,
  label            TEXT NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('baseline','sandbox','plan')),
  data_class       TEXT NOT NULL CHECK (data_class IN ('actual','simulated','forecast')),
  data_note        TEXT NOT NULL,
  seeded_from      TEXT,
  event_name       TEXT NOT NULL,
  history_start    TEXT NOT NULL,       -- YYYY-MM-DD, IST
  history_end      TEXT NOT NULL,
  event_starts_at  TEXT NOT NULL,       -- ISO with +05:30
  event_ends_at    TEXT NOT NULL,
  event_starts_ms  INTEGER NOT NULL,
  event_ends_ms    INTEGER NOT NULL,
  default_as_of    TEXT NOT NULL,
  timezone         TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  currency         TEXT NOT NULL DEFAULT 'INR',
  immutable        INTEGER NOT NULL DEFAULT 0,
  resettable       INTEGER NOT NULL DEFAULT 0,
  sort_order       INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS owners (
  ws          TEXT NOT NULL,
  owner_id    TEXT NOT NULL,
  owner_name  TEXT NOT NULL,
  role        TEXT,
  PRIMARY KEY (ws, owner_id)
);

CREATE TABLE IF NOT EXISTS targets (
  ws                              TEXT NOT NULL,
  effective_at                    TEXT NOT NULL,
  effective_ms                    INTEGER NOT NULL,
  identified_external_people_goal INTEGER,
  registration_goal               INTEGER,
  unique_external_visitors_goal   INTEGER,
  marketing_budget_inr            INTEGER,
  target_version                  TEXT NOT NULL,
  PRIMARY KEY (ws, effective_ms)
);
CREATE INDEX IF NOT EXISTS ix_targets_ws ON targets (ws, effective_ms);

CREATE TABLE IF NOT EXISTS campaigns (
  ws                  TEXT NOT NULL,
  campaign_id         TEXT NOT NULL,
  campaign_name       TEXT NOT NULL,
  channel             TEXT NOT NULL,
  target_audience     TEXT,
  objective           TEXT,
  owner_id            TEXT,
  owner_name          TEXT,
  status              TEXT NOT NULL DEFAULT 'planned'
                        CHECK (status IN ('planned','active','paused','completed','stopped')),
  created_at          TEXT,
  created_ms          INTEGER,
  planned_start_at    TEXT,
  planned_start_ms    INTEGER,
  planned_end_at      TEXT,
  planned_end_ms      INTEGER,
  allocated_inr       INTEGER NOT NULL DEFAULT 0,   -- plan allocation, not spend
  committed_inr       INTEGER NOT NULL DEFAULT 0,   -- contracted but unspent
  goal_prospects      INTEGER,
  goal_registrations  INTEGER,
  goal_attendees      INTEGER,
  bet_key             TEXT,
  notes               TEXT,
  PRIMARY KEY (ws, campaign_id)
);

CREATE TABLE IF NOT EXISTS campaign_daily (
  ws                     TEXT NOT NULL,
  activity_id            TEXT NOT NULL,
  campaign_id            TEXT NOT NULL,
  owner_id               TEXT,
  activity_date          TEXT NOT NULL,    -- YYYY-MM-DD IST
  activity_ms            INTEGER NOT NULL, -- start of that IST day
  impressions            INTEGER NOT NULL DEFAULT 0,
  clicks                 INTEGER NOT NULL DEFAULT 0,
  reported_reach         INTEGER NOT NULL DEFAULT 0,
  landing_page_sessions  INTEGER NOT NULL DEFAULT 0,
  registration_starts    INTEGER NOT NULL DEFAULT 0,
  marketing_spend_inr    INTEGER NOT NULL DEFAULT 0,  -- net posted: debits less credits
  platform               TEXT,
  PRIMARY KEY (ws, activity_id)
);
CREATE INDEX IF NOT EXISTS ix_cd_ws_ms ON campaign_daily (ws, activity_ms);
CREATE INDEX IF NOT EXISTS ix_cd_ws_camp ON campaign_daily (ws, campaign_id, activity_ms);

CREATE TABLE IF NOT EXISTS people (
  ws                 TEXT NOT NULL,
  person_id          TEXT NOT NULL,
  person_name        TEXT NOT NULL,
  person_type        TEXT NOT NULL CHECK (person_type IN ('external','internal','staff','test')),
  first_seen_at      TEXT NOT NULL,
  first_seen_ms      INTEGER NOT NULL,
  first_touch_source TEXT NOT NULL
                       CHECK (first_touch_source IN ('campaign','walk_in','internal_registration','event_access')),
  first_campaign_id  TEXT,
  owner_id           TEXT,
  PRIMARY KEY (ws, person_id)
);
CREATE INDEX IF NOT EXISTS ix_people_ws_seen ON people (ws, person_type, first_seen_ms);
CREATE INDEX IF NOT EXISTS ix_people_ws_camp ON people (ws, first_campaign_id);

CREATE TABLE IF NOT EXISTS interactions (
  ws              TEXT NOT NULL,
  interaction_id  TEXT NOT NULL,
  person_id       TEXT NOT NULL,
  campaign_id     TEXT,
  owner_id        TEXT,
  occurred_at     TEXT NOT NULL,
  occurred_ms     INTEGER NOT NULL,
  event_type      TEXT NOT NULL,
  detail          TEXT,
  PRIMARY KEY (ws, interaction_id)
);
CREATE INDEX IF NOT EXISTS ix_int_ws_ms ON interactions (ws, occurred_ms);
CREATE INDEX IF NOT EXISTS ix_int_ws_type ON interactions (ws, event_type, occurred_ms);
CREATE INDEX IF NOT EXISTS ix_int_ws_person ON interactions (ws, person_id);

CREATE TABLE IF NOT EXISTS registrations (
  ws              TEXT NOT NULL,
  registration_id TEXT NOT NULL,
  person_id       TEXT NOT NULL,
  campaign_id     TEXT,             -- recorded acquisition source on the registration
  owner_id        TEXT,
  registered_at   TEXT NOT NULL,
  registered_ms   INTEGER NOT NULL,
  PRIMARY KEY (ws, registration_id)
);
CREATE INDEX IF NOT EXISTS ix_reg_ws_ms ON registrations (ws, registered_ms);
CREATE INDEX IF NOT EXISTS ix_reg_ws_person ON registrations (ws, person_id);

CREATE TABLE IF NOT EXISTS registration_history (
  ws              TEXT NOT NULL,
  history_id      TEXT NOT NULL,
  registration_id TEXT NOT NULL,
  person_id       TEXT NOT NULL,
  campaign_id     TEXT,
  owner_id        TEXT,
  effective_at    TEXT NOT NULL,
  effective_ms    INTEGER NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('interested','confirmed','cancelled','waitlisted')),
  PRIMARY KEY (ws, history_id)
);
CREATE INDEX IF NOT EXISTS ix_rh_ws_ms ON registration_history (ws, effective_ms);
CREATE INDEX IF NOT EXISTS ix_rh_ws_reg ON registration_history (ws, registration_id, effective_ms);

CREATE TABLE IF NOT EXISTS checkins (
  ws              TEXT NOT NULL,
  event_id        TEXT NOT NULL,
  person_id       TEXT NOT NULL,
  registration_id TEXT,
  campaign_id     TEXT,
  owner_id        TEXT,
  occurred_at     TEXT NOT NULL,
  occurred_ms     INTEGER NOT NULL,
  result          TEXT NOT NULL CHECK (result IN ('admitted','denied','pending')),
  verification    TEXT NOT NULL CHECK (verification IN ('verified','unverified')),
  source          TEXT NOT NULL CHECK (source IN ('scanner','manual')),
  PRIMARY KEY (ws, event_id)
);
CREATE INDEX IF NOT EXISTS ix_chk_ws_ms ON checkins (ws, occurred_ms);
CREATE INDEX IF NOT EXISTS ix_chk_ws_person ON checkins (ws, person_id);

-- ---------------------------------------------------------------- provenance

CREATE TABLE IF NOT EXISTS import_runs (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  ws                 TEXT NOT NULL,
  source_file        TEXT NOT NULL,
  source_sha256      TEXT NOT NULL,
  source_bytes       INTEGER NOT NULL,
  sheet              TEXT NOT NULL,
  target_table       TEXT NOT NULL,
  rows_raw           INTEGER NOT NULL,
  rows_blank         INTEGER NOT NULL DEFAULT 0,
  rows_loaded        INTEGER NOT NULL,
  duplicate_ids      INTEGER NOT NULL DEFAULT 0,
  conflicting_ids    INTEGER NOT NULL DEFAULT 0,
  started_at         TEXT NOT NULL,
  finished_at        TEXT NOT NULL,
  importer_version   TEXT NOT NULL,
  notes              TEXT
);

CREATE TABLE IF NOT EXISTS data_quality (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ws          TEXT NOT NULL,
  table_name  TEXT NOT NULL,
  issue_type  TEXT NOT NULL,   -- duplicate_id | conflicting_duplicate_id | orphan_ref | out_of_range
  id_value    TEXT,
  severity    TEXT NOT NULL DEFAULT 'info',
  detail      TEXT NOT NULL,
  detected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assumptions (
  key            TEXT PRIMARY KEY,
  scope          TEXT NOT NULL,
  statement      TEXT NOT NULL,
  value          TEXT,
  unit           TEXT,
  basis          TEXT NOT NULL,
  evidence_class TEXT NOT NULL CHECK (evidence_class IN
                   ('source_data','derived_from_source','planning_assumption','vendor_guidance','community_anecdote','institutional_report')),
  confidence     TEXT NOT NULL CHECK (confidence IN ('high','medium','low')),
  source_url     TEXT
);

-- ---------------------------------------------------------------- execution

CREATE TABLE IF NOT EXISTS tasks (
  id             TEXT PRIMARY KEY,
  ws             TEXT NOT NULL,
  title          TEXT NOT NULL,
  description    TEXT,
  owner_id       TEXT,
  owner_name     TEXT,
  campaign_id    TEXT,
  experiment_id  TEXT,
  due_date       TEXT,
  priority       TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  status         TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','blocked','done','cancelled')),
  origin         TEXT NOT NULL DEFAULT 'human' CHECK (origin IN ('human','copilot')),
  evidence       TEXT,            -- JSON evidence card captured at creation
  approval_token TEXT,
  created_at     TEXT NOT NULL,
  created_ms     INTEGER NOT NULL,
  updated_at     TEXT NOT NULL,
  updated_ms     INTEGER NOT NULL,
  completed_at   TEXT
);
CREATE INDEX IF NOT EXISTS ix_tasks_ws ON tasks (ws, status, due_date);

CREATE TABLE IF NOT EXISTS budget_transfers (
  id                        TEXT PRIMARY KEY,
  ws                        TEXT NOT NULL,
  from_campaign_id          TEXT NOT NULL,
  to_campaign_id            TEXT NOT NULL,
  amount_inr                INTEGER NOT NULL CHECK (amount_inr > 0),
  rationale                 TEXT,
  marginal_cpa_from         REAL,
  marginal_cpa_to           REAL,
  projected_delta_attendees REAL,
  status                    TEXT NOT NULL DEFAULT 'executed' CHECK (status IN ('executed','reverted')),
  origin                    TEXT NOT NULL DEFAULT 'human',
  approval_token            TEXT,
  created_at                TEXT NOT NULL,
  created_ms                INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS approvals (
  token        TEXT PRIMARY KEY,
  ws           TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('create_task','budget_transfer','campaign_edit','experiment_decision')),
  payload      TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  state_hash   TEXT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','consumed','rejected','expired')),
  result_ref   TEXT,
  created_at   TEXT NOT NULL,
  created_ms   INTEGER NOT NULL,
  consumed_ms  INTEGER
);

CREATE TABLE IF NOT EXISTS audit_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  ws             TEXT NOT NULL,
  actor          TEXT NOT NULL,
  action         TEXT NOT NULL,
  entity         TEXT NOT NULL,
  entity_id      TEXT,
  outcome        TEXT NOT NULL DEFAULT 'ok',
  payload        TEXT,
  approval_token TEXT,
  created_at     TEXT NOT NULL,
  created_ms     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_audit_ws ON audit_log (ws, created_ms DESC);

-- ---------------------------------------------------------------- experiments

CREATE TABLE IF NOT EXISTS experiments (
  id                    TEXT PRIMARY KEY,
  ws                    TEXT NOT NULL,
  bet_key               TEXT,
  name                  TEXT NOT NULL,
  hypothesis            TEXT NOT NULL,
  design                TEXT NOT NULL,
  unit_of_randomization TEXT NOT NULL,
  primary_metric        TEXT NOT NULL,
  secondary_metrics     TEXT,
  guardrails            TEXT,
  min_sample_per_arm    INTEGER,
  planned_days          INTEGER,
  metric_kind           TEXT NOT NULL DEFAULT 'cpa' CHECK (metric_kind IN ('cpa','rate_pp')),
  scale_threshold       REAL,
  modify_threshold      REAL,
  status                TEXT NOT NULL DEFAULT 'designed'
                          CHECK (status IN ('designed','running','reading','decided','stopped')),
  decision              TEXT CHECK (decision IN ('scale','modify','stop','pending')),
  decision_rationale    TEXT,
  start_date            TEXT,
  end_date              TEXT,
  limitations           TEXT,
  created_ms            INTEGER NOT NULL,
  updated_ms            INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS experiment_arms (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  experiment_id TEXT NOT NULL REFERENCES experiments (id) ON DELETE CASCADE,
  arm_name      TEXT NOT NULL,
  is_control    INTEGER NOT NULL DEFAULT 0,
  assigned_n    INTEGER,
  outcome_n     INTEGER,
  spend_inr     INTEGER,
  note          TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
