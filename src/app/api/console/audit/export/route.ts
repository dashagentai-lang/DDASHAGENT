import { NextResponse } from "next/server";
import { exportAudit } from "@/lib/audit";
import { checkConsoleRateLimit } from "@/lib/console";
import {
  applyViewerCookies,
  errorResponse,
  handleRouteError,
  requireViewer,
  withSecurityHeaders,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function safeSlug(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "-");
}

export async function GET(request: Request) {
  try {
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "audit:export", "read");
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
    const format = (url.searchParams.get("format")?.trim() || "json").toLowerCase();
    if (format !== "json" && format !== "csv") {
      return applyViewerCookies(
        errorResponse(
          400,
          "VALIDATION_ERROR",
          "format must be json or csv",
        ),
        viewer,
      );
    }

    const body = await exportAudit(viewer.tenant.id, format);
    const date = new Date().toISOString().slice(0, 10);
    const filename = `agentguard-audit-${safeSlug(viewer.tenant.slug)}-${date}.${format}`;
    const response = withSecurityHeaders(
      new NextResponse(body, {
        status: 200,
        headers: {
          "Content-Type":
            format === "csv"
              ? "text/csv; charset=utf-8"
              : "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      }),
    );
    return applyViewerCookies(response, viewer);
  } catch (error) {
    return handleRouteError(error);
  }
}
