export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('owner', 'sandbox')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_secrets (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  signing_public_keys JSONB NOT NULL,
  signing_private_enc JSONB NOT NULL,
  owner_session_secret_enc JSONB,
  api_key_pepper TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rotated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'revoked')),
  api_key_hash TEXT NOT NULL UNIQUE,
  api_key_prefix TEXT NOT NULL,
  api_key_last4 TEXT NOT NULL,
  api_key_expires_at TIMESTAMPTZ,
  api_key_rotated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  request_signature_required BOOLEAN NOT NULL DEFAULT FALSE,
  request_signing_public_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mandates (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired')),
  allowed_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_rails JSONB NOT NULL DEFAULT '[]'::jsonb,
  per_txn_cap BIGINT NOT NULL,
  daily_cap BIGINT NOT NULL,
  monthly_cap BIGINT,
  approval_threshold BIGINT NOT NULL DEFAULT 0,
  require_human_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  risk_tier TEXT NOT NULL CHECK (risk_tier IN ('LOW', 'MEDIUM', 'HIGH')),
  valid_from TIMESTAMPTZ,
  valid_until TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  signature JSONB,
  payload_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT
);

CREATE TABLE IF NOT EXISTS authorizations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  mandate_id TEXT REFERENCES mandates(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  action TEXT NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  rail TEXT,
  counterparty TEXT,
  metadata JSONB,
  decision TEXT NOT NULL CHECK (decision IN ('ALLOW', 'PAUSE', 'BLOCK')),
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  evaluated_policy_version INTEGER NOT NULL DEFAULT 1,
  receipt_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, agent_id, request_id)
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  mandate_id TEXT REFERENCES mandates(id) ON DELETE SET NULL,
  authorization_id TEXT REFERENCES authorizations(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  action TEXT NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'expired', 'cancelled')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  decided_by TEXT,
  decision_reason TEXT,
  approval_token_hash TEXT
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL,
  ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('agent', 'owner', 'operator', 'system')),
  actor_id TEXT,
  event_type TEXT NOT NULL,
  action TEXT,
  amount BIGINT,
  decision TEXT,
  request_id TEXT,
  agent_id TEXT,
  mandate_id TEXT,
  summary TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  sha3_hash TEXT,
  checkpoint_signature JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, seq)
);

CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  mandate_id TEXT REFERENCES mandates(id) ON DELETE SET NULL,
  authorization_id TEXT REFERENCES authorizations(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  action TEXT NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL,
  signature JSONB NOT NULL,
  public_key_fingerprint TEXT NOT NULL,
  verified_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS nonces (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, agent_id, request_id)
);

CREATE TABLE IF NOT EXISTS kill_switches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('tenant', 'agent')),
  agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  reason TEXT,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS daily_velocity (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  spent BIGINT NOT NULL DEFAULT 0,
  tx_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, agent_id, day)
);

CREATE INDEX IF NOT EXISTS idx_agents_tenant_status ON agents (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_mandates_tenant_agent ON mandates (tenant_id, agent_id);
CREATE INDEX IF NOT EXISTS idx_mandates_tenant_status ON mandates (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_authorizations_tenant_created ON authorizations (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_authorizations_agent_created ON authorizations (tenant_id, agent_id, created_at);
CREATE INDEX IF NOT EXISTS idx_authorizations_receipt ON authorizations (receipt_id);
CREATE INDEX IF NOT EXISTS idx_approvals_tenant_status ON approvals (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_approvals_tenant_request ON approvals (tenant_id, agent_id, request_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_tenant_seq ON audit_events (tenant_id, seq);
CREATE INDEX IF NOT EXISTS idx_audit_events_tenant_event ON audit_events (tenant_id, event_type, ts);
CREATE INDEX IF NOT EXISTS idx_receipts_tenant_expires ON receipts (tenant_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_receipts_authorization ON receipts (tenant_id, authorization_id);
CREATE INDEX IF NOT EXISTS idx_nonces_expires ON nonces (expires_at);
CREATE INDEX IF NOT EXISTS idx_kill_switches_tenant_scope ON kill_switches (tenant_id, scope, agent_id);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_kill_switches_tenant_active ON kill_switches (tenant_id) WHERE scope = 'tenant' AND active = TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS uidx_kill_switches_agent_active ON kill_switches (tenant_id, agent_id) WHERE scope = 'agent' AND active = TRUE;
CREATE INDEX IF NOT EXISTS idx_daily_velocity_tenant_day ON daily_velocity (tenant_id, day);
`;
