import { NextResponse } from "next/server";
import { AccessError, attachViewerCookies, resolveViewer, type Viewer } from "./access.js";
import { ensureSeeded } from "./seed.js";
import { migrate } from "./db.js";
import { ValidationError } from "./validate.js";
import { SECURITY_HEADERS } from "./security-headers.js";
import { ConfigError } from "./config.js";

export const MAX_JSON_BODY_BYTES = 256 * 1024;

export type JsonResponseInit = {
  status?: number;
  headers?: HeadersInit;
};

export type ReadJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; status: number; code: string; message: string };

export function withSecurityHeaders<T extends Response>(response: T): T {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

export function applyViewerCookies(
  response: NextResponse,
  viewer: Viewer,
): NextResponse {
  return attachViewerCookies(response, viewer);
}

export function jsonResponse(
  body: unknown,
  init: JsonResponseInit = {},
): NextResponse {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return NextResponse.json(body, {
    status: init.status ?? 200,
    headers,
  });
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  details?: unknown,
  headers?: HeadersInit,
): NextResponse {
  const error: { code: string; message: string; details?: unknown } = {
    code,
    message,
  };
  if (details !== undefined) error.details = details;
  return jsonResponse(
    { ok: false, error },
    { status, headers },
  );
}

export async function readJson(request: Request): Promise<ReadJsonResult> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > MAX_JSON_BODY_BYTES) {
      return {
        ok: false,
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "Request body exceeds the 256 KB limit",
      };
    }
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await request.arrayBuffer();
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      message: "Unable to read request body",
    };
  }

  if (buffer.byteLength > MAX_JSON_BODY_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: "Request body exceeds the 256 KB limit",
    };
  }

  const text = new TextDecoder().decode(buffer);
  if (!text.trim()) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      message: "Request body must be valid JSON",
    };
  }

  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      message: "Request body must be valid JSON",
    };
  }
}

export async function readOptionalJson(
  request: Request,
): Promise<ReadJsonResult> {
  const contentLength = request.headers.get("content-length");
  if (contentLength === "0") {
    return { ok: true, value: {} };
  }
  const text = await request
    .clone()
    .text()
    .catch(() => "");
  if (!text.trim()) return { ok: true, value: {} };
  return readJson(request);
}

export function sameOriginViolation(request: Request): string | null {
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return "Cross-site mutation requests are not allowed";
  }

  const origin = request.headers.get("origin");
  if (origin === null) return null;
  const trimmed = origin.trim();
  if (!trimmed || trimmed === "null") {
    return "Origin header is not allowed for mutating requests";
  }
  let originHost: string;
  try {
    originHost = new URL(trimmed).host.toLowerCase();
  } catch {
    return "Origin header is malformed";
  }
  const requestUrl = new URL(request.url);
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const requestHost = (
    forwardedHost ||
    request.headers.get("host") ||
    requestUrl.host
  ).toLowerCase();
  if (originHost !== requestHost) {
    return "Origin does not match this workspace host";
  }
  return null;
}

export function guardSameOrigin(request: Request): NextResponse | null {
  const violation = sameOriginViolation(request);
  if (!violation) return null;
  return errorResponse(403, "CSRF_ORIGIN_REJECTED", violation);
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  return "unknown";
}

export async function requireViewer(request: Request): Promise<Viewer> {
  await migrate();
  const viewer = await resolveViewer(request);
  if (viewer.isOwner) {
    await ensureSeeded();
  }
  return viewer;
}

export function handleRouteError(error: unknown): NextResponse {
  if (error instanceof AccessError) {
    return errorResponse(error.status, error.code, error.message);
  }
  if (error instanceof ConfigError) {
    return errorResponse(
      503,
      "CONFIGURATION_ERROR",
      error.message,
    );
  }
  if (error instanceof ValidationError) {
    return errorResponse(400, "VALIDATION_ERROR", error.message, {
      issues: error.issues.map((issue) => ({
        path: issue.path.map((part) => String(part)).join("."),
        message: issue.message,
      })),
    });
  }
  console.error(
    "[agentguard] route error:",
    error instanceof Error ? error.message : String(error),
  );
  return errorResponse(500, "INTERNAL", "Unexpected error");
}
