import type { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { authenticateAgentKey } from "@/lib/auth";
import {
  getAuthorizationByRequestId,
  getReceiptById,
} from "@/lib/runtime";
import { getAgentById } from "@/lib/registry";
import {
  applyViewerCookies,
  errorResponse,
  handleRouteError,
  jsonResponse,
  requireViewer,
} from "@/lib/http";
import { checkRateLimit, RATE_LIMITS } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function rateLimited(retryAfterSec: number): NextResponse {
  return errorResponse(
    429,
    "RATE_LIMITED",
    "Too many requests; retry later",
    undefined,
    { "Retry-After": String(retryAfterSec) },
  );
}

type ApprovalRow = {
  id: string;
  agent_id: string;
  authorization_id: string | null;
  request_id: string;
  action: string;
  amount: number | string;
  status: string;
  requested_at: Date | string;
  expires_at: Date | string | null;
  decided_at: Date | string | null;
  decided_by: string | null;
  decision_reason: string | null;
};

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const requestId = url.searchParams.get("request_id")?.trim() ?? "";
    const queryAgentId = url.searchParams.get("agent_id")?.trim() ?? "";

    if (
      !requestId ||
      requestId.length > 128 ||
      !ID_PATTERN.test(requestId)
    ) {
      return errorResponse(
        400,
        "VALIDATION_ERROR",
        "A valid request_id query parameter is required",
      );
    }
    if (
      queryAgentId &&
      (queryAgentId.length > 128 || !ID_PATTERN.test(queryAgentId))
    ) {
      return errorResponse(
        400,
        "VALIDATION_ERROR",
        "agent_id contains unsupported characters",
      );
    }

    let tenantId: string;
    let agentId: string;
    let viewerCookies: ((response: NextResponse) => NextResponse) | null = null;
    let rateLimitKey: string;

    if (request.headers.get("x-agent-key") !== null) {
      const auth = await authenticateAgentKey(
        request.headers.get("x-agent-key") ?? "",
      );
      if (!auth.ok) {
        return errorResponse(auth.status, auth.code, auth.message);
      }
      if (queryAgentId && queryAgentId !== auth.agent.id) {
        return errorResponse(
          403,
          "AGENT_MISMATCH",
          "agent_id does not match the authenticated agent key",
        );
      }
      tenantId = auth.tenant.id;
      agentId = auth.agent.id;
      rateLimitKey = `${tenantId}:${agentId}:authorize-status`;
    } else {
      const viewer = await requireViewer(request);
      viewerCookies = (response) => applyViewerCookies(response, viewer);
      if (!queryAgentId) {
        return viewerCookies(
          errorResponse(
            400,
            "VALIDATION_ERROR",
            "A valid agent_id query parameter is required",
          ),
        );
      }
      const agent = await getAgentById(viewer.tenant.id, queryAgentId);
      if (!agent) {
        return viewerCookies(
          errorResponse(404, "AGENT_NOT_FOUND", "Agent not found in this workspace"),
        );
      }
      tenantId = viewer.tenant.id;
      agentId = agent.id;
      const actorId = viewer.isOwner
        ? "owner"
        : `sandbox:${viewer.sandboxId ?? "visitor"}`;
      rateLimitKey = `${tenantId}:${actorId}:authorize-status`;
    }

    const limit = checkRateLimit(rateLimitKey, RATE_LIMITS.status);
    if (!limit.ok) {
      const response = rateLimited(limit.retryAfterSec);
      return viewerCookies ? viewerCookies(response) : response;
    }

    const authorization = await getAuthorizationByRequestId(
      tenantId,
      agentId,
      requestId,
    );
    if (!authorization) {
      const response = errorResponse(
        404,
        "AUTHORIZATION_NOT_FOUND",
        "Authorization request was not found",
      );
      return viewerCookies ? viewerCookies(response) : response;
    }

    const receipt = authorization.receipt_id
      ? await getReceiptById(tenantId, authorization.receipt_id)
      : null;

    const db = await getDb();
    const approvalRow = await db.one<ApprovalRow>(
      `SELECT id, agent_id, authorization_id, request_id, action, amount,
              status, requested_at, expires_at, decided_at, decided_by,
              decision_reason
       FROM approvals
       WHERE tenant_id = $1
         AND (authorization_id = $2 OR (agent_id = $3 AND request_id = $4))
       ORDER BY requested_at DESC
       LIMIT 1`,
      [tenantId, authorization.id, agentId, requestId],
    );

    const approval = approvalRow
      ? {
          approval_id: approvalRow.id,
          status: approvalRow.status,
          action: approvalRow.action,
          amount: Number(approvalRow.amount),
          requested_at: iso(approvalRow.requested_at),
          expires_at: iso(approvalRow.expires_at),
          decided_at: iso(approvalRow.decided_at),
          decided_by: approvalRow.decided_by,
          decision_reason: approvalRow.decision_reason,
        }
      : null;

    const payload: Record<string, unknown> = {
      ok: true,
      request_id: requestId,
      agent_id: agentId,
      authorization_id: authorization.id,
      decision: authorization.decision,
      proceed: authorization.decision === "ALLOW",
      reasons: authorization.reasons,
      receipt_id: receipt?.receipt_id ?? null,
      approval_id: approval?.approval_id ?? null,
      created_at: authorization.created_at,
    };
    if (receipt) payload.receipt = receipt;
    if (approval) payload.approval = approval;

    const response = jsonResponse(payload);
    return viewerCookies ? viewerCookies(response) : response;
  } catch (error) {
    return handleRouteError(error);
  }
}
