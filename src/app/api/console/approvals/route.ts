import { checkConsoleRateLimit } from "@/lib/console";
import {
  applyViewerCookies,
  errorResponse,
  handleRouteError,
  jsonResponse,
  requireViewer,
} from "@/lib/http";
import { listAgents } from "@/lib/registry";
import { expireStaleApprovals, listApprovals } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "approvals:list", "read");
    if (!limit.ok) {
      return applyViewerCookies(
        errorResponse(
          429,
          "RATE_LIMITED",
          "Too many requests; retry later",
          undefined,
          { "Retry-After": String(limit.retryAfterSec) },
        ),
        viewer,
      );
    }

    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status")?.trim() || "pending";
    if (statusParam !== "pending" && statusParam !== "all") {
      return applyViewerCookies(
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "status must be pending or all",
        ),
        viewer,
      );
    }

    await expireStaleApprovals(viewer.tenant.id);
    const approvals = await listApprovals(viewer.tenant.id, {
      status: statusParam === "pending" ? "pending" : undefined,
      limit: 200,
    });
    const agents = await listAgents(viewer.tenant.id);
    const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));

    const payload = approvals.map((approval) => {
      const rawReasons = approval.payload.reasons;
      return {
        id: approval.id,
        agentId: approval.agent_id,
        agentName: agentNames.get(approval.agent_id) ?? "Unknown agent",
        authorizationId: approval.authorization_id,
        mandateId: approval.mandate_id,
        requestId: approval.request_id,
        action: approval.action,
        amount: approval.amount,
        status: approval.status,
        requestedAt: approval.requested_at,
        expiresAt: approval.expires_at,
        decidedAt: approval.decided_at,
        decidedBy: approval.decided_by,
        decisionReason: approval.decision_reason,
        reasons: Array.isArray(rawReasons) ? rawReasons : [],
        summary:
          typeof approval.payload.description === "string"
            ? approval.payload.description
            : null,
      };
    });

    return applyViewerCookies(
      jsonResponse({ ok: true, approvals: payload }),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
