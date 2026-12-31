# Build log — DDASHAGENT, rebuilt from scratch through OpenCode CLI

DDASHAGENT (AI Agent Authorization, Mandate & Kill-Switch Engine for Indian fintech/BFSI) was rebuilt **from scratch in a new empty directory** (`~/DDASHAGENT`) by driving the **OpenCode CLI** prompt-by-prompt. Nothing was copied from the existing `~/Desktop/Grok Fintech` project.

> **Rename note:** The project was originally built as **AgentGuard** and renamed to **DDASHAGENT** on 31 Dec 2026 (app branding, package name, environment prefixes `DDASHAGENT_*`, docs, GitHub repo and local folder). The historical prompt files in `prompts/` and raw transcripts in `logs/` still contain the original AgentGuard name as build artifacts. All tests, lint and build were re-run after the rename (85/85 pass), and screenshots in `docs/screenshots/` were regenerated with the DDASHAGENT branding.

## Toolchain

- **Coding agent:** OpenCode CLI `1.19.4` (`~/.opencode/bin/opencode`)
- **Model:** `opencode-go/deepseek-v4.1-flash` via OpenCode Go key (stored outside repo)
- **Isolation:** `XDG_CONFIG_HOME=~/.config/opencode-hermes`, `XDG_DATA_HOME=~/.local/share/opencode-hermes` (clean config without global MCP servers; shared user OpenCode DB untouched)
- **Command pattern** (run from this directory):

  ```bash
  XDG_CONFIG_HOME=$HOME/.config/opencode-hermes \
  XDG_DATA_HOME=$HOME/.local/share/opencode-hermes \
  ~/.opencode/bin/opencode run --auto --title "NN milestone" "$(cat prompts/NN-*.md)"
  ```

- Prompts are archived verbatim in [`prompts/`](prompts); raw OpenCode transcripts are in [`logs/`](logs). No secrets/keys are stored in the repo or logs.

## Milestones

| Prompt | Goal | Result | Tests | Commit |
|---|---|---|---|---|
| **1** — `01-scaffold-console.md` | Next.js 15 + TS scaffold, institutional console design system, static shell with all 7 nav views | Next.js 15.5.9 + React 19, `globals.css`, `ConsoleApp.tsx`, responsive 1440/390 shell, headless smoke, build passes | 5 | `7fdbf6e` |
| **2** — `02-crypto-db.md` | Crypto core, Zod validation, schema + PGlite/pg adapter | Genuine **ML-DSA-65 (FIPS 204) + Ed25519 hybrid** signing (both must verify), canonical JSON, SHA-256/SHA3-256, hashed API keys, AES-256-GCM envelope encryption; 12-table Postgres-compatible schema + `migrations/001_init.sql`; PGlite local/memory + `pg` production adapter | 18 | `c47544f` |
| **3** — `03-engine-runtime-seed.md` | Policy engine, runtime orchestration, audit chain, tenant isolation, registry, seed | Deterministic evaluator with reason codes/caps/approval semantics/human-approval re-check; transactional runtime: replay, pending approvals, velocity reservation, hybrid-signed short-lived receipts; hash-chained audit with dual hashes + hybrid-signed checkpoints every 5 events; tenant keys encrypted at rest; signed mandates; 4 seeded BFSI agents + 16 audit events + 2 pending approvals; sandbox tenant isolation | 42 | `a0d1d2a` |
| **4** — `04-api-auth.md` | Gateway + console API routes, auth, replay/rate limit | `/api/health`, `/api/v1/authorize`, `/api/v1/authorize/status`, `/api/v1/verify-receipt`; console APIs for overview, agents (create/status/rotate-key/signing-key), mandates (create/update/revoke), approvals (list/decision), audit (list/export/verify), kill switch; API-key auth with expiry + timestamp window ±120s + optional Ed25519 request signature; nonces claimed after auth; rate limits; middleware/security headers; `migrate`/`seed` scripts | 51 | `90dc3f2` |
| **5** — `05-console-ui.md` | Wire full console to live APIs | Overview KPIs/recent decisions/approval previews; Agents; Mandates with signature badge + create/edit/revoke; Approvals approve/deny with receipt modal; Audit pagination/verify/export; Kill Switch tenant + per-agent; API Playground with demo presets, decision/receipt panel, cURL/Node/Python snippets; sandbox banner; responsive desktop/mobile; screenshots captured | 62 | `61536e9` |
| **6** — `06-prod-hardening-docs.md` | Production hardening, owner auth, Docker/CI, docs, final QA | Config validation (`DDASHAGENT_MASTER_KEY` 32-byte base64, `DDASHAGENT_OWNER_SECRET`, `DATABASE_URL`); `/api/auth/owner` + logout + HttpOnly/SameSite/Secure owner/sandbox cookies; CSRF origin checks; agent key expiry/rotation tests; receipt tamper/expiry/wrong-amount tests; approval expiry/re-check/kill-switch tests; sandbox isolation tests; Dockerfile, docker-compose (Postgres 16), `.dockerignore`, GitHub Actions CI, bench script, `.env.example`; full README (481 lines), `SECURITY.md`, Apache-2.0 `LICENSE`; screenshots in `docs/screenshots/` | **85** | `cf06659` |

**Note:** Prompt 6's first run exited while editing tests; resumed with `opencode run -c` and it exited again after finishing most code/tests/docs. The remaining final verification (README already written, migrate/seed, production smoke, screenshots) was completed/confirmed outside the CLI and is recorded here. Logs: `logs/prompt-06.log`, `logs/prompt-06b.log`.

## Final verification (run by us after Prompt 6)

- `npm test` → **85 pass, 0 fail**
- `npm run lint` (`tsc --noEmit`) → passed
- `npm run build` (Next 15.5.9) → passed; all API routes dynamic, middleware compiled
- `npm run migrate` + `npm run seed` with temp `DDASHAGENT_PGLITE_DIR` → schema + 4 agents / 4 mandates / 2 pending approvals / 20 audit events
- Independent production-style smoke (`next start` on temp PGlite, `DDASHAGENT_OWNER_SECRET` test secret, owner login via `/api/auth/owner`):
  - `/api/health` → `200 {ok:true, db:"pglite", mode:"local-demo"}`
  - Owner login → `200`, `ag_owner` cookie; `GET /api/console/overview` → 4 agents, 2 pending approvals, `isOwner:true`
  - `issue_refund ₹18,000` (Payouts agent) → `200 PAUSE`, approval created
  - Approve approval → `200`, receipt issued; `/api/v1/verify-receipt` → `valid:true`
  - `payout ₹4,500` → `200 ALLOW`
  - `kyc_override` (KYC agent) → `200 BLOCK ACTION_NOT_ALLOWED`
  - Activate tenant kill switch → `payout ₹1,000` → `200 BLOCK KILL_SWITCH_ACTIVE`; release → normal
  - Audit verify → `200 ok:true`, 32 entries, 5+ checkpoints chain valid
- Production process note: `next start` does **not** auto-migrate; run `npm run migrate && npm run seed` first (documented in README). Local PGlite smoke used `DDASHAGENT_ALLOW_LOCAL_DEMO=1` so a generated master key could decrypt tenant keys; strict production requires real env secrets.

## What exists now

- **Console:** Overview, Agents, Mandates, Approvals, Audit Ledger, Kill Switch, API Playground — fully wired to real APIs.
- **Gateway API:** `POST /api/v1/authorize` (+ status poll), `POST /api/v1/verify-receipt`, `GET /api/health`.
- **Security model:** hybrid ML-DSA-65 + Ed25519 signatures; canonical JSON; SHA-256 + SHA3-256 hash-chained audit with signed checkpoints; AES-256-GCM envelope encryption for tenant keys and owner session secrets; hashed API keys with expiry/rotation; Ed25519 signed agent requests; replay nonces; ±120s timestamp window; row-locked daily velocity; human approvals with expiry + re-check; signed short-lived receipts; in-memory rate limits; owner/sandbox tenant isolation.
- **Deploy artifacts:** `Dockerfile`, `docker-compose.yml` (Postgres 16), CI workflow, migrations/seed scripts, bench script, env example.
- **Docs:** `README.md` (setup, architecture, API reference, threat model, honest RBI/MeitY wording and limitations), `SECURITY.md`, `LICENSE` (Apache-2.0), screenshots in `docs/screenshots/`.

## Known limitations

- Not a certified core-banking system; payment rail must enforce only on `decision=ALLOW` + verified receipt; needs HSM/KMS, independent penetration test, and bank/rail integration before live customer funds.
- In-memory rate limiting is single-instance; use a shared store for multi-instance deployments.
- Seed data (agents/mandates/audit events/approvals) is fabricated demo data, not real institutional records.
- Locked `next@15.5.9` has `npm audit` advisories flagged during milestone 1; upgrade after validating compatibility.
- No HSM integration yet; owner secret/env handling is file/env based.
