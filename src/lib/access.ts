import { randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";
import {
  OWNER_COOKIE,
  OWNER_SESSION_TTL_SECONDS,
  OWNER_TENANT_SLUG,
  SANDBOX_COOKIE,
  SANDBOX_TTL_SECONDS,
  createOwnerSessionCookie,
  ensureTenant,
  getTenantById,
  verifyOwnerSession,
  type OwnerSessionPayload,
  type Tenant,
} from "./tenant.js";
import { ensureSandboxTenant } from "./seed.js";
import { isStrictProduction } from "./config.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class AccessError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 401, code = "UNAUTHORIZED") {
    super(message);
    this.name = "AccessError";
    this.status = status;
    this.code = code;
  }
}

export type ViewerCookie = {
  name: typeof OWNER_COOKIE | typeof SANDBOX_COOKIE;
  value: string;
  maxAge: number;
  secure?: boolean;
};

export type Viewer = {
  tenant: Tenant;
  isOwner: boolean;
  sandboxId?: string;
  setCookie?: ViewerCookie;
};

type RequestWithCookies = Request & {
  cookies?: {
    get(name: string): { value: string } | undefined;
  };
};

export function readRequestCookie(
  request: Request,
  name: string,
): string | null {
  const withCookies = request as RequestWithCookies;
  if (withCookies.cookies && typeof withCookies.cookies.get === "function") {
    const value = withCookies.cookies.get(name)?.value;
    if (typeof value === "string") return value;
  }
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key !== name) continue;
    const rawValue = trimmed.slice(eq + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

export async function getOwnerSession(
  request: Request,
): Promise<OwnerSessionPayload | null> {
  const cookieValue = readRequestCookie(request, OWNER_COOKIE);
  if (!cookieValue) return null;
  return verifyOwnerSession(cookieValue);
}

export function assertOwner(
  session: OwnerSessionPayload | null | undefined,
): OwnerSessionPayload {
  if (!session) {
    throw new AccessError("Owner session is required", 401);
  }
  return session;
}

export async function requireOwner(
  request: Request,
): Promise<OwnerSessionPayload> {
  const session = await getOwnerSession(request);
  return assertOwner(session);
}

export function isPublicSandboxMode(): boolean {
  const flag = process.env.DDASHAGENT_PUBLIC_SANDBOX?.trim();
  if (flag === "1") return true;
  if (flag === "0") return false;
  return process.env.NODE_ENV === "production" || isStrictProduction();
}

export function isSecureRequest(request: Request): boolean {
  if (process.env.NODE_ENV === "production") return true;
  const forwarded = request.headers.get("x-forwarded-proto");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim().toLowerCase();
    if (first === "https") return true;
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export async function getOrCreateOwnerTenant(): Promise<Tenant> {
  return ensureTenant({
    slug: OWNER_TENANT_SLUG,
    name: "BFSI Workspace",
    kind: "owner",
  });
}

export async function resolveViewer(request: Request): Promise<Viewer> {
  const ownerSession = await getOwnerSession(request);
  if (ownerSession) {
    const tenant = await getTenantById(ownerSession.tenantId);
    if (tenant && tenant.kind === "owner") {
      return { tenant, isOwner: true };
    }
  }

  if (isPublicSandboxMode()) {
    const cookieSandboxId = readRequestCookie(request, SANDBOX_COOKIE);
    const sandboxId =
      cookieSandboxId && UUID_PATTERN.test(cookieSandboxId)
        ? cookieSandboxId
        : randomUUID();
    const summary = await ensureSandboxTenant(sandboxId);
    return {
      tenant: summary.tenant,
      isOwner: false,
      sandboxId,
      setCookie: {
        name: SANDBOX_COOKIE,
        value: sandboxId,
        maxAge: SANDBOX_TTL_SECONDS,
        secure: isSecureRequest(request),
      },
    };
  }

  if (
    process.env.DDASHAGENT_PUBLIC_SANDBOX?.trim() === "0" &&
    (process.env.NODE_ENV === "production" || isStrictProduction())
  ) {
    throw new AccessError(
      "Owner sign-in is required for this workspace",
      401,
      "OWNER_LOGIN_REQUIRED",
    );
  }

  const tenant = await getOrCreateOwnerTenant();
  return { tenant, isOwner: true };
}

function cookieSecure(): boolean {
  return process.env.NODE_ENV === "production";
}

export function attachSandboxCookie(
  response: NextResponse,
  sandboxId: string,
  secure = cookieSecure(),
): NextResponse {
  response.cookies.set({
    name: SANDBOX_COOKIE,
    value: sandboxId,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SANDBOX_TTL_SECONDS,
    secure,
  });
  return response;
}

export function attachOwnerCookie(
  response: NextResponse,
  token: string,
  maxAge = OWNER_SESSION_TTL_SECONDS,
  secure = cookieSecure(),
): NextResponse {
  response.cookies.set({
    name: OWNER_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge,
    secure,
  });
  return response;
}

export function clearOwnerCookie(
  response: NextResponse,
  secure = cookieSecure(),
): NextResponse {
  response.cookies.set({
    name: OWNER_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
    secure,
  });
  return response;
}

export function attachViewerCookies(
  response: NextResponse,
  viewer: Viewer,
): NextResponse {
  if (!viewer.setCookie) return response;
  if (viewer.setCookie.name === SANDBOX_COOKIE) {
    response.cookies.set({
      name: SANDBOX_COOKIE,
      value: viewer.setCookie.value,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: viewer.setCookie.maxAge,
      secure: viewer.setCookie.secure ?? cookieSecure(),
    });
  } else if (viewer.setCookie.name === OWNER_COOKIE) {
    attachOwnerCookie(
      response,
      viewer.setCookie.value,
      viewer.setCookie.maxAge,
      viewer.setCookie.secure ?? cookieSecure(),
    );
  }
  return response;
}

export async function attachOwnerSession(
  response: NextResponse,
  tenantId: string,
  options: { ttlSeconds?: number } = {},
): Promise<NextResponse> {
  const token = await createOwnerSessionCookie(tenantId, options);
  return attachOwnerCookie(
    response,
    token,
    options.ttlSeconds ?? OWNER_SESSION_TTL_SECONDS,
  );
}
