import type { NextResponse } from "next/server";
import {
  OWNER_SESSION_TTL_SECONDS,
  createOwnerSessionCookie,
  resolveOwnerSecret,
} from "@/lib/tenant";
import {
  attachOwnerCookie,
  getOrCreateOwnerTenant,
  isSecureRequest,
} from "@/lib/access";
import { constantTimeEqual } from "@/lib/crypto";
import { migrate } from "@/lib/db";
import { ensureSeeded } from "@/lib/seed";
import {
  errorResponse,
  getClientIp,
  guardSameOrigin,
  handleRouteError,
  jsonResponse,
  readJson,
} from "@/lib/http";
import { checkRateLimit, RATE_LIMITS } from "@/lib/ratelimit";
import { OwnerLoginSchema, formatZodError } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function rateLimited(retryAfterSec: number): NextResponse {
  return errorResponse(
    429,
    "RATE_LIMITED",
    "Too many requests; retry later",
    undefined,
    { "Retry-After": String(retryAfterSec) },
  );
}

export async function POST(request: Request) {
  try {
    const originError = guardSameOrigin(request);
    if (originError) return originError;

    const limit = checkRateLimit(
      `owner-login:${getClientIp(request)}`,
      RATE_LIMITS.ownerLogin,
    );
    if (!limit.ok) return rateLimited(limit.retryAfterSec);

    const parsed = await readJson(request);
    if (!parsed.ok) {
      return errorResponse(parsed.status, parsed.code, parsed.message);
    }
    const validated = OwnerLoginSchema.safeParse(parsed.value);
    if (!validated.success) {
      return errorResponse(
        400,
        "VALIDATION_ERROR",
        formatZodError(validated.error),
        {
          issues: validated.error.issues.map((issue) => ({
            path: issue.path.map((part) => String(part)).join("."),
            message: issue.message,
          })),
        },
      );
    }

    await migrate();
    const tenant = await getOrCreateOwnerTenant();
    const expected = await resolveOwnerSecret(tenant.id);
    const candidate = validated.data.secret;
    if (!constantTimeEqual(candidate, expected)) {
      return errorResponse(
        401,
        "INVALID_OWNER_SECRET",
        "Invalid owner credentials",
      );
    }

    await ensureSeeded();
    const token = await createOwnerSessionCookie(tenant.id, {
      ttlSeconds: OWNER_SESSION_TTL_SECONDS,
    });
    const response = jsonResponse({
      ok: true,
      owner: true,
      tenantName: tenant.name,
    });
    return attachOwnerCookie(
      response,
      token,
      OWNER_SESSION_TTL_SECONDS,
      isSecureRequest(request),
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
