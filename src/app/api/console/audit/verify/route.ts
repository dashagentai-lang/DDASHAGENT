import type { NextResponse } from "next/server";
import { verifyAuditChain } from "@/lib/audit";
import { checkConsoleRateLimit } from "@/lib/console";
import {
  applyViewerCookies,
  errorResponse,
  handleRouteError,
  jsonResponse,
  requireViewer,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function verify(request: Request): Promise<NextResponse> {
  try {
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "audit:verify", "read");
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
    const verification = await verifyAuditChain(viewer.tenant.id);
    return applyViewerCookies(jsonResponse(verification), viewer);
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function GET(request: Request) {
  return verify(request);
}

export async function POST(request: Request) {
  return verify(request);
}
