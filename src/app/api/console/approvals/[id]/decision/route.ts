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
import { decideApproval } from "@/lib/runtime";
import {
  ApprovalDecisionBodySchema,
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
    const limit = checkConsoleRateLimit(viewer, "approvals:decision", "write");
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
    const validated = ApprovalDecisionBodySchema.safeParse(parsed.value);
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

    const actor = consoleActor(viewer);
    const result = await decideApproval({
      tenantId: viewer.tenant.id,
      approvalId: id,
      decision: validated.data.decision,
      reason: validated.data.reason,
      operator: {
        actorType: actor.actorType,
        actorId: actor.actorId,
      },
    });

    if (!result.ok) {
      if (result.error === "not_found") {
        return applyViewerCookies(
          errorResponse(
            404,
            "APPROVAL_NOT_FOUND",
            "Approval not found in this workspace",
          ),
          viewer,
        );
      }
      if (result.error === "not_pending") {
        return applyViewerCookies(
          errorResponse(
            409,
            "APPROVAL_NOT_PENDING",
            "Approval is no longer pending",
            {
              approvalId: id,
              status: result.status ?? result.approval?.status ?? null,
              approval: result.approval ?? null,
            },
          ),
          viewer,
        );
      }
      if (result.error === "expired") {
        return applyViewerCookies(
          errorResponse(
            409,
            "APPROVAL_EXPIRED",
            "Approval request expired before a decision",
            {
              approvalId: id,
              reasons: result.reasons ?? [],
              approval: result.approval ?? null,
              authorization: result.authorization ?? null,
            },
          ),
          viewer,
        );
      }
      return applyViewerCookies(
        errorResponse(
          409,
          "APPROVAL_RECHECK_FAILED",
          "Approval could not be completed because policy re-check failed",
          {
            approvalId: id,
            reasons: result.reasons ?? [],
            approval: result.approval ?? null,
            authorization: result.authorization ?? null,
          },
        ),
        viewer,
      );
    }

    return applyViewerCookies(
      jsonResponse({
        ok: true,
        approval: result.approval,
        authorization: result.authorization,
        receipt: result.receipt,
        receipt_id: result.receipt?.receipt_id ?? null,
      }),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
