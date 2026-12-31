import type { NextResponse } from "next/server";
import { authenticateAgentKey, verifyGatewayKey } from "@/lib/auth";
import { verifyReceipt } from "@/lib/runtime";
import {
  applyViewerCookies,
  errorResponse,
  getClientIp,
  guardSameOrigin,
  handleRouteError,
  jsonResponse,
  readJson,
  requireViewer,
} from "@/lib/http";
import { checkRateLimit, RATE_LIMITS } from "@/lib/ratelimit";
import {
  VerifyReceiptBodySchema,
  formatZodError,
} from "@/lib/validate";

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

export async function POST(request: Request) {
  try {
    const parsed = await readJson(request);
    if (!parsed.ok) {
      return errorResponse(parsed.status, parsed.code, parsed.message);
    }
    const validated = VerifyReceiptBodySchema.safeParse(parsed.value);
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

    let rateLimitKey: string;
    let authTenantId: string | null = null;
    let viewerCookies: ((response: NextResponse) => NextResponse) | null = null;

    if (request.headers.get("x-agent-key") !== null) {
      const auth = await authenticateAgentKey(
        request.headers.get("x-agent-key") ?? "",
      );
      if (!auth.ok) {
        return errorResponse(auth.status, auth.code, auth.message);
      }
      authTenantId = auth.tenant.id;
      rateLimitKey = `${auth.tenant.id}:${auth.agent.id}:verify-receipt`;
    } else if (request.headers.get("x-gateway-key") !== null) {
      if (!verifyGatewayKey(request.headers.get("x-gateway-key"))) {
        return errorResponse(
          401,
          "INVALID_GATEWAY_KEY",
          "Gateway key is invalid or not configured",
        );
      }
      rateLimitKey = `gateway:${getClientIp(request)}:verify-receipt`;
    } else {
      const originError = guardSameOrigin(request);
      if (originError) return originError;
      const viewer = await requireViewer(request);
      viewerCookies = (response) => applyViewerCookies(response, viewer);
      authTenantId = viewer.tenant.id;
      const actorId = viewer.isOwner
        ? "owner"
        : `sandbox:${viewer.sandboxId ?? "visitor"}`;
      rateLimitKey = `${viewer.tenant.id}:${actorId}:verify-receipt`;
    }

    if (
      authTenantId &&
      body.tenant_id !== undefined &&
      body.tenant_id !== authTenantId
    ) {
      return viewerCookies
        ? viewerCookies(
            errorResponse(404, "RECEIPT_NOT_FOUND", "Receipt not found"),
          )
        : errorResponse(404, "RECEIPT_NOT_FOUND", "Receipt not found");
    }

    const limit = checkRateLimit(rateLimitKey, RATE_LIMITS.verifyReceipt);
    if (!limit.ok) {
      const response = rateLimited(limit.retryAfterSec);
      return viewerCookies ? viewerCookies(response) : response;
    }

    const result = await verifyReceipt({
      receipt_id: body.receipt_id,
      action: body.action,
      amount: body.amount,
      tenant_id: authTenantId ?? body.tenant_id,
    });

    let response: NextResponse;
    if (
      !result.ok &&
      (result.reason === "not_found" ||
        (result.reason === "tenant_mismatch" && authTenantId !== null))
    ) {
      response = errorResponse(404, "RECEIPT_NOT_FOUND", "Receipt not found");
    } else {
      const payload: Record<string, unknown> = {
        ok: true,
        valid: result.valid,
        receipt_id: result.receipt_id ?? body.receipt_id,
      };
      if (result.reason !== undefined) payload.reason = result.reason;
      if (result.action !== undefined) payload.action = result.action;
      if (result.amount !== undefined) payload.amount = result.amount;
      if (result.currency !== undefined) payload.currency = result.currency;
      if (result.expires_at !== undefined) payload.expires_at = result.expires_at;
      if (result.issued_at !== undefined) payload.issued_at = result.issued_at;
      if (result.tenant_id !== undefined) payload.tenant_id = result.tenant_id;
      response = jsonResponse(payload);
    }
    return viewerCookies ? viewerCookies(response) : response;
  } catch (error) {
    return handleRouteError(error);
  }
}
