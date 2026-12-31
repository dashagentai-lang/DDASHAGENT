import { listAuditEvents } from "@/lib/audit";
import { checkConsoleRateLimit } from "@/lib/console";
import { getDb } from "@/lib/db";
import {
  applyViewerCookies,
  errorResponse,
  handleRouteError,
  jsonResponse,
  requireViewer,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "audit:list", "read");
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
    const limitRaw = url.searchParams.get("limit");
    const beforeRaw = url.searchParams.get("beforeSeq");
    const eventType = url.searchParams.get("eventType")?.trim() || undefined;

    let limitValue = 50;
    if (limitRaw !== null && limitRaw.trim() !== "") {
      const parsed = Number(limitRaw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
        return applyViewerCookies(
          errorResponse(
            400,
            "VALIDATION_ERROR",
            "limit must be an integer between 1 and 500",
          ),
          viewer,
        );
      }
      limitValue = parsed;
    }

    let beforeSeq: number | undefined;
    if (beforeRaw !== null && beforeRaw.trim() !== "") {
      const parsed = Number(beforeRaw);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return applyViewerCookies(
          errorResponse(
            400,
            "VALIDATION_ERROR",
            "beforeSeq must be a positive integer",
          ),
          viewer,
        );
      }
      beforeSeq = parsed;
    }

    const result = await listAuditEvents(viewer.tenant.id, {
      limit: limitValue,
      beforeSeq,
      eventType,
    });
    const db = await getDb();
    const totalRow = await db.one<{ count: number | string }>(
      `SELECT COUNT(*)::int AS count FROM audit_events WHERE tenant_id = $1`,
      [viewer.tenant.id],
    );

    return applyViewerCookies(
      jsonResponse({
        ok: true,
        events: result.events,
        total: Number(totalRow?.count ?? 0),
        hasMore: result.hasMore,
        nextBeforeSeq: result.nextBeforeSeq,
      }),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
