import { recordAuditEvent } from "@/lib/audit";
import { checkConsoleRateLimit, consoleActor } from "@/lib/console";
import {
  applyViewerCookies,
  errorResponse,
  guardSameOrigin,
  handleRouteError,
  jsonResponse,
  readOptionalJson,
  requireViewer,
} from "@/lib/http";
import {
  getMandateById,
  revokeMandate,
  verifyMandateSignature,
} from "@/lib/registry";
import {
  MandateRevokeSchema,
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
    const limit = checkConsoleRateLimit(viewer, "mandates:revoke", "write");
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

    const parsed = await readOptionalJson(request);
    if (!parsed.ok) {
      return applyViewerCookies(
        errorResponse(parsed.status, parsed.code, parsed.message),
        viewer,
      );
    }
    const validated = MandateRevokeSchema.safeParse(parsed.value);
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

    const reason = validated.data.reason ?? "Revoked by operator";
    const revoked = await revokeMandate(viewer.tenant.id, id, reason);
    if (!revoked) {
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
      eventType: "mandate.revoked",
      agentId: revoked.agent_id,
      mandateId: revoked.id,
      decision: "BLOCK",
      summary: `Mandate ${revoked.name} revoked: ${reason}`,
      data: {
        mandateId: revoked.id,
        agentId: revoked.agent_id,
        reason,
        version: revoked.version,
      },
    });

    const signatureValid = await verifyMandateSignature(
      revoked,
      viewer.tenant.id,
    );
    return applyViewerCookies(
      jsonResponse({ ok: true, mandate: { ...revoked, signatureValid } }),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
