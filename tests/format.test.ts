import assert from "node:assert/strict";
import test from "node:test";
import {
  countdownLabel,
  decisionLabel,
  decisionTone,
  formatINR,
  fromDateTimeLocal,
  maskKey,
  parseActionList,
  shortHash,
  timeAgo,
  toDateTimeLocal,
} from "../src/lib/format.js";

test("formatINR formats Indian digit grouping and handles non-finite values", () => {
  assert.equal(formatINR(18000), "₹18,000");
  assert.equal(formatINR(4500), "₹4,500");
  assert.equal(formatINR(150000), "₹1,50,000");
  assert.equal(formatINR(0), "₹0");
  assert.equal(formatINR(-2500), "-₹2,500");
  assert.equal(formatINR(Number.NaN), "—");
  assert.equal(formatINR(null), "—");
});

test("decision labels and tones map gateway decisions", () => {
  assert.equal(decisionLabel("ALLOW"), "ALLOWED");
  assert.equal(decisionLabel("PAUSE"), "PAUSED");
  assert.equal(decisionLabel("BLOCK"), "BLOCKED");
  assert.equal(decisionLabel(null), "—");
  assert.equal(decisionTone("ALLOW"), "allow");
  assert.equal(decisionTone("PAUSE"), "pause");
  assert.equal(decisionTone("BLOCK"), "block");
  assert.equal(decisionTone("OTHER"), "neutral");
});

test("hashing, masking and relative time helpers are display safe", () => {
  assert.equal(shortHash("abcdef0123456789abcdef", 10), "abcdef0123…");
  assert.equal(shortHash(null), "—");
  assert.equal(maskKey("ag_live_1234", "abcd"), "ag_live_1234…abcd");
  assert.equal(maskKey(null, null), "—");
  const now = Date.parse("2026-01-01T12:00:00.000Z");
  assert.equal(timeAgo("2026-01-01T11:59:30.000Z", now), "30s ago");
  assert.equal(timeAgo("2026-01-01T11:45:00.000Z", now), "15m ago");
  assert.equal(timeAgo("2025-12-31T12:00:00.000Z", now), "1d ago");
});

test("countdownLabel reports remaining time and expiry", () => {
  const now = Date.parse("2026-01-01T12:00:00.000Z");
  assert.deepEqual(countdownLabel("2026-01-01T12:02:05.000Z", now), {
    text: "2:05",
    expired: false,
  });
  assert.deepEqual(countdownLabel("2026-01-01T11:59:59.000Z", now), {
    text: "Expired",
    expired: true,
  });
  assert.deepEqual(countdownLabel(null, now), {
    text: "No expiry",
    expired: false,
  });
});

test("date-time local conversion and comma action lists", () => {
  const iso = fromDateTimeLocal("2026-03-04T05:06");
  assert.ok(iso);
  assert.equal(toDateTimeLocal(iso), "2026-03-04T05:06");
  assert.equal(fromDateTimeLocal("not-a-date"), undefined);
  assert.deepEqual(parseActionList("issue_refund, payout ,, kyc_override"), [
    "issue_refund",
    "payout",
    "kyc_override",
  ]);
});
