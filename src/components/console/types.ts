export type PageKey =
  | "overview"
  | "agents"
  | "mandates"
  | "approvals"
  | "audit"
  | "kill-switch"
  | "playground";

export type Reason = {
  code: string;
  message: string;
};

export type ViewerInfo = {
  isOwner: boolean;
  tenantId: string;
  tenantName: string;
  kind: string;
  sandbox: string | boolean | null;
};

export type KillSwitchSummary = {
  tenantActive: boolean;
  reason: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

export type OverviewKpis = {
  activeAgents: number;
  decisionsToday: number;
  blockedPaused: number;
  pendingApprovals: number;
  allowedToday: number;
  totalAgents: number;
};

export type MandateSummary = {
  id: string;
  name: string;
  status: string;
  allowed_actions: string[];
  per_txn_cap: number;
  daily_cap: number;
  monthly_cap: number | null;
  approval_threshold: number;
  require_human_actions: string[];
  risk_tier: string;
  version: number;
  valid_until: string | null;
};

export type OverviewAgent = {
  id: string;
  name: string;
  kind: string;
  status: string;
  description: string | null;
  apiKeyPrefix: string;
  apiKeyLast4: string;
  apiKeyExpiresAt: string | null;
  requestSignatureRequired: boolean;
  mandate: MandateSummary | null;
};

export type RecentDecision = {
  id: string;
  agentName: string;
  action: string;
  amount: number;
  decision: string;
  reasons: Reason[];
  requestId: string;
  at: string;
  receiptId: string | null;
};

export type RecentAuditEvent = {
  seq: number;
  ts: string;
  eventType: string;
  summary: string;
  decision: string | null;
  action: string | null;
  amount: number | null;
  entryHash: string;
  actorType: string;
};

export type PendingApprovalPreview = {
  id: string;
  agentName: string;
  action: string;
  amount: number;
  status: string;
  requestId: string;
  requestedAt: string;
  expiresAt: string | null;
  summary: string;
  reasons: Reason[];
};

export type DemoAction = {
  label: string;
  description: string;
  action: string;
  amount: number;
  agentName: string;
};

export type OverviewResponse = {
  ok: true;
  viewer: ViewerInfo;
  killSwitch: KillSwitchSummary;
  kpis: OverviewKpis;
  agents: OverviewAgent[];
  recentDecisions: RecentDecision[];
  recentAudit: RecentAuditEvent[];
  pendingApprovals: PendingApprovalPreview[];
  demoActions: DemoAction[];
};

export type ReceiptSignature = {
  alg: string;
  ed25519: string;
  mlDsa65: string;
};

export type Receipt = {
  id: string;
  receipt_id: string;
  tenant_id: string;
  agent_id: string;
  mandate_id: string | null;
  authorization_id: string | null;
  request_id: string;
  action: string;
  amount: number;
  currency: string;
  issued_at: string;
  expires_at: string;
  payload: Record<string, unknown>;
  signature: ReceiptSignature;
  public_key_fingerprint: string;
  verified_at: string | null;
};

export type AuthorizationDecision = "ALLOW" | "PAUSE" | "BLOCK";

export type AuthorizeResponse = {
  ok: true;
  decision: AuthorizationDecision;
  proceed: boolean;
  reasons: Reason[];
  authorization_id: string | null;
  request_id: string;
  agent_id: string | null;
  receipt_id: string | null;
  approval_id: string | null;
  replayed: boolean;
  receipt?: Receipt;
  approval?: {
    approval_id: string;
    expires_at: string | null;
    status?: string;
  } | null;
};

export type ApprovalItem = {
  id: string;
  agentId: string;
  agentName: string;
  authorizationId: string | null;
  mandateId: string | null;
  requestId: string;
  action: string;
  amount: number;
  status: string;
  requestedAt: string;
  expiresAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionReason: string | null;
  reasons: Reason[];
  summary: string | null;
};

export type ApprovalsResponse = {
  ok: true;
  approvals: ApprovalItem[];
};

export type ApprovalDecisionResponse = {
  ok: true;
  approval: {
    id: string;
    status: string;
    decided_at: string | null;
    decided_by: string | null;
    decision_reason: string | null;
  };
  authorization: unknown;
  receipt: Receipt | null;
  receipt_id: string | null;
};

export type MandateItem = {
  id: string;
  tenant_id: string;
  agent_id: string;
  agentName: string;
  name: string;
  status: string;
  allowed_actions: string[];
  allowed_rails: string[];
  per_txn_cap: number;
  daily_cap: number;
  monthly_cap: number | null;
  approval_threshold: number;
  require_human_actions: string[];
  risk_tier: string;
  valid_from: string | null;
  valid_until: string | null;
  version: number;
  payload_hash: string | null;
  created_at: string;
  updated_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
  signatureValid: boolean;
};

export type MandatesResponse = {
  ok: true;
  mandates: MandateItem[];
};

export type AuditCheckpoint = {
  seq: number;
  entryHash: string;
  signature: ReceiptSignature;
  publicKeyFingerprint: string;
  signedAt: string;
};

export type AuditEvent = {
  id: string;
  tenant_id: string;
  seq: number;
  ts: string;
  actor_type: string;
  actor_id: string | null;
  event_type: string;
  action: string | null;
  amount: number | null;
  decision: string | null;
  request_id: string | null;
  agent_id: string | null;
  mandate_id: string | null;
  summary: string;
  data: Record<string, unknown>;
  prev_hash: string;
  entry_hash: string;
  sha3_hash: string | null;
  checkpoint_signature: AuditCheckpoint | null;
  created_at: string;
};

export type AuditResponse = {
  ok: true;
  events: AuditEvent[];
  total: number;
  hasMore: boolean;
  nextBeforeSeq: number | null;
};

export type AuditVerifyResponse = {
  ok: boolean;
  entries: number;
  checkpoints: number;
  errors: string[];
};

export type KillSwitchAgentState = {
  id: string | null;
  agentId: string | null;
  agentName: string;
  name: string;
  kind: string | null;
  active: boolean;
  reason: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

export type KillSwitchResponse = {
  ok: true;
  tenant: {
    active: boolean;
    reason: string | null;
    updatedAt: string | null;
    updatedBy: string | null;
  };
  tenantActive: boolean;
  reason: string | null;
  agents: KillSwitchAgentState[];
};

export type AgentMutationResponse = {
  ok: true;
  agent: {
    id: string;
    name: string;
    status: string;
    api_key_prefix: string;
    api_key_last4: string;
    api_key_expires_at: string | null;
  };
};

export type AgentKeyResponse = AgentMutationResponse & {
  apiKey: string;
  warning: string;
};

export type ToastTone = "info" | "error" | "success";

export type Notify = (message: string, tone?: ToastTone) => void;
