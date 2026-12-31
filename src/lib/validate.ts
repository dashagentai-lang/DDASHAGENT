import { z } from "zod";

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const ACTION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@ -]*$/;
const RAIL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/ -]*$/;

export const MAX_AMOUNT_INR = 10_000_000;

function idString(label: string): z.ZodString {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(128, `${label} must be at most 128 characters`)
    .regex(ID_PATTERN, `${label} contains unsupported characters`);
}

function safeActionString(): z.ZodString {
  return z
    .string()
    .trim()
    .min(2, "action must be at least 2 characters")
    .max(80, "action must be at most 80 characters")
    .regex(ACTION_PATTERN, "action contains unsupported characters");
}

function safeRailString(): z.ZodString {
  return z
    .string()
    .trim()
    .min(1, "rail must not be empty")
    .max(64, "rail must be at most 64 characters")
    .regex(RAIL_PATTERN, "rail contains unsupported characters");
}

function isoDateTime(label: string): z.ZodString {
  return z
    .string()
    .trim()
    .min(1, `${label} must not be empty`)
    .refine((value) => !Number.isNaN(Date.parse(value)), {
      message: `${label} must be a valid ISO-8601 date-time`,
    });
}

function amountInr(): z.ZodNumber {
  return z
    .number()
    .int("amount must be an integer number of rupees")
    .min(0, "amount must be non-negative")
    .max(MAX_AMOUNT_INR, `amount must be at most ${MAX_AMOUNT_INR} INR`);
}

const metadataSchema = z
  .record(z.string().min(1).max(64), z.unknown())
  .refine((value) => Object.keys(value).length <= 32, {
    message: "metadata may contain at most 32 keys",
  })
  .refine(
    (value) => {
      try {
        return JSON.stringify(value).length <= 4096;
      } catch {
        return false;
      }
    },
    { message: "metadata must be JSON-serializable and at most 4096 bytes" },
  );

export const AuthorizeRequestSchema = z
  .object({
    agent_id: idString("agent_id").optional(),
    request_id: z
      .string()
      .trim()
      .min(8, "request_id must be at least 8 characters")
      .max(128, "request_id must be at most 128 characters")
      .regex(ID_PATTERN, "request_id contains unsupported characters"),
    action: safeActionString(),
    amount: amountInr(),
    currency: z.literal("INR").default("INR"),
    rail: safeRailString().optional(),
    counterparty: z
      .string()
      .trim()
      .min(1)
      .max(200, "counterparty must be at most 200 characters")
      .optional(),
    metadata: metadataSchema.optional(),
    description: z
      .string()
      .trim()
      .max(500, "description must be at most 500 characters")
      .optional(),
  })
  .strict();

export type AuthorizeRequest = z.infer<typeof AuthorizeRequestSchema>;

export const OwnerLoginSchema = z
  .object({
    secret: z
      .string()
      .min(1, "secret is required")
      .max(512, "secret is too long"),
  })
  .strict();

export type OwnerLoginInput = z.infer<typeof OwnerLoginSchema>;

const agentKindSchema = z
  .string()
  .trim()
  .min(2, "kind must be at least 2 characters")
  .max(40, "kind must be at most 40 characters")
  .regex(ID_PATTERN, "kind contains unsupported characters");

const scopeSchema = z
  .string()
  .trim()
  .min(1, "scope must not be empty")
  .max(80, "scope must be at most 80 characters")
  .regex(ACTION_PATTERN, "scope contains unsupported characters");

export const AgentInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "name is required")
      .max(80, "name must be at most 80 characters"),
    kind: agentKindSchema,
    description: z
      .string()
      .trim()
      .max(1000, "description must be at most 1000 characters")
      .optional(),
    scopes: z
      .array(scopeSchema)
      .max(50, "at most 50 scopes are allowed")
      .optional(),
  })
  .strict();

export type AgentInput = z.infer<typeof AgentInputSchema>;

export const MandateStatusSchema = z.enum([
  "active",
  "revoked",
  "expired",
]);
export type MandateStatus = z.infer<typeof MandateStatusSchema>;

export const RiskTierSchema = z.enum(["LOW", "MEDIUM", "HIGH"]);
export type RiskTier = z.infer<typeof RiskTierSchema>;

function capSchema(label: string): z.ZodNumber {
  return z
    .number()
    .int(`${label} must be an integer`)
    .min(0, `${label} must be non-negative`);
}

export const MandateInputSchema = z
  .object({
    agent_id: idString("agent_id"),
    name: z
      .string()
      .trim()
      .min(1, "name is required")
      .max(120, "name must be at most 120 characters"),
    allowed_actions: z
      .array(safeActionString())
      .min(1, "at least one allowed action is required")
      .max(100, "at most 100 allowed actions are allowed"),
    allowed_rails: z
      .array(safeRailString())
      .max(32, "at most 32 allowed rails are allowed")
      .optional(),
    per_txn_cap: capSchema("per_txn_cap"),
    daily_cap: capSchema("daily_cap"),
    monthly_cap: capSchema("monthly_cap").nullable().optional(),
    approval_threshold: capSchema("approval_threshold"),
    require_human_actions: z
      .array(safeActionString())
      .max(100, "at most 100 human-approval actions are allowed")
      .default([]),
    valid_from: isoDateTime("valid_from").optional(),
    valid_until: isoDateTime("valid_until").optional(),
    status: MandateStatusSchema.default("active"),
    risk_tier: RiskTierSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.valid_from &&
      value.valid_until &&
      Date.parse(value.valid_until) <= Date.parse(value.valid_from)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["valid_until"],
        message: "valid_until must be after valid_from",
      });
    }
  });

export type MandateInput = z.infer<typeof MandateInputSchema>;

export const DEMO_ACTIONS = [
  "issue_refund",
  "payout",
  "disburse_loan",
  "kyc_override",
  "change_credit_limit",
  "update_bank_account",
  "send_collections_message",
  "close_account",
  "credit_limit_increase",
  "read_account",
  "create_customer",
  "verify_document",
] as const;

export const SENSITIVE_ACTIONS = [
  "issue_refund",
  "payout",
  "disburse_loan",
  "kyc_override",
  "change_credit_limit",
  "update_bank_account",
  "send_collections_message",
  "close_account",
  "credit_limit_increase",
] as const;

export type SensitiveAction = (typeof SENSITIVE_ACTIONS)[number];

export const DecisionActionSchema = z.enum(DEMO_ACTIONS);
export type DecisionAction = z.infer<typeof DecisionActionSchema>;

export const DecisionActionInputSchema = safeActionString();

export const ApprovalDecisionSchema = z
  .object({
    approval_id: idString("approval_id"),
    decision: z.enum(["approve", "deny"]),
    reason: z
      .string()
      .trim()
      .max(500, "reason must be at most 500 characters")
      .optional(),
    operator: z
      .string()
      .trim()
      .min(1, "operator must not be empty")
      .max(120, "operator must be at most 120 characters")
      .optional(),
  })
  .strict();

export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;

export const KillSwitchInputSchema = z
  .object({
    active: z.boolean(),
    scope: z.enum(["tenant", "agent"]),
    agent_id: idString("agent_id").optional(),
    reason: z
      .string()
      .trim()
      .max(500, "reason must be at most 500 characters")
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.scope === "agent" && !value.agent_id) {
      ctx.addIssue({
        code: "custom",
        path: ["agent_id"],
        message: "agent_id is required when scope is agent",
      });
    }
  });

export type KillSwitchInput = z.infer<typeof KillSwitchInputSchema>;

export const RotateKeyInputSchema = z
  .object({
    tenant_id: idString("tenant_id").optional(),
    agent_id: idString("agent_id").optional(),
    scope: z.enum(["tenant", "agent"]).optional(),
    reason: z
      .string()
      .trim()
      .max(500, "reason must be at most 500 characters")
      .optional(),
  })
  .strict();

export type RotateKeyInput = z.infer<typeof RotateKeyInputSchema>;

export const ReceiptVerifyRequestSchema = z
  .object({
    receipt: z.union([z.string().trim().min(1), z.record(z.string(), z.unknown())]),
    action: safeActionString().optional(),
    amount: amountInr().optional(),
  })
  .strict();

export type ReceiptVerifyRequest = z.infer<typeof ReceiptVerifyRequestSchema>;


export const VerifyReceiptBodySchema = z
  .object({
    receipt_id: idString("receipt_id"),
    action: safeActionString().optional(),
    amount: amountInr().optional(),
    tenant_id: idString("tenant_id").optional(),
  })
  .strict();

export type VerifyReceiptBody = z.infer<typeof VerifyReceiptBodySchema>;

export const AgentUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "name is required")
      .max(80, "name must be at most 80 characters")
      .optional(),
    kind: agentKindSchema.optional(),
    description: z
      .string()
      .trim()
      .max(1000, "description must be at most 1000 characters")
      .nullable()
      .optional(),
    status: z.enum(["active", "paused", "revoked"]).optional(),
    request_signature_required: z.boolean().optional(),
    request_signing_public_key: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .nullable()
      .optional(),
  })
  .strict();

export type AgentUpdate = z.infer<typeof AgentUpdateSchema>;

export const AgentSigningKeyInputSchema = z
  .object({
    required: z.boolean().optional(),
    public_key: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .strict();

export type AgentSigningKeyInput = z.infer<typeof AgentSigningKeyInputSchema>;

export const MandateUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "name is required")
      .max(120, "name must be at most 120 characters")
      .optional(),
    allowed_actions: z
      .array(safeActionString())
      .min(1, "at least one allowed action is required")
      .max(100, "at most 100 allowed actions are allowed")
      .optional(),
    allowed_rails: z
      .array(safeRailString())
      .max(32, "at most 32 allowed rails are allowed")
      .optional(),
    per_txn_cap: capSchema("per_txn_cap").optional(),
    daily_cap: capSchema("daily_cap").optional(),
    monthly_cap: capSchema("monthly_cap").nullable().optional(),
    approval_threshold: capSchema("approval_threshold").optional(),
    require_human_actions: z
      .array(safeActionString())
      .max(100, "at most 100 human-approval actions are allowed")
      .optional(),
    valid_from: isoDateTime("valid_from").optional(),
    valid_until: isoDateTime("valid_until").optional(),
    status: MandateStatusSchema.optional(),
    risk_tier: RiskTierSchema.optional(),
  })
  .strict();

export type MandateUpdate = z.infer<typeof MandateUpdateSchema>;

export const MandateRevokeSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(500, "reason must be at most 500 characters")
      .optional(),
  })
  .strict();

export type MandateRevoke = z.infer<typeof MandateRevokeSchema>;

export const ApprovalDecisionBodySchema = z
  .object({
    decision: z.enum(["approve", "deny"]),
    reason: z
      .string()
      .trim()
      .max(500, "reason must be at most 500 characters")
      .optional(),
  })
  .strict();

export type ApprovalDecisionBody = z.infer<typeof ApprovalDecisionBodySchema>;

export class ValidationError extends Error {
  readonly issues: z.core.$ZodIssue[];

  constructor(message: string, issues: z.core.$ZodIssue[]) {
    super(message);
    this.name = "ValidationError";
    this.issues = issues;
  }
}

export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length
        ? issue.path.map((part) => String(part)).join(".")
        : "(root)";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

export function parseOrThrow<S extends z.ZodType>(
  schema: S,
  input: unknown,
): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const message = formatZodError(result.error);
    throw new ValidationError(message, result.error.issues);
  }
  return result.data;
}
