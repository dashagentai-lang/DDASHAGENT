import { recordAuditEvent } from "@/lib/audit";
import { checkConsoleRateLimit, consoleActor } from "@/lib/console";
import { getDb } from "@/lib/db";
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
  setAgentStatus,
  updateAgentRequestSignature,
} from "@/lib/registry";
import {
  AgentUpdateSchema,
  formatZodError,
} from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const originError = guardSameOrigin(request);
    if (originError) return originError;
    const { id } = await context.params;
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "agents:update", "write");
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
    const validated = AgentUpdateSchema.safeParse(parsed.value);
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
    if (Object.keys(body).length === 0) {
      return applyViewerCookies(
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "At least one agent field is required",
        ),
        viewer,
      );
    }

    const hasSignaturePatch =
      body.request_signature_required !== undefined ||
      body.request_signing_public_key !== undefined;
    if (hasSignaturePatch) {
      try {
        await updateAgentRequestSignature(viewer.tenant.id, id, {
          required:
            body.request_signature_required ??
            existing.request_signature_required,
          ...(body.request_signing_public_key !== undefined
            ? { publicKey: body.request_signing_public_key }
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
    }

    if (body.status !== undefined) {
      await setAgentStatus(viewer.tenant.id, id, body.status);
    }

    const profileUpdates: string[] = [];
    const profileParams: unknown[] = [viewer.tenant.id, id];
    if (body.name !== undefined) {
      profileParams.push(body.name);
      profileUpdates.push(`name = $${profileParams.length}`);
    }
    if (body.kind !== undefined) {
      profileParams.push(body.kind);
      profileUpdates.push(`kind = $${profileParams.length}`);
    }
    if (body.description !== undefined) {
      profileParams.push(body.description);
      profileUpdates.push(`description = $${profileParams.length}`);
    }
    if (profileUpdates.length > 0) {
      const db = await getDb();
      await db.query(
        `UPDATE agents SET ${profileUpdates.join(", ")}, updated_at = NOW()
         WHERE tenant_id = $1 AND id = $2`,
        profileParams,
      );
    }

    const agent = await getAgentById(viewer.tenant.id, id);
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
      eventType: "agent.updated",
      agentId: id,
      summary: `Agent ${agent.name} updated`,
      data: {
        agentId: id,
        fields: Object.keys(body),
        status: agent.status,
        requestSignatureRequired: agent.request_signature_required,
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
