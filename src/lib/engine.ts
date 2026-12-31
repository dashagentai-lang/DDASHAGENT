export type Decision = "ALLOW" | "PAUSE" | "BLOCK";
export type RiskTier = "LOW" | "MEDIUM" | "HIGH";

export type Reason = {
  code: string;
  message: string;
};

export type PolicyAgent = {
  id: string;
  status?: string | null;
  name?: string;
  kind?: string;
};

export type PolicyMandate = {
  id: string;
  tenant_id?: string;
  agent_id: string;
  name?: string;
  status?: string | null;
  allowed_actions: string[];
  allowed_rails?: string[] | null;
  per_txn_cap: number;
  daily_cap: number;
  monthly_cap?: number | null;
  approval_threshold?: number | null;
  require_human_actions?: string[] | null;
  risk_tier?: RiskTier;
  valid_from?: string | Date | null;
  valid_until?: string | Date | null;
  version?: number;
};

export type KillSwitchState = {
  tenantActive: boolean;
  agentActive: boolean;
  reasons?: string[];
};

export type ApprovalContext = {
  id: string;
  status: string;
  action: string;
  amount: number;
  expiresAt?: string | Date | null;
};

export type PolicyContext = {
  now: Date | string | number;
  todaySpent: number;
  todayCount: number;
  monthSpent?: number;
  approval?: ApprovalContext | null;
};

export type PolicyRequest = {
  agentId?: string;
  agent_id?: string;
  action: string;
  amount: number;
  rail?: string | null;
  currency?: string;
  requestId?: string;
  request_id?: string;
};

export type EvaluateAuthorizationInput = {
  agent?: PolicyAgent | null;
  mandate?: PolicyMandate | null;
  killSwitches?: KillSwitchState | null;
  context: PolicyContext;
};

export type PolicyResult = {
  decision: Decision;
  reasons: Reason[];
  riskTier: RiskTier;
  policyVersion: number;
  requiresApproval: boolean;
};

export type ActionCatalogEntry = {
  action: string;
  label: string;
  description: string;
  risk: RiskTier;
};

export const ACTION_CATALOG: ActionCatalogEntry[] = [
  {
    action: "issue_refund",
    label: "Issue refund",
    description: "Credit funds back to a customer account for a disputed or failed transaction.",
    risk: "HIGH",
  },
  {
    action: "payout",
    label: "Payout",
    description: "Send settlement funds to a merchant, borrower, or beneficiary account.",
    risk: "HIGH",
  },
  {
    action: "disburse_loan",
    label: "Disburse loan",
    description: "Release approved loan proceeds to a borrower's bank account.",
    risk: "HIGH",
  },
  {
    action: "kyc_override",
    label: "KYC override",
    description: "Override an identity or verification outcome for a customer record.",
    risk: "HIGH",
  },
  {
    action: "change_credit_limit",
    label: "Change credit limit",
    description: "Adjust an existing customer's sanctioned credit limit.",
    risk: "HIGH",
  },
  {
    action: "credit_limit_change",
    label: "Credit limit change",
    description: "Modify a customer's credit limit based on underwriting review.",
    risk: "HIGH",
  },
  {
    action: "credit_limit_increase",
    label: "Credit limit increase",
    description: "Raise a customer's sanctioned credit limit.",
    risk: "HIGH",
  },
  {
    action: "update_bank_account",
    label: "Update bank account",
    description: "Change the bank account linked to a customer for payouts or collections.",
    risk: "HIGH",
  },
  {
    action: "send_collections_message",
    label: "Send collections message",
    description: "Contact a borrower through SMS, WhatsApp, or voice regarding dues.",
    risk: "MEDIUM",
  },
  {
    action: "close_account",
    label: "Close account",
    description: "Permanently close a customer account or wallet.",
    risk: "HIGH",
  },
  {
    action: "write_off",
    label: "Write off",
    description: "Record a loan or receivable as unrecoverable.",
    risk: "HIGH",
  },
  {
    action: "settle_account",
    label: "Settle account",
    description: "Accept a negotiated settlement for outstanding dues.",
    risk: "MEDIUM",
  },
  {
    action: "verify_identity",
    label: "Verify identity",
    description: "Run identity verification checks against customer-provided evidence.",
    risk: "MEDIUM",
  },
  {
    action: "request_document",
    label: "Request document",
    description: "Ask a customer for a fresh KYC or proof document.",
    risk: "LOW",
  },
  {
    action: "update_customer_profile",
    label: "Update customer profile",
    description: "Modify customer contact or demographic profile details.",
    risk: "MEDIUM",
  },
  {
    action: "payment_reminder",
    label: "Payment reminder",
    description: "Send a reminder for an upcoming or overdue payment.",
    risk: "LOW",
  },
];

const ACTION_INDEX = new Map(ACTION_CATALOG.map((entry) => [entry.action, entry]));

const SENSITIVE_ACTIONS = new Set<string>([
  "issue_refund",
  "refund",
  "payout",
  "disburse_loan",
  "kyc_override",
  "change_credit_limit",
  "credit_limit_change",
  "credit_limit_increase",
  "update_bank_account",
  "send_collections_message",
  "close_account",
  "write_off",
]);

export function isActionSensitive(action: string): boolean {
  if (SENSITIVE_ACTIONS.has(action)) return true;
  const entry = ACTION_INDEX.get(action);
  return entry?.risk === "HIGH";
}

function toMillis(value: string | Date | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function evaluateAuthorization(
  request: PolicyRequest,
  input: EvaluateAuthorizationInput,
): PolicyResult {
  const { agent, mandate, killSwitches, context } = input;
  const nowMs = toMillis(context.now) ?? Date.now();
  const blocks: Reason[] = [];
  const agentId = request.agentId ?? request.agent_id ?? agent?.id ?? null;

  if (killSwitches?.tenantActive || killSwitches?.agentActive) {
    const scope = killSwitches.tenantActive
      ? killSwitches.agentActive
        ? "tenant and agent"
        : "tenant"
      : "agent";
    const extra = (killSwitches.reasons ?? []).filter(Boolean).join("; ");
    blocks.push({
      code: "KILL_SWITCH_ACTIVE",
      message: extra
        ? `Kill switch is active for ${scope}: ${extra}`
        : `Kill switch is active for ${scope}`,
    });
  }

  if (!agent || agent.status !== "active") {
    blocks.push({
      code: "AGENT_INACTIVE",
      message: !agent
        ? "Agent was not found"
        : `Agent status is ${agent.status ?? "unknown"}, not active`,
    });
  }

  if (!mandate) {
    blocks.push({
      code: "NO_MANDATE",
      message: "No mandate is available for this agent",
    });
  } else {
    if (mandate.status === "expired") {
      blocks.push({
        code: "MANDATE_EXPIRED",
        message: "Mandate is expired",
      });
    } else if (mandate.status !== "active") {
      blocks.push({
        code: "MANDATE_INACTIVE",
        message: `Mandate status is ${mandate.status ?? "unknown"}, not active`,
      });
    }

    const validFrom = toMillis(mandate.valid_from);
    if (validFrom !== null && validFrom > nowMs) {
      blocks.push({
        code: "MANDATE_NOT_YET_VALID",
        message: "Mandate is not valid yet",
      });
    }

    const validUntil = toMillis(mandate.valid_until);
    if (validUntil !== null && validUntil <= nowMs) {
      if (!blocks.some((reason) => reason.code === "MANDATE_EXPIRED")) {
        blocks.push({
          code: "MANDATE_EXPIRED",
          message: "Mandate validity period has ended",
        });
      }
    }

    if (agentId && mandate.agent_id !== agentId) {
      blocks.push({
        code: "MANDATE_AGENT_MISMATCH",
        message: "Mandate does not belong to the requesting agent",
      });
    }

    const allowedActions = mandate.allowed_actions ?? [];
    if (!allowedActions.includes(request.action)) {
      blocks.push({
        code: "ACTION_NOT_ALLOWED",
        message: `Action ${request.action} is not allowed by the mandate`,
      });
    }

    const allowedRails = mandate.allowed_rails ?? [];
    if (
      request.rail &&
      allowedRails.length > 0 &&
      !allowedRails.includes(request.rail)
    ) {
      blocks.push({
        code: "RAIL_NOT_ALLOWED",
        message: `Rail ${request.rail} is not allowed by the mandate`,
      });
    }

    const amount = request.amount;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
      blocks.push({
        code: "INVALID_AMOUNT",
        message: "Amount must be a finite non-negative number",
      });
    }

    if (typeof amount === "number" && Number.isFinite(amount)) {
      if (amount > mandate.per_txn_cap) {
        blocks.push({
          code: "PER_TXN_CAP_EXCEEDED",
          message: `Amount ${amount} exceeds per-transaction cap ${mandate.per_txn_cap}`,
        });
      }

      const todaySpent = Number(context.todaySpent ?? 0);
      if (todaySpent + amount > mandate.daily_cap) {
        const remaining = Math.max(0, mandate.daily_cap - todaySpent);
        blocks.push({
          code: "DAILY_CAP_EXCEEDED",
          message: `Daily cap ${mandate.daily_cap} exceeded; remaining headroom is ${remaining}`,
        });
      }

      if (
        mandate.monthly_cap !== null &&
        mandate.monthly_cap !== undefined &&
        Number.isFinite(mandate.monthly_cap)
      ) {
        const monthSpent = Number(context.monthSpent ?? 0);
        if (monthSpent + amount > mandate.monthly_cap) {
          const remaining = Math.max(0, mandate.monthly_cap - monthSpent);
          blocks.push({
            code: "MONTHLY_CAP_EXCEEDED",
            message: `Monthly cap ${mandate.monthly_cap} exceeded; remaining headroom is ${remaining}`,
          });
        }
      }
    }
  }

  let approvalRequired = false;
  let approvalSatisfied = false;
  if (mandate) {
    const requireHumanActions = mandate.require_human_actions ?? [];
    const actionRequiresHuman = requireHumanActions.includes(request.action);
    const threshold = mandate.approval_threshold;
    const thresholdRequiresHuman =
      threshold !== null &&
      threshold !== undefined &&
      Number.isFinite(threshold) &&
      request.amount > threshold &&
      request.amount > 0;
    approvalRequired = actionRequiresHuman || thresholdRequiresHuman;

    const approval = context.approval;
    if (approval && approval.status === "approved") {
      const expiresAt = toMillis(approval.expiresAt);
      const notExpired = expiresAt === null || expiresAt > nowMs;
      if (
        notExpired &&
        approval.action === request.action &&
        Number(approval.amount) === Number(request.amount)
      ) {
        approvalSatisfied = true;
      }
    }
  }

  const riskTier: RiskTier = mandate?.risk_tier ?? "LOW";
  const policyVersion = mandate?.version ?? 1;

  if (blocks.length > 0) {
    return {
      decision: "BLOCK",
      reasons: blocks,
      riskTier,
      policyVersion,
      requiresApproval: approvalRequired && !approvalSatisfied,
    };
  }

  if (approvalRequired && !approvalSatisfied) {
    return {
      decision: "PAUSE",
      reasons: [
        {
          code: "HUMAN_APPROVAL_REQUIRED",
          message: `Human approval is required for ${request.action} at amount ${request.amount}`,
        },
      ],
      riskTier,
      policyVersion,
      requiresApproval: true,
    };
  }

  if (approvalSatisfied) {
    return {
      decision: "ALLOW",
      reasons: [
        {
          code: "HUMAN_APPROVED",
          message: `Human approval ${context.approval?.id ?? ""} satisfied for ${request.action}`.trim(),
        },
      ],
      riskTier,
      policyVersion,
      requiresApproval: false,
    };
  }

  return {
    decision: "ALLOW",
    reasons: [
      {
        code: "POLICY_ALLOWED",
        message: "Request is within the mandate policy",
      },
    ],
    riskTier,
    policyVersion,
    requiresApproval: false,
  };
}
