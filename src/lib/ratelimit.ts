export type RateLimitOptions = {
  limit: number;
  windowMs: number;
  now?: number;
};

export type RateLimitResult = {
  ok: boolean;
  remaining: number;
  retryAfterSec: number;
};

type Bucket = {
  timestamps: number[];
};

const buckets = new Map<string, Bucket>();
let requestCounter = 0;

export function checkRateLimit(
  key: string,
  options: RateLimitOptions,
): RateLimitResult {
  const limit = Math.max(1, Math.floor(options.limit));
  const windowMs = Math.max(1, Math.floor(options.windowMs));
  const now = options.now ?? Date.now();
  const cutoff = now - windowMs;

  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { timestamps: [] };
    buckets.set(key, bucket);
  }

  bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

  if (bucket.timestamps.length >= limit) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterMs = Math.max(0, oldest + windowMs - now);
    return {
      ok: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
    };
  }

  bucket.timestamps.push(now);
  requestCounter += 1;
  if (requestCounter % 1000 === 0) {
    pruneBuckets(now);
  }

  return {
    ok: true,
    remaining: Math.max(0, limit - bucket.timestamps.length),
    retryAfterSec: 0,
  };
}

function pruneBuckets(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.timestamps.length === 0) {
      buckets.delete(key);
      continue;
    }
    const newest = bucket.timestamps[bucket.timestamps.length - 1] ?? 0;
    if (now - newest > 60 * 60 * 1000) {
      buckets.delete(key);
    }
  }
}

export function resetRateLimits(): void {
  buckets.clear();
  requestCounter = 0;
}

export const RATE_LIMITS = {
  authorize: { limit: 120, windowMs: 60_000 },
  verifyReceipt: { limit: 60, windowMs: 60_000 },
  status: { limit: 120, windowMs: 60_000 },
  consoleRead: { limit: 300, windowMs: 60_000 },
  consoleWrite: { limit: 120, windowMs: 60_000 },
} as const;
