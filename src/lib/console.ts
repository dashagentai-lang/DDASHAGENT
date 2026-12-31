import type { Viewer } from "./access.js";
import { checkRateLimit, RATE_LIMITS, type RateLimitResult } from "./ratelimit.js";

export type ConsoleActor = {
  actorType: "owner" | "operator";
  actorId: string;
};

export function consoleActor(viewer: Viewer): ConsoleActor {
  if (viewer.isOwner) {
    return { actorType: "owner", actorId: "owner" };
  }
  return {
    actorType: "operator",
    actorId: `sandbox:${viewer.sandboxId ?? "visitor"}`,
  };
}

export function checkConsoleRateLimit(
  viewer: Viewer,
  route: string,
  kind: "read" | "write" = "read",
): RateLimitResult {
  const actor = consoleActor(viewer);
  const config =
    kind === "write" ? RATE_LIMITS.consoleWrite : RATE_LIMITS.consoleRead;
  return checkRateLimit(
    `${viewer.tenant.id}:${actor.actorId}:${route}`,
    config,
  );
}
