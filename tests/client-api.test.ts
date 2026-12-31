import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  ApiError,
  apiGet,
  apiPatch,
  apiPost,
  fieldErrorsFromDetails,
  humanMessageForStatus,
} from "../src/lib/client-api.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  globalThis.fetch = handler as typeof fetch;
}

test("apiGet parses JSON and sends same-origin credentials", async () => {
  let seenUrl = "";
  let seenInit: RequestInit | undefined;
  mockFetch(async (input, init) => {
    seenUrl = String(input);
    seenInit = init;
    return new Response(JSON.stringify({ ok: true, value: 42 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  const result = await apiGet<{ ok: true; value: number }>("/api/test");
  assert.equal(result.value, 42);
  assert.equal(seenUrl, "/api/test");
  assert.equal(seenInit?.method, "GET");
  assert.equal(seenInit?.credentials, "same-origin");
});

test("apiPost and apiPatch send JSON bodies", async () => {
  const calls: Array<{ method?: string; body?: string }> = [];
  mockFetch(async (input, init) => {
    calls.push({ method: init?.method, body: String(init?.body ?? "") });
    const url = String(input);
    if (url.endsWith("/post")) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  await apiPost<{ ok: true }>("/post", { hello: "world" });
  await apiPatch<{ ok: true }>("/patch", { status: "paused" });
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(JSON.parse(calls[0].body ?? "{}"), { hello: "world" });
  assert.equal(calls[1].method, "PATCH");
  assert.deepEqual(JSON.parse(calls[1].body ?? "{}"), { status: "paused" });
});

test("API error envelope becomes ApiError with status, code and details", async () => {
  mockFetch(async () =>
    new Response(
      JSON.stringify({
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "amount must be an integer",
          details: { issues: [{ path: "amount", message: "must be integer" }] },
        },
      }),
      { status: 400 },
    ),
  );
  await assert.rejects(
    () => apiPost<{ ok: true }>("/api/bad", {}),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 400);
      assert.equal(error.code, "VALIDATION_ERROR");
      assert.equal(error.message, "amount must be an integer");
      assert.deepEqual(fieldErrorsFromDetails(error.details), {
        amount: "must be integer",
      });
      return true;
    },
  );
});

test("human messages are friendly for auth, rate limit, server and network failures", async () => {
  assert.ok(
    humanMessageForStatus(401, "Invalid API key").includes("session is not authorized"),
  );
  assert.ok(humanMessageForStatus(429).includes("Too many requests"));
  assert.ok(humanMessageForStatus(500).includes("server ran into a problem"));
  assert.equal(
    humanMessageForStatus(409, "Approval is no longer pending"),
    "Approval is no longer pending",
  );
  assert.ok(humanMessageForStatus(404).includes("could not be found"));

  mockFetch(async () => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(
    () => apiGet<{ ok: true }>("/api/offline"),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, "NETWORK_ERROR");
      assert.equal(error.status, 0);
      assert.ok(error.message.includes("Unable to reach"));
      return true;
    },
  );
});

test("non-JSON success responses are rejected cleanly", async () => {
  mockFetch(async () => new Response("not-json", { status: 200 }));
  await assert.rejects(
    () => apiGet<{ ok: true }>("/api/weird"),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, "INVALID_RESPONSE");
      return true;
    },
  );
});

test("fieldErrorsFromDetails maps issue paths to top-level fields", () => {
  const errors = fieldErrorsFromDetails({
    issues: [
      { path: "allowed_actions.0", message: "invalid action" },
      { path: "name", message: "name is required" },
      { path: "name", message: "duplicate ignored" },
    ],
  });
  assert.deepEqual(errors, {
    allowed_actions: "invalid action",
    name: "name is required",
  });
  assert.deepEqual(fieldErrorsFromDetails(null), {});
});
