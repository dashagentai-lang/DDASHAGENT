import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { checkRateLimit, resetRateLimits } from "../src/lib/ratelimit.js";

beforeEach(() => {
  resetRateLimits();
});

test("rate limit allows N requests then blocks with retryAfter and resets after window", () => {
  const base = 1_000_000;
  for (let i = 0; i < 3; i += 1) {
    const result = checkRateLimit("tenant:actor:route", {
      limit: 3,
      windowMs: 60_000,
      now: base + i * 1_000,
    });
    assert.equal(result.ok, true);
    assert.equal(result.remaining, 2 - i);
    assert.equal(result.retryAfterSec, 0);
  }

  const blocked = checkRateLimit("tenant:actor:route", {
    limit: 3,
    windowMs: 60_000,
    now: base + 3_000,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSec >= 1);
  assert.ok(blocked.retryAfterSec <= 60);

  const otherKey = checkRateLimit("tenant:other:route", {
    limit: 3,
    windowMs: 60_000,
    now: base + 3_000,
  });
  assert.equal(otherKey.ok, true);

  const reset = checkRateLimit("tenant:actor:route", {
    limit: 3,
    windowMs: 60_000,
    now: base + 62_001,
  });
  assert.equal(reset.ok, true);
  assert.equal(reset.remaining, 2);
  assert.equal(reset.retryAfterSec, 0);
});

test("rate limit retryAfter shrinks as the sliding window advances", () => {
  const base = 2_000_000;
  const first = checkRateLimit("k", { limit: 1, windowMs: 10_000, now: base });
  assert.equal(first.ok, true);
  const blocked = checkRateLimit("k", {
    limit: 1,
    windowMs: 10_000,
    now: base + 4_000,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.retryAfterSec, 6);
  const allowed = checkRateLimit("k", {
    limit: 1,
    windowMs: 10_000,
    now: base + 10_001,
  });
  assert.equal(allowed.ok, true);
});
