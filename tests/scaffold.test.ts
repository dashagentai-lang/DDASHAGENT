import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = process.cwd();

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), "utf8");
}

type PackageJson = {
  name: string;
  version: string;
  private: boolean;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

test("package.json defines the DDASHAGENT scaffold and scripts", () => {
  const pkg = JSON.parse(read("package.json")) as PackageJson;

  assert.equal(pkg.name, "ddashagent");
  assert.equal(pkg.version, "0.1.0");
  assert.equal(pkg.private, true);
  assert.equal(pkg.scripts.dev, "next dev");
  assert.equal(pkg.scripts.build, "next build");
  assert.equal(pkg.scripts.start, "next start");
  assert.equal(pkg.scripts.lint, "tsc --noEmit");
  assert.equal(pkg.scripts.test, "DDASHAGENT_TEST=1 tsx --test tests/*.test.ts");

  assert.equal(pkg.dependencies.next, "15.5.9");
  assert.equal(pkg.dependencies.react, "19.1.0");
  assert.equal(pkg.dependencies["react-dom"], "19.1.0");
  assert.equal(pkg.dependencies.zod, "^4.6.7");
  assert.equal(pkg.dependencies["@electric-sql/pglite"], "^0.6.4");
  assert.equal(pkg.dependencies.pg, "^8.23.1");
  assert.equal(pkg.dependencies["@noble/curves"], "^2.5.2");
  assert.equal(pkg.dependencies["@noble/hashes"], "^2.5.1");
  assert.equal(pkg.dependencies["@noble/post-quantum"], "^0.8.1");
});

test("globals.css contains the institutional light-theme tokens", () => {
  const css = read("src/app/globals.css");
  const upperCss = css.toUpperCase();
  const tokens = [
    "#F8FAFC",
    "#FFFFFF",
    "#0F172A",
    "#64748B",
    "#3730A3",
    "#4F46E5",
    "#EEF2FF",
    "#059669",
    "#D97706",
    "#DC2626",
    "#E2E8F0",
  ];

  for (const token of tokens) {
    assert.ok(upperCss.includes(token), `missing design token ${token}`);
  }
});

test("globals.css defines the shared console component classes", () => {
  const css = read("src/app/globals.css");
  const selectors = [
    ".app-shell",
    ".sidebar",
    ".main",
    ".brand",
    ".nav",
    ".nav-item",
    ".nav-item.is-active",
    ".topbar",
    ".env-badge",
    ".user-chip",
    ".page-head",
    ".kpi-grid",
    ".kpi-card",
    ".card",
    ".card__head",
    ".btn",
    ".btn--primary",
    ".btn--danger",
    ".btn--ghost",
    ".btn--sm",
    ".badge--allow",
    ".badge--pause",
    ".badge--block",
    ".badge--info",
    ".badge--neutral",
    ".table",
    ".pill",
    ".code-block",
    ".tabs",
    ".field",
    ".form-grid",
    ".empty-state",
    ".modal-veil",
    ".modal",
    ".toast",
    ".switch",
    ".mono",
    ".muted",
  ];

  for (const selector of selectors) {
    assert.ok(css.includes(selector), `missing component class ${selector}`);
  }

  assert.match(css, /@media \(max-width: 1024px\)/);
  assert.match(css, /@media \(max-width: 460px\)/);
  assert.match(css, /:focus-visible/);
});

test("app shell renders the milestone 1 console content", () => {
  const app = read("src/components/ConsoleApp.tsx");
  const layout = read("src/app/layout.tsx");

  assert.ok(layout.includes("DDASHAGENT — AI Agent Authorization & Kill-Switch"));
  assert.ok(layout.includes('lang="en"'));
  assert.ok(app.includes("DDASHAGENT console"));
  assert.ok(app.includes("Kill-switch wiring arrives in milestone 3"));
  assert.ok(app.includes("Live decision flow"));
  assert.ok(app.includes("Recent decisions"));
  assert.ok(app.includes("POST /api/v1/authorize"));
  assert.ok(app.includes("PRODUCTION-HARDENED"));
  assert.ok(app.includes("RBI RAAI · MeitY safeguards"));
  assert.ok(app.includes("issue_refund"));
  assert.ok(app.includes("kyc_override"));
  assert.ok(app.includes("Payouts Agent"));
  assert.ok(app.includes("KYC Agent"));
  assert.ok(app.includes("Collections Agent"));
});

test("env example exposes only empty placeholders and the sandbox opt-in", () => {
  const envExample = read(".env.example");
  const expected = [
    "DATABASE_URL=",
    "DDASHAGENT_MASTER_KEY=",
    "DDASHAGENT_OWNER_SECRET=",
    "DDASHAGENT_PUBLIC_SANDBOX=1",
  ];

  for (const entry of expected) {
    assert.ok(envExample.includes(entry), `missing env placeholder ${entry}`);
  }

  assert.ok(!envExample.includes("postgres://"));
  assert.ok(!envExample.includes("postgresql://"));
});
