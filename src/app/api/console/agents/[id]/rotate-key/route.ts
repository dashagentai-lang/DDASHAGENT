import { recordAuditEvent } from "@/lib/audit";
import { checkConsoleRateLimit, consoleActor } from "@/lib/console";
import {
  applyViewerCookies,
  errorResponse,
  guardSameOrigin,
  handleRouteError,
  jsonResponse,
  requireViewer,
} from "@/lib/http";
import { getAgentById, rotateAgentKey } from "@/lib/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  try {
    const originError = guardSameOrigin(request);
    if (originError) return originError;
    const { id } = await context.params;
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "agents:rotate-key", "write");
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

    const existing = await getAgentById(viewer.tenant.id, id);
    if (!existing) {
      return applyViewerCookies(
        errorResponse(404, "AGENT_NOT_FOUND", "Agent not found in this workspace"),
        viewer,
      );
    }

    const rotated = await rotateAgentKey(viewer.tenant.id, id);
    if (!rotated) {
      return applyViewerCookies(
        errorResponse(404, "AGENT_NOT_FOUND", "Agent not found in this workspace"),
        viewer,
      );
    }

    const actor = consoleActor(viewer);
    await recordAuditEvent(viewer.tenant.id, {
      actorType: actor.actorType,
      actorId: actor.actorId,
      eventType: "agent.key_rotated",
      agentId: id,
      summary: `API key rotated for ${rotated.agent.name}`,
      data: {
        agentId: id,
        keyPrefix: rotated.agent.api_key_prefix,
        keyLast4: rotated.agent.api_key_last4,
        expiresAt: rotated.agent.api_key_expires_at,
        rotatedAt: rotated.agent.api_key_rotated_at,
      },
    });

    return applyViewerCookies(
      jsonResponse({
        ok: true,
        agent: rotated.agent,
        apiKey: rotated.apiKey,
        warning:
          "Store this API key now. The previous key is invalidated immediately and the new key is shown once.",
      }),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
