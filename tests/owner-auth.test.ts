import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  AccessError,
  isSecureRequest,
  resolveViewer,
} from "../src/lib/access.js";
import { ConfigError } from "../src/lib/config.js";
import { migrate, resetForTests } from "../src/lib/db.js";
import {
  OWNER_COOKIE,
  OWNER_SESSION_TTL_SECONDS,
  SANDBOX_COOKIE,
  SANDBOX_TTL_SECONDS,
  buildOwnerCookie,
  buildSandboxCookie,
  clearTenantCaches,
  createOwnerSessionCookie,
  ensureTenant,
  getTenantKeyMaterial,
  resolveOwnerSecret,
  verifyOwnerSession,
} from "../src/lib/tenant.js";
import { POST as ownerLogin } from "../src/app/api/auth/owner/route.js";
import { POST as ownerLogout } from "../src/app/api/auth/logout/route.js";
import { GET as sessionGet } from "../src/app/api/auth/session/route.js";
import { GET as overviewGet } from "../src/app/api/console/overview/route.js";

process.env.DDASHAGENT_TEST = "1";

const OWNER_SECRET = "owner-test-secret-0123456789abcdef";
const ENV_KEYS = [
  "DDASHAGENT_OWNER_SECRET",
  "DDASHAGENT_PUBLIC_SANDBOX",
  "NODE_ENV",
  "DDASHAGENT_STRICT_ENV",
  "DDASHAGENT_ALLOW_LOCAL_DEMO",
  "DDASHAGENT_MASTER_KEY",
] as const;

type Snapshot = Record<string, string | undefined>;
let snapshot: Snapshot;

beforeEach(async () => {
  snapshot = {};
  for (const key of ENV_KEYS) snapshot[key] = process.env[key];
  process.env.DDASHAGENT_TEST = "1";
  process.env.DDASHAGENT_OWNER_SECRET = OWNER_SECRET;
  delete process.env.DDASHAGENT_STRICT_ENV;
  delete process.env.DDASHAGENT_ALLOW_LOCAL_DEMO;
  delete process.env.DDASHAGENT_MASTER_KEY;
  Object.assign(process.env, { NODE_ENV: "test" });
  await resetForTests();
  await migrate();
  clearTenantCaches();
});

afterEach(async () => {
  await resetForTests();
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else (process.env as Record<string, string>)[key] = snapshot[key] as string;
  }
  clearTenantCaches();
});

function cookieHeader(response: Response): string {
  const raw = response.headers.get("set-cookie");
  assert.ok(raw, "expected a Set-Cookie header");
  return raw.split(";")[0];
}

test("owner session cookie signs, verifies, detects tampering and expiry", async () => {
  const tenant = await ensureTenant({ slug: "owner", kind: "owner" });
  const base = Date.parse("2026-12-31T00:00:00.000Z");
  const token = await createOwnerSessionCookie(tenant.id, {
    ttlSeconds: 120,
    now: base,
  });
  const verified = await verifyOwnerSession(token, { now: base + 1_000 });
  assert.ok(verified);
  assert.equal(verified.tenantId, tenant.id);
  assert.equal(verified.role, "owner");
  assert.equal(verified.exp, Math.floor(base / 1000) + 120);

  const [payloadPart, signature] = token.split(".");
  const tamperedPayload = Buffer.from(
    JSON.stringify({ tenantId: tenant.id, role: "owner", exp: 9999999999 }),
    "utf8",
  ).toString("base64url");
  assert.equal(
    await verifyOwnerSession(`${tamperedPayload}.${signature}`, { now: base }),
    null,
  );
  const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
  assert.equal(
    await verifyOwnerSession(`${payloadPart}.${flipped}`, { now: base }),
    null,
  );
  assert.equal(await verifyOwnerSession("not-a-token", { now: base }), null);
  assert.equal(
    await verifyOwnerSession(token, { now: base + 121_000 }),
    null,
  );

  process.env.DDASHAGENT_OWNER_SECRET = "different-owner-secret-0123456789abcd";
  assert.equal(await verifyOwnerSession(token, { now: base + 1_000 }), null);
});

test("cookie attributes are HttpOnly SameSite=Lax Path=/ with expected TTL and Secure", () => {
  const owner = buildOwnerCookie("token", { secure: false });
  assert.match(owner, /^ag_owner=token;/);
  assert.ok(owner.includes("Path=/"));
  assert.ok(owner.includes("HttpOnly"));
  assert.ok(owner.includes("SameSite=Lax"));
  assert.ok(owner.includes(`Max-Age=${OWNER_SESSION_TTL_SECONDS}`));
  assert.ok(!owner.includes("Secure"));

  const secure = buildOwnerCookie("token", { secure: true });
  assert.ok(secure.includes("Secure"));

  const sandbox = buildSandboxCookie("sbx", { secure: false });
  assert.match(sandbox, /^ag_sandbox=sbx;/);
  assert.ok(sandbox.includes(`Max-Age=${SANDBOX_TTL_SECONDS}`));
  assert.ok(sandbox.includes("HttpOnly"));
  assert.ok(sandbox.includes("SameSite=Lax"));

  const previousNodeEnv = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "test" });
  assert.equal(isSecureRequest(new Request("http://localhost/")), false);
  assert.equal(
    isSecureRequest(
      new Request("http://localhost/", { headers: { "x-forwarded-proto": "https" } }),
    ),
    true,
  );
  assert.equal(isSecureRequest(new Request("https://localhost/")), true);
  Object.assign(process.env, { NODE_ENV: "production" });
  assert.equal(isSecureRequest(new Request("http://localhost/")), true);
  Object.assign(process.env, { NODE_ENV: previousNodeEnv });
});

test("production owner secret must come from env, not per-tenant material", async () => {
  const tenant = await ensureTenant({ slug: "owner", kind: "owner" });
  const material = await getTenantKeyMaterial(tenant.id);
  assert.ok(material.ownerSessionSecret.length > 0);

  delete process.env.DDASHAGENT_OWNER_SECRET;
  process.env.DDASHAGENT_STRICT_ENV = "1";
  await assert.rejects(
    () => resolveOwnerSecret(tenant.id),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /DDASHAGENT_OWNER_SECRET/);
      assert.ok(!error.message.includes(OWNER_SECRET));
      return true;
    },
  );
});

test("owner login, session and logout endpoints issue and clear the cookie", async () => {
  delete process.env.DDASHAGENT_PUBLIC_SANDBOX;

  const wrong = await ownerLogin(
    new Request("http://localhost/api/auth/owner", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: "wrong-secret-value" }),
    }),
  );
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get("set-cookie"), null);
  const wrongText = await wrong.text();
  assert.ok(!wrongText.includes("wrong-secret-value"));
  assert.ok(!wrongText.includes(OWNER_SECRET));

  const login = await ownerLogin(
    new Request("http://localhost/api/auth/owner", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify({ secret: OWNER_SECRET }),
    }),
  );
  assert.equal(login.status, 200);
  const loginBody = (await login.json()) as {
    ok: boolean;
    owner: boolean;
    tenantName: string;
  };
  assert.equal(loginBody.ok, true);
  assert.equal(loginBody.owner, true);
  const setCookie = login.headers.get("set-cookie") ?? "";
  assert.ok(setCookie.includes("ag_owner="));
  assert.ok(setCookie.includes("HttpOnly"));
  assert.match(setCookie, /SameSite=Lax/i);
  assert.ok(setCookie.includes("Secure"));
  const pair = cookieHeader(login);
  const token = pair.slice(`${OWNER_COOKIE}=`.length);
  const session = await verifyOwnerSession(token);
  assert.ok(session);
  assert.equal(session.role, "owner");

  const sessionRes = await sessionGet(
    new Request("http://localhost/api/auth/session", {
      headers: { cookie: pair },
    }),
  );
  assert.equal(sessionRes.status, 200);
  const sessionBody = (await sessionRes.json()) as {
    owner: boolean;
    tenantName: string;
  };
  assert.equal(sessionBody.owner, true);
  assert.equal(sessionBody.tenantName, "BFSI Workspace");
  assert.ok(!JSON.stringify(sessionBody).includes(OWNER_SECRET));

  const overview = await overviewGet(
    new Request("http://localhost/api/console/overview", {
      headers: { cookie: pair },
    }),
  );
  assert.equal(overview.status, 200, await overview.clone().text());
  const overviewBody = (await overview.json()) as {
    viewer: { isOwner: boolean; tenantName: string };
  };
  assert.equal(overviewBody.viewer.isOwner, true);
  assert.equal(overviewBody.viewer.tenantName, "BFSI Workspace");

  const logout = await ownerLogout(
    new Request("http://localhost/api/auth/logout", {
      method: "POST",
      headers: { cookie: pair },
    }),
  );
  assert.equal(logout.status, 200);
  const clearCookie = logout.headers.get("set-cookie") ?? "";
  assert.ok(clearCookie.includes("ag_owner="));
  assert.ok(clearCookie.includes("Max-Age=0"));
});

test("public sandbox visitors get isolated tenants and cannot access owner data", async () => {
  process.env.DDASHAGENT_PUBLIC_SANDBOX = "1";

  const first = await overviewGet(
    new Request("http://localhost/api/console/overview"),
  );
  assert.equal(first.status, 200);
  const firstCookie = cookieHeader(first);
  assert.ok(firstCookie.startsWith(`${SANDBOX_COOKIE}=`));
  const firstBody = (await first.json()) as {
    viewer: { isOwner: boolean; tenantId: string; sandbox: string };
  };
  assert.equal(firstBody.viewer.isOwner, false);
  assert.equal(firstBody.viewer.tenantId, firstBody.viewer.tenantId);

  const again = await overviewGet(
    new Request("http://localhost/api/console/overview", {
      headers: { cookie: firstCookie },
    }),
  );
  const againBody = (await again.json()) as {
    viewer: { isOwner: boolean; tenantId: string; sandbox: string };
  };
  assert.equal(againBody.viewer.tenantId, firstBody.viewer.tenantId);
  assert.equal(againBody.viewer.sandbox, firstBody.viewer.sandbox);

  const second = await overviewGet(
    new Request("http://localhost/api/console/overview"),
  );
  const secondBody = (await second.json()) as {
    viewer: { isOwner: boolean; tenantId: string; sandbox: string };
  };
  assert.equal(secondBody.viewer.isOwner, false);
  assert.notEqual(secondBody.viewer.tenantId, firstBody.viewer.tenantId);
  assert.notEqual(secondBody.viewer.sandbox, firstBody.viewer.sandbox);

  const ownerCookieResponse = await ownerLogin(
    new Request("http://localhost/api/auth/owner", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: OWNER_SECRET }),
    }),
  );
  const ownerPair = cookieHeader(ownerCookieResponse);
  const ownerOverview = await overviewGet(
    new Request("http://localhost/api/console/overview", {
      headers: { cookie: ownerPair },
    }),
  );
  const ownerBody = (await ownerOverview.json()) as {
    viewer: { isOwner: boolean; tenantId: string };
  };
  assert.equal(ownerBody.viewer.isOwner, true);
  assert.notEqual(ownerBody.viewer.tenantId, firstBody.viewer.tenantId);
});

test("production without public sandbox requires owner sign-in cleanly", async () => {
  process.env.DDASHAGENT_PUBLIC_SANDBOX = "0";
  Object.assign(process.env, { NODE_ENV: "production" });
  await assert.rejects(
    () => resolveViewer(new Request("http://localhost/api/console/overview")),
    (error: unknown) => {
      assert.ok(error instanceof AccessError);
      assert.equal(error.status, 401);
      assert.equal(error.code, "OWNER_LOGIN_REQUIRED");
      return true;
    },
  );
});

test("owner login endpoint rejects cross-site mutations", async () => {
  const response = await ownerLogin(
    new Request("http://localhost/api/auth/owner", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
      },
      body: JSON.stringify({ secret: OWNER_SECRET }),
    }),
  );
  assert.equal(response.status, 403);
  const body = (await response.json()) as {
    ok: boolean;
    error: { code: string };
  };
  assert.equal(body.ok, false);
  assert.equal(body.error.code, "CSRF_ORIGIN_REJECTED");
});
