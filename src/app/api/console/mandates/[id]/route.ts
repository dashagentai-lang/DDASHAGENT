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
  getMandateById,
  updateMandate,
  verifyMandateSignature,
} from "@/lib/registry";
import {
  MandateUpdateSchema,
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
    const limit = checkConsoleRateLimit(viewer, "mandates:update", "write");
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

    const existing = await getMandateById(viewer.tenant.id, id);
    if (!existing) {
      return applyViewerCookies(
        errorResponse(
          404,
          "MANDATE_NOT_FOUND",
          "Mandate not found in this workspace",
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
    const validated = MandateUpdateSchema.safeParse(parsed.value);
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
    if (Object.keys(validated.data).length === 0) {
      return applyViewerCookies(
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "At least one mandate field is required",
        ),
        viewer,
      );
    }

    const updated = await updateMandate(
      viewer.tenant.id,
      id,
      validated.data,
    );
    if (!updated) {
      return applyViewerCookies(
        errorResponse(
          404,
          "MANDATE_NOT_FOUND",
          "Mandate not found in this workspace",
        ),
        viewer,
      );
    }

    const actor = consoleActor(viewer);
    await recordAuditEvent(viewer.tenant.id, {
      actorType: actor.actorType,
      actorId: actor.actorId,
      eventType: "mandate.updated",
      agentId: updated.agent_id,
      mandateId: updated.id,
      summary: `Mandate ${updated.name} updated to v${updated.version}`,
      data: {
        mandateId: updated.id,
        agentId: updated.agent_id,
        version: updated.version,
        fields: Object.keys(validated.data),
      },
    });

    const signatureValid = await verifyMandateSignature(
      updated,
      viewer.tenant.id,
    );
    return applyViewerCookies(
      jsonResponse({ ok: true, mandate: { ...updated, signatureValid } }),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
