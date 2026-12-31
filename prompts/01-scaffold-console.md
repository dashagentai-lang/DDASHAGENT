You are building **AgentGuard** from scratch — an AI Agent Authorization, Mandate & Kill-Switch Engine for Indian fintech / BFSI teams — as a Next.js 15 + TypeScript console and API.

Work ONLY inside the current directory. Do NOT read, copy, or inspect any other folder/project on this machine. Build everything fresh.

## Milestone 1 — Next.js 15 scaffold + fintech console shell

1. **package.json** — name `agentguard`, private, version `0.1.0`, scripts:
   - `"dev": "next dev"`
   - `"build": "next build"`
   - `"start": "next start"`
   - `"lint": "tsc --noEmit"`
   - `"test": "AGENTGUARD_TEST=1 tsx --test tests/*.test.ts"`
   Dependencies (use these exact packages; run `npm install` yourself):
   - `next` `15.5.9`, `react` `19.1.0`, `react-dom` `19.1.0`
   - `@electric-sql/pglite` `^0.6.4`, `pg` `^8.23.1`
   - `zod` `^4.6.7`
   - `@noble/curves` `^2.5.2`, `@noble/hashes` `^2.5.1`, `@noble/post-quantum` `^0.8.1`
   Dev: `typescript` `^5`, `tsx` `^4.23.16`, `@types/node` `^20`, `@types/react` `^19`, `@types/react-dom` `^19`, `@types/pg` `^8.23.1`.
   No Tailwind/ESLint needed — use plain global CSS + system fonts; no Google fonts or external CDN assets (must build offline).

2. **Config files** — `tsconfig.json` (strict, Next.js 15 plugin, paths `@/*` → `./src/*`), `next.config.ts` (minimal, serverExternalPackages if needed for pg/pglite later), `.gitignore` (node_modules, .next, .env*, .pglite, dist), `.env.example` with commented placeholders only:
   `DATABASE_URL=`, `AGENTGUARD_MASTER_KEY=` (base64 32 bytes), `AGENTGUARD_OWNER_SECRET=`, `AGENTGUARD_PUBLIC_SANDBOX=1` — no real secrets.
   `README.md` stub: what AgentGuard is, architecture summary placeholder for later milestones, run commands (`npm install`, `npm run dev`, `npm test`, `npm run build`).

3. **App Router** — `src/app/layout.tsx` (metadata title “AgentGuard — AI Agent Authorization & Kill-Switch”, description, `lang="en"`, loads globals.css, body font system stack) and `src/app/page.tsx` rendering `<ConsoleApp />`.

4. **Design system `src/app/globals.css`** — polished institutional fintech/security console in **light** theme:
   - Clean white/slate surfaces (`#F8FAFC`, `#FFFFFF`), ink `#0F172A`, muted `#64748B`, **deep indigo** accent `#3730A3`/`#4F46E5` with soft tint `#EEF2FF`, emerald `#059669` for ALLOW/pass, amber `#D97706` for PAUSE/pending, red `#DC2626` for BLOCK/kill-switch; thin borders `#E2E8F0`; soft shadows; 8–14px radii; dense readable typography.
   - Component classes you will use later: app shell (`.app-shell`, `.sidebar`, `.main`), brand, `.nav`, `.nav-item` (+ active), `.topbar`, `.env-badge`, `.user-chip`, `.page-head`, `.kpi-grid`, `.kpi-card`, `.card`, `.card__head`, `.btn` / `.btn--primary` / `.btn--danger` / `.btn--ghost` / `.btn--sm`, `.badge` + variants `.badge--allow|pause|block|info|neutral`, `.table`, `.pill`, `.code-block`, `.tabs`, `.field`, `.form-grid`, `.empty-state`, `.modal-veil`, `.modal`, `.toast`, `.switch`, `.mono`, `.muted`, responsive breakpoints (stack sidebar/topbar on narrow screens). Accessible focus rings.

5. **Console shell `src/components/ConsoleApp.tsx`** — client component for now with local state only (no API calls yet, no crypto yet):
   - **Sidebar:** AgentGuard shield/hex logo + wordmark “AgentGuard” + small caption “Control plane for financial AI agents”. Workspace switcher-looking pill (`BFSI Workspace`, “Demo tenant”); navigation items with inline SVG icons and active state: Overview, Agents, Mandates, Approvals, Audit Ledger, Kill Switch, API Playground. Bottom footer card: “RBI RAAI · MeitY safeguards” caption + environment badge `PRODUCTION-HARDENED` (indigo) / version `v0.1.0`.
   - **Topbar:** page title (changes by active nav, e.g. “Overview”), subtitle, right side: environment badge `Local PGlite demo`, owner chip (“Owner · Debasish”), and a global emergency **Kill Switch** button (visual placeholder for now — clicking shows a toast “Kill-switch wiring arrives in milestone 3”).
   - **Overview page:** greeting “AgentGuard console”, description; 4 KPI cards: Active agents `4`, Decisions today `128`, Blocked / paused `7`, Pending approvals `2` (placeholder numbers for now) with small trend captions; a two-column section: “Live decision flow” diagram/table sketch showing Verify mandate → Policy caps → Velocity → Human approval → Receipt/decision, and “Recent decisions” table with mock rows (`issue_refund ₹18,000 · Payouts Agent · PAUSED`, `kyc_override · KYC Agent · BLOCKED`, `payout ₹4,500 · Collections Agent · ALLOWED`) with colored badges; a sample cURL card for `POST /api/v1/authorize`.
   - Other nav pages: simple polished placeholder cards (“Agents registry”, “Signed mandates”, “Approvals queue”, “Tamper-evident audit ledger”, “Kill-switch controls”, “API Playground”) with descriptive text and not-yet-wired disabled buttons; no dead links/errors.
   - Toast helper state in ConsoleApp (auto-hide 3.5s) for placeholder actions.
   - Fully responsive at 1440 and 390 px widths; no console errors; no external images.

6. **Test scaffold** — `tests/scaffold.test.ts` using `node:test` + `assert` (e.g. asserts package name/version and required design tokens exist in globals.css); run `npm test`.

After writing: run `npm install`, `npm run lint` (must pass tsc), `npm run build` (must succeed; if Next telemetry prompt, set `NEXT_TELEMETRY_DISABLED=1`), `npm test`; briefly start the built server on a test port (e.g. `PORT=3921 npm start`), `curl -sI http://127.0.0.1:3921/` expect 200, confirm HTML contains “AgentGuard”, then stop it; if possible take a 1440×900 headless screenshot and check no errors. Report files created, lint/build/test results, and what’s next (crypto/db/policy/API).
