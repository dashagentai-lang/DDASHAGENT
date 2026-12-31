export type Decision = "ALLOW" | "PAUSE" | "BLOCK";

const INR_FORMATTER = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 0,
});

export function formatINR(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return "—";
  }
  const sign = amount < 0 ? "-" : "";
  return `${sign}₹${INR_FORMATTER.format(Math.abs(Math.trunc(amount)))}`;
}

export function decisionLabel(decision: string | null | undefined): string {
  switch (decision) {
    case "ALLOW":
      return "ALLOWED";
    case "PAUSE":
      return "PAUSED";
    case "BLOCK":
      return "BLOCKED";
    default:
      return decision ? String(decision) : "—";
  }
}

export function decisionTone(
  decision: string | null | undefined,
): "allow" | "pause" | "block" | "neutral" {
  switch (decision) {
    case "ALLOW":
      return "allow";
    case "PAUSE":
      return "pause";
    case "BLOCK":
      return "block";
    default:
      return "neutral";
  }
}

export function shortHash(value: string | null | undefined, length = 12): string {
  if (!value) return "—";
  if (value.length <= length) return value;
  return `${value.slice(0, length)}…`;
}

export function maskKey(prefix: string | null | undefined, last4: string | null | undefined): string {
  if (!prefix && !last4) return "—";
  return `${prefix ?? ""}…${last4 ?? ""}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function timeAgo(value: string | null | undefined, nowMs: number = Date.now()): string {
  if (!value) return "—";
  const ts = new Date(value).getTime();
  if (Number.isNaN(ts)) return "—";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

export function countdownLabel(
  expiresAt: string | null | undefined,
  nowMs: number = Date.now(),
): { text: string; expired: boolean } {
  if (!expiresAt) return { text: "No expiry", expired: false };
  const ts = new Date(expiresAt).getTime();
  if (Number.isNaN(ts)) return { text: "No expiry", expired: false };
  const remaining = ts - nowMs;
  if (remaining <= 0) return { text: "Expired", expired: true };
  const totalSec = Math.ceil(remaining / 1000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return {
    text: `${minutes}:${String(seconds).padStart(2, "0")}`,
    expired: false,
  };
}

export function toDateTimeLocal(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDateTimeLocal(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

export function parseActionList(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}
