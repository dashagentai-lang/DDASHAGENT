import { recordAuditEvent } from "@/lib/audit";
import { checkConsoleRateLimit, consoleActor } from "@/lib/console";
import {
  applyViewerCookies,
  errorResponse,
  guardSameOrigin,
  handleRouteError,
  jsonResponse,
  readJson,
  requireViewer,
} from "@/lib/http";
import {
  getAgentById,
  updateAgentRequestSignature,
} from "@/lib/registry";
import {
  AgentSigningKeyInputSchema,
  formatZodError,
} from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  try {
    const originError = guardSameOrigin(request);
    if (originError) return originError;
    const { id } = await context.params;
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "agents:signing-key", "write");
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

    const parsed = await readJson(request);
    if (!parsed.ok) {
      return applyViewerCookies(
        errorResponse(parsed.status, parsed.code, parsed.message),
        viewer,
      );
    }
    const validated = AgentSigningKeyInputSchema.safeParse(parsed.value);
    if (!validated.success) {
      return applyViewerCookies(
        errorResponse(400, "VALIDATION_ERROR", formatZodError(validated.error), {
          issues: validated.error.issues.map((issue) => ({
            path: issue.path.map((part) => String(part)).join("."),
            message: issue.message,
          })),
        }),
        viewer,
      );
    }
    const body = validated.data;
    if (body.required === undefined && body.public_key === undefined) {
      return applyViewerCookies(
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "Provide required and/or public_key",
        ),
        viewer,
      );
    }

    let agent;
    try {
      agent = await updateAgentRequestSignature(viewer.tenant.id, id, {
        required: body.required ?? existing.request_signature_required,
        ...(body.public_key !== undefined
          ? { publicKey: body.public_key }
          : {}),
      });
    } catch (error) {
      return applyViewerCookies(
        errorResponse(
          400,
          "VALIDATION_ERROR",
          error instanceof Error ? error.message : "Invalid signing key",
        ),
        viewer,
      );
    }
    if (!agent) {
      return applyViewerCookies(
        errorResponse(404, "AGENT_NOT_FOUND", "Agent not found in this workspace"),
        viewer,
      );
    }

    const actor = consoleActor(viewer);
    await recordAuditEvent(viewer.tenant.id, {
      actorType: actor.actorType,
      actorId: actor.actorId,
      eventType: "agent.signing_key_updated",
      agentId: id,
      summary: `Request signing configuration updated for ${agent.name}`,
      data: {
        agentId: id,
        required: agent.request_signature_required,
        hasPublicKey: Boolean(agent.request_signing_public_key),
      },
    });

    return applyViewerCookies(
      jsonResponse({ ok: true, agent }),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
