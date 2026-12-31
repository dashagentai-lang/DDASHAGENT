import { ApiError } from "@/lib/client-api";
import type { Reason } from "./types";

export function apiErrorDetails(error: ApiError): string {
  const details = error.details;
  if (!details || typeof details !== "object") return "";
  const record = details as Record<string, unknown>;
  if (Array.isArray(record.issues)) {
    return record.issues
      .map((issue) => {
        if (!issue || typeof issue !== "object") return "";
        const entry = issue as { path?: unknown; message?: unknown };
        const path = typeof entry.path === "string" ? entry.path : "";
        const message = typeof entry.message === "string" ? entry.message : "";
        return path ? `${path}: ${message}` : message;
      })
      .filter(Boolean)
      .join("; ");
  }
  if (Array.isArray(record.reasons)) {
    return (record.reasons as Reason[])
      .map((reason) => `${reason.code}: ${reason.message}`)
      .join("; ");
  }
  return "";
}
