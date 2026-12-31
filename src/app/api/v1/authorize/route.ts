import type { NextResponse } from "next/server";
import { authenticateAgentRequest } from "@/lib/auth";
import {
  authorizeRequest,
  getAuthorizationByRequestId,
} from "@/lib/runtime";
import { claimNonce } from "@/lib/nonces";
import {
  applyViewerCookies,
  errorResponse,
  guardSameOrigin,
  handleRouteError,
  jsonResponse,
  readJson,
  requireViewer,
} from "@/lib/http";
import { checkRateLimit, RATE_LIMITS } from "@/lib/ratelimit";
import { getAgentById } from "@/lib/registry";
import {
  AuthorizeRequestSchema,
  formatZodError,
  type AuthorizeRequest,
} from "@/lib/validate";
import type { AuthorizeResult } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function rateLimited(retryAfterSec: number): NextResponse {
  return errorResponse(
    429,
    "RATE_LIMITED",
    "Too many requests; retry later",
    undefined,
    { "Retry-After": String(retryAfterSec) },
  );
}

function buildAuthorizePayload(
  result: AuthorizeResult,
  requestId: string,
  fallbackAgentId?: string | null,
): Record<string, unknown> {
  const approval = result.approval
    ? {
        approval_id: result.approval.id,
        expires_at: result.approval.expires_at,
        status: result.approval.status,
      }
    : result.approvalId
      ? {
          approval_id: result.approvalId,
          expires_at: result.expiresAt ?? null,
        }
      : null;
  const payload: Record<string, unknown> = {
    ok: true,
    decision: result.decision,
    proceed: result.decision === "ALLOW" && result.proceed,
    reasons: result.reasons,
    authorization_id: result.authorizationId,
    request_id: requestId,
    agent_id: result.agentId ?? fallbackAgentId ?? null,
    receipt_id: result.receipt?.receipt_id ?? null,
    approval_id: approval?.approval_id ?? null,
    replayed: Boolean(result.replayed),
  };
  if (result.receipt) payload.receipt = result.receipt;
  if (approval) payload.approval = approval;
  return payload;
}

async function authorizeWithAgent(
  request: Request,
  body: AuthorizeRequest,
  rawBody: unknown,
): Promise<NextResponse> {
  const authResult = await authenticateAgentRequest(request, rawBody);
  if (!authResult.ok) {
    return errorResponse(
      authResult.status,
      authResult.code,
      authResult.message,
    );
  }
  const { agent, tenant } = authResult.auth;

  if (body.agent_id && body.agent_id !== agent.id) {
    return errorResponse(
      403,
      "AGENT_MISMATCH",
      "agent_id does not match the authenticated agent key",
    );
  }

  const limit = checkRateLimit(
    `${tenant.id}:${agent.id}:authorize`,
    RATE_LIMITS.authorize,
  );
  if (!limit.ok) return rateLimited(limit.retryAfterSec);

  const nonce = await claimNonce({
    tenantId: tenant.id,
    agentId: agent.id,
    requestId: body.request_id,
  });

  if (!nonce.claimed) {
    const existing = await getAuthorizationByRequestId(
      tenant.id,
      agent.id,
      body.request_id,
    );
    if (!existing) {
      return errorResponse(
        409,
        "REPLAY_DETECTED",
        "Request ID has already been used",
      );
    }
  }

  const result = await authorizeRequest({
    tenantId: tenant.id,
    agentId: agent.id,
    requestId: body.request_id,
    action: body.action,
    amount: body.amount,
    currency: body.currency ?? "INR",
    rail: body.rail,
    counterparty: body.counterparty,
    description: body.description,
    metadata: body.metadata,
    operator: { actorType: "agent", actorId: agent.id },
  });

  return jsonResponse(buildAuthorizePayload(result, body.request_id, agent.id));
}

async function authorizeWithViewer(
  request: Request,
  body: AuthorizeRequest,
): Promise<NextResponse> {
  const originError = guardSameOrigin(request);
  if (originError) return originError;
  const viewer = await requireViewer(request);
  const respond = (response: NextResponse): NextResponse =>
    applyViewerCookies(response, viewer);

  if (!body.agent_id) {
    return respond(
      errorResponse(400, "VALIDATION_ERROR", "agent_id is required"),
    );
  }

  const agent = await getAgentById(viewer.tenant.id, body.agent_id);
  if (!agent) {
    return respond(
      errorResponse(404, "AGENT_NOT_FOUND", "Agent not found in this workspace"),
    );
  }

  const actorId = viewer.isOwner
    ? "owner"
    : `sandbox:${viewer.sandboxId ?? "visitor"}`;
  const limit = checkRateLimit(
    `${viewer.tenant.id}:${actorId}:authorize`,
    RATE_LIMITS.authorize,
  );
  if (!limit.ok) return respond(rateLimited(limit.retryAfterSec));

  const result = await authorizeRequest({
    tenantId: viewer.tenant.id,
    agentId: agent.id,
    requestId: body.request_id,
    action: body.action,
    amount: body.amount,
    currency: body.currency ?? "INR",
    rail: body.rail,
    counterparty: body.counterparty,
    description: body.description,
    metadata: body.metadata,
    operator: {
      actorType: viewer.isOwner ? "owner" : "operator",
      actorId,
    },
  });

  return respond(
    jsonResponse(buildAuthorizePayload(result, body.request_id, agent.id)),
  );
}

export async function POST(request: Request) {
  try {
    const parsed = await readJson(request);
    if (!parsed.ok) {
      return errorResponse(parsed.status, parsed.code, parsed.message);
    }

    const validated = AuthorizeRequestSchema.safeParse(parsed.value);
    if (!validated.success) {
      return errorResponse(
        400,
        "VALIDATION_ERROR",
        formatZodError(validated.error),
        {
          issues: validated.error.issues.map((issue) => ({
            path: issue.path.map((part) => String(part)).join("."),
            message: issue.message,
          })),
        },
      );
    }

    const body = validated.data;
    if (request.headers.get("x-agent-key") !== null) {
      return await authorizeWithAgent(request, body, parsed.value);
    }
    return await authorizeWithViewer(request, body);
  } catch (error) {
    return handleRouteError(error);
  }
}
