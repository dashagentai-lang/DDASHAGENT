import assert from "node:assert/strict";
import test from "node:test";
import {
  errorResponse,
  getClientIp,
  jsonResponse,
  MAX_JSON_BODY_BYTES,
  readJson,
  withSecurityHeaders,
} from "../src/lib/http.js";

test("readJson parses valid JSON and rejects invalid, empty and oversized bodies", async () => {
  const valid = await readJson(
    new Request("http://localhost/api", {
      method: "POST",
      body: JSON.stringify({ a: 1 }),
    }),
  );
  assert.equal(valid.ok, true);
  if (valid.ok) assert.deepEqual(valid.value, { a: 1 });

  const invalid = await readJson(
    new Request("http://localhost/api", { method: "POST", body: "{nope" }),
  );
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.equal(invalid.status, 400);
    assert.equal(invalid.code, "INVALID_JSON");
  }

  const empty = await readJson(
    new Request("http://localhost/api", { method: "POST", body: "" }),
  );
  assert.equal(empty.ok, false);
  if (!empty.ok) {
    assert.equal(empty.status, 400);
    assert.equal(empty.code, "INVALID_JSON");
  }

  const oversized = await readJson(
    new Request("http://localhost/api", {
      method: "POST",
      body: JSON.stringify({ value: "x".repeat(MAX_JSON_BODY_BYTES + 10) }),
    }),
  );
  assert.equal(oversized.ok, false);
  if (!oversized.ok) {
    assert.equal(oversized.status, 413);
    assert.equal(oversized.code, "PAYLOAD_TOO_LARGE");
  }
});

test("jsonResponse and errorResponse share no-store and security headers", async () => {
  const ok = jsonResponse({ ok: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  assert.equal(ok.headers.get("x-frame-options"), "DENY");

  const error = errorResponse(403, "NOPE", "Not allowed", { hint: "x" });
  assert.equal(error.status, 403);
  const body = (await error.json()) as {
    ok: boolean;
    error: { code: string; message: string; details?: unknown };
  };
  assert.equal(body.ok, false);
  assert.equal(body.error.code, "NOPE");
  assert.equal(body.error.message, "Not allowed");
  assert.deepEqual(body.error.details, { hint: "x" });

  const secured = withSecurityHeaders(new Response("ok"));
  assert.equal(secured.headers.get("referrer-policy"), "no-referrer");
});

test("internal route errors are generic and never echo error details", async () => {
  const { handleRouteError } = await import("../src/lib/http.js");
  const originalError = console.error;
  console.error = () => undefined;
  try {
    const response = handleRouteError(
      new Error("postgres://user:super-secret@db/agentguard failed"),
    );
    assert.equal(response.status, 500);
    const text = await response.text();
    assert.ok(!text.includes("super-secret"));
    assert.ok(!text.includes("postgres://"));
    const body = JSON.parse(text) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "INTERNAL");
    assert.equal(body.error.message, "Unexpected error");
  } finally {
    console.error = originalError;
  }
});

test("getClientIp prefers x-forwarded-for and falls back to other headers", () => {
  const forwarded = new Request("http://localhost", {
    headers: { "x-forwarded-for": "203.0.113.5, 10.0.0.1" },
  });
  assert.equal(getClientIp(forwarded), "203.0.113.5");
  const real = new Request("http://localhost", {
    headers: { "x-real-ip": "198.51.100.9" },
  });
  assert.equal(getClientIp(real), "198.51.100.9");
  assert.equal(getClientIp(new Request("http://localhost")), "unknown");
});

test("same-origin helper allows same-origin and rejects cross-site mutations when headers are present", async () => {
  const { sameOriginViolation, guardSameOrigin } = await import("../src/lib/http.js");

  assert.equal(
    sameOriginViolation(new Request("http://localhost:3000/api/console/x")),
    null,
  );
  assert.equal(
    sameOriginViolation(
      new Request("http://localhost:3000/api/console/x", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" },
      }),
    ),
    null,
  );
  assert.equal(
    sameOriginViolation(
      new Request("http://localhost:3000/api/console/x", {
        method: "POST",
        headers: { "sec-fetch-site": "none" },
      }),
    ),
    null,
  );
  assert.ok(
    sameOriginViolation(
      new Request("http://localhost:3000/api/console/x", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      }),
    ),
  );
  assert.ok(
    sameOriginViolation(
      new Request("http://localhost:3000/api/console/x", {
        method: "POST",
        headers: { "sec-fetch-site": "same-site" },
      }),
    ),
  );
  assert.equal(
    sameOriginViolation(
      new Request("http://localhost:3000/api/console/x", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    ),
    null,
  );
  assert.equal(
    sameOriginViolation(
      new Request("http://internal:3000/api/console/x", {
        method: "POST",
        headers: {
          origin: "https://console.example.com",
          "x-forwarded-host": "console.example.com",
        },
      }),
    ),
    null,
  );
  assert.ok(
    sameOriginViolation(
      new Request("http://localhost:3000/api/console/x", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }),
    ),
  );
  assert.ok(
    sameOriginViolation(
      new Request("http://localhost:3000/api/console/x", {
        method: "POST",
        headers: { origin: "null" },
      }),
    ),
  );
  assert.ok(
    sameOriginViolation(
      new Request("http://localhost:3000/api/console/x", {
        method: "POST",
        headers: { origin: "not a url" },
      }),
    ),
  );

  const blocked = guardSameOrigin(
    new Request("http://localhost:3000/api/console/x", {
      method: "POST",
      headers: { origin: "https://evil.example" },
    }),
  );
  assert.ok(blocked);
  assert.equal(blocked!.status, 403);
  const body = (await blocked!.json()) as {
    ok: boolean;
    error: { code: string; message: string };
  };
  assert.equal(body.ok, false);
  assert.equal(body.error.code, "CSRF_ORIGIN_REJECTED");
  assert.equal(
    guardSameOrigin(
      new Request("http://localhost:3000/api/console/x", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    ),
    null,
  );
});
