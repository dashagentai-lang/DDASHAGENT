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
import { createAgent, listAgents } from "@/lib/registry";
import {
  AgentInputSchema,
  formatZodError,
} from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "agents:list", "read");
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
    const agents = await listAgents(viewer.tenant.id);
    return applyViewerCookies(
      jsonResponse({ ok: true, agents }),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const originError = guardSameOrigin(request);
    if (originError) return originError;
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "agents:create", "write");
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

    const parsed = await readJson(request);
    if (!parsed.ok) {
      return applyViewerCookies(
        errorResponse(parsed.status, parsed.code, parsed.message),
        viewer,
      );
    }
    const validated = AgentInputSchema.safeParse(parsed.value);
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

    let created: Awaited<ReturnType<typeof createAgent>>;
    try {
      created = await createAgent(viewer.tenant.id, validated.data);
    } catch (error) {
      return applyViewerCookies(
        errorResponse(
          400,
          "REGISTRY_ERROR",
          error instanceof Error ? error.message : "Failed to create agent",
        ),
        viewer,
      );
    }

    const actor = consoleActor(viewer);
    await recordAuditEvent(viewer.tenant.id, {
      actorType: actor.actorType,
      actorId: actor.actorId,
      eventType: "agent.created",
      agentId: created.agent.id,
      summary: `Agent ${created.agent.name} registered`,
      data: {
        agentId: created.agent.id,
        name: created.agent.name,
        kind: created.agent.kind,
        keyPrefix: created.agent.api_key_prefix,
        keyLast4: created.agent.api_key_last4,
        expiresAt: created.agent.api_key_expires_at,
      },
    });

    return applyViewerCookies(
      jsonResponse(
        {
          ok: true,
          agent: created.agent,
          apiKey: created.apiKey,
          warning:
            "Store this API key now. It is shown once and cannot be retrieved later.",
        },
        { status: 201 },
      ),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
