export type ApiErrorBody = {
  code?: unknown;
  message?: unknown;
  details?: unknown;
};

export type ApiValidationIssue = {
  path: string;
  message: string;
};

export class ApiError extends Error {
  readonly code: string;
  readonly details?: unknown;
  readonly status: number;

  constructor(code: string, message: string, details?: unknown, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.details = details;
    this.status = status;
  }
}

const STATUS_FALLBACKS: Record<number, string> = {
  401: "Your session is not authorized. Reload the page and try again.",
  403: "You do not have permission to perform this action.",
  404: "The requested item could not be found in this workspace.",
  409: "This action conflicts with the current state. Refresh and try again.",
  429: "Too many requests. Please wait a moment and try again.",
  500: "The server ran into a problem. Please try again shortly.",
};

export function humanMessageForStatus(
  status: number,
  serverMessage?: string,
): string {
  if (status === 401 || status === 429 || status >= 500) {
    return STATUS_FALLBACKS[status] ?? "The request could not be completed. Please try again.";
  }
  if (status === 403 || status === 404 || status === 409) {
    const trimmed = serverMessage?.trim();
    return trimmed ? trimmed : STATUS_FALLBACKS[status];
  }
  const trimmed = serverMessage?.trim();
  if (trimmed) return trimmed;
  return STATUS_FALLBACKS[status] ?? `Request failed with status ${status}.`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function fieldErrorsFromDetails(details: unknown): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!isRecord(details) || !Array.isArray(details.issues)) return errors;
  for (const raw of details.issues) {
    if (!isRecord(raw)) continue;
    const path = typeof raw.path === "string" ? raw.path : "";
    const message = typeof raw.message === "string" ? raw.message : "";
    if (!message) continue;
    const field = path.split(".")[0] ?? "";
    if (field && !errors[field]) errors[field] = message;
  }
  return errors;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

async function request<T>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers:
        body === undefined
          ? { Accept: "application/json" }
          : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(
      "NETWORK_ERROR",
      "Unable to reach the DDASHAGENT server. Check your connection and try again.",
      undefined,
      0,
    );
  }

  let parsed: unknown = null;
  const text = await response.text().catch(() => "");
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errorBody: ApiErrorBody = isRecord(parsed) && isRecord(parsed.error)
      ? (parsed.error as ApiErrorBody)
      : {};
    const code =
      typeof errorBody.code === "string"
        ? errorBody.code
        : `HTTP_${response.status}`;
    const serverMessage =
      typeof errorBody.message === "string" ? errorBody.message : undefined;
    throw new ApiError(
      code,
      humanMessageForStatus(response.status, serverMessage),
      errorBody.details,
      response.status,
    );
  }

  if (!isRecord(parsed)) {
    throw new ApiError(
      "INVALID_RESPONSE",
      "The server returned an unexpected response. Please try again.",
      undefined,
      response.status,
    );
  }

  return parsed as T;
}

export function apiGet<T extends { ok: boolean }>(path: string): Promise<T> {
  return request<T>("GET", path);
}

export function apiPost<T extends { ok: boolean }>(
  path: string,
  body?: unknown,
): Promise<T> {
  return request<T>("POST", path, body === undefined ? {} : body);
}

export function apiPatch<T extends { ok: boolean }>(
  path: string,
  body: unknown,
): Promise<T> {
  return request<T>("PATCH", path, body);
}
