Continue **AgentGuard** in this directory. Inspect the API routes and `src/lib/*` from previous milestones first; do not read/copy other folders. Next.js 15 App Router + TypeScript + plain CSS only (no external UI libs).

## Milestone 5 — wire the full console to live APIs and demo flows

Replace placeholder content in `src/components/ConsoleApp.tsx` (split into smaller components under `src/components/console/*` if helpful) with a fully functional, polished console backed by the real `/api/console/*` and `/api/v1/*` routes. Keep the existing visual system; extend `src/app/globals.css` with needed component styles. No external images/fonts; inline SVG icons; responsive 1440px and 390px.

### Shared client helpers
- `src/lib/client-api.ts` (client-safe fetch wrappers, no server imports): `apiGet`, `apiPost`, `apiPatch` returning typed `{ok, ...}` or throwing `ApiError(code,message,details,status)`; handle 401/403/404/409/429/500 gracefully with human messages.
- Session/viewer state: fetch `GET /api/console/overview` on mount; show loading skeletons/spinner; error card with Retry if boot fails; store `viewer` (`isOwner`, `tenantName`, `kind`, `sandbox`), `overview` data, and refresh helpers. If `viewer.isOwner === false` show a clear top/sidebar banner: **“Sample sandbox — this is an isolated copy; your actions won’t touch the owner workspace.”** (sandbox visitors can try all demo actions in their own tenant).

### Top bar + global kill switch
- Topbar title/subtitle changes per active nav; right side: environment badge (`Local PGlite demo` or `PostgreSQL` from health? can keep Local demo), viewer chip `Owner · <name>` or `Sandbox visitor`, and **Emergency Kill Switch** button.
- Kill-switch button reflects real tenant kill-switch state: when ON, topbar shows prominent red banner (“Tenant kill switch is ACTIVE — all agent actions are blocked”) and button becomes “Release kill switch” (owner confirms? include confirm modal for toggling either way with optional reason). Clicking calls `POST /api/console/kill-switch {active, scope:"tenant", reason}` → refresh overview + audit; errors send toast.
- Banner/strip when tenant switch active on every page.

### Overview page
- KPI cards live from `overview.kpis`: Active agents, Decisions today, Blocked / paused, Pending approvals (maybe ALLOWED today as subcaption).
- “Live decision flow” visual: steps Verify mandate → Policy caps → Velocity → Human approval → Signed receipt; small caption.
- **Recent decisions** table from `overview.recentDecisions`: time, agent name, action + amount (₹ Indian formatting), decision badge (ALLOWED green / PAUSED amber / BLOCKED red), reason codes summary, request id mono, link/button to open in API Playground? at least readable.
- **Agents snapshot** cards for `overview.agents`: name, kind, status badge, mandate summary (caps/threshold), key prefix/last4, quick link to Agents page.
- **Pending approvals** preview list (first 3) with inline Approve / Deny buttons calling `POST /api/console/approvals/[id]/decision` (reason optional via confirm; if 409 recheck/expired, show error + refresh) and link to Approvals page.
- Embed **Demo simulator** quick actions from `overview.demoActions` (presets like`issue_refund ₹18,000`, `payout ₹4,500`, `kyc_override`, `credit_limit_change ₹75,000`): clicking runs them via Playground logic and displays result in a result panel (decision badge, reasons, receipt/approval); after evaluation refresh overview/approvals/audit.

### Agents page (`active === "agents"`)
- Table/cards for all agents from `overview.agents` (or `GET /api/console/agents`): name + description, kind, status badge (active/paused/revoked), mandate summary (allowed actions, per-txn/daily caps, approval threshold, risk tier), API key `prefix…last4`, expiry date, request-signature required pill; actions:
  - **Rotate API key** (`POST /api/console/agents/[id]/rotate-key`) → modal shows the new raw key **once** with copy button and warning; refresh agents.
  - **Pause/Activate** (`PATCH /api/console/agents/[id]` status) with toast; **Revoke?** if API supports; disable when revoked.
  - Per-agent **Kill switch** toggle in Kill Switch page (or quick toggle here).
  - Create agent modal (`POST /api/console/agents`) with name/kind/description; on success show raw API key once in modal; refresh.
- Show empty state if none.

### Mandates page (`active === "mandates"`)
- List mandates from `GET /api/console/mandates` (or overview `mandates` if included; if not in overview, fetch when page opens): name, agent name, status badge (active/revoked/expired), risk tier, allowed actions chips, per-txn cap / daily cap / monthly cap, approval threshold, require-human actions, valid dates, **signed verification badge** (from `signatureValid`/verify API—if API doesn't return, call a route or show signature present; inspect routes), version.
- Actions: **Revoke mandate** (`POST /api/console/mandates/[id]/revoke` with reason confirm), **Edit / New mandate** modal (`POST /api/console/mandates`, `PATCH /api/console/mandates/[id]`): pick agent, name, allowed actions (multi-select/check from ACTION_CATALOG or comma input), caps (number inputs), approval threshold, require-human actions, risk tier, valid_until optional; submit → refresh; display validation errors inline. If PATCH route wasn't built, add or at least support Create + Revoke (inspect API first).
- Show mandate signature verification result per mandate (e.g., small “Hybrid signature valid” emerald pill) if available from registry/verify route; else add `signatureValid` to list API.

### Approvals page (`active === "approvals"`)
- Tabs/filter: Pending / All. Fetch `GET /api/console/approvals?status=...`; show policy reasons, request_id, agent, action+amount, requested/expires timestamps, live countdown or "expired" state; when expired show and refresh.
- Approve / Deny buttons (Deny with optional reason prompt/modal) → `POST /api/console/approvals/[id]/decision`; success shows toast + if approve and receipt issued show receipt modal (`receipt_id`, action/amount, expires_at, signature algorithm/prefix, copy receipt id) + refresh overview/approvals/audit. On 409 (expired or recheck failed) show clear message with reasons and refresh.
- Empty state “No pending approvals”.

### Audit Ledger page (`active === "audit"`)
- Fetch audit events `GET /api/console/audit?limit=50` (paginate with Load more using beforeSeq); table columns seq, time, event type/actor, summary/action/amount/decision badge, entry hash prefix (monospace, full hash on hover/title), checkpoint indicator when `checkpoint_signature` present; expandable row maybe shows prev_hash/sha3/signature summary.
- **Verify chain** button → `POST /api/console/audit/verify` → show emerald “Chain valid · N entries · M checkpoints” or red errors list; **Export JSON** / **Export CSV** buttons download from `/api/console/audit/export?format=json|csv` (use anchor or fetch blob; ensure filename); refresh after mutations.
- Clear note: SHA-256 + SHA3-256 hash chain, hybrid-signed checkpoints; no fake “RBI compliance” claim.

### Kill Switch page (`active === "kill")
- Tenant-wide card: current state, reason, last updated; switch/toggle with confirm modal + reason; calls API.
- Per-agent list with status and toggle to activate/release per-agent kill switch (`POST /api/console/kill-switch {scope:"agent", agent_id, active, reason}`); show colored state; refresh overview/audit.
- Explain clearly that active switch blocks all agent actions regardless of mandate/approval.

### API Playground (`active === "api"`)
- Left: request builder form: Agent select (from overview.agents active), Action select (preset list from ACTION_CATALOG/demo plus custom), Amount (₹ integer), Rail optional, Counterparty optional, Description optional; auto-generated unique `request_id` (editable, e.g. `req_ui_<time>`); button **Send authorization request** → `POST /api/v1/authorize` as operator with `{agent_id, request_id, action, amount, rail?, counterparty?, description?}` (same-origin cookie). Show loading; result panel:
  - big decision badge ALLOWED / PAUSED / BLOCKED, `proceed` status, `reasons` list with code + message, authorization_id, request_id, approval info (if PAUSED) and button “Go to approvals”, receipt details (receipt_id, expires_at, copy button) if ALLOWED.
  - After result refresh overview/approvals/audit and maybe keep result visible.
- Right: quick presets cards (issue_refund ₹18,000 → expect PAUSE; payout ₹4,500 → ALLOW; kyc_override → BLOCK; credit_limit_change ₹75,000 → PAUSE; send_collections_message → ALLOW) generated from overview.demoActions; clicking fills form and/or runs directly.
- Code snippet tabs cURL / Node / Python showing `POST /api/v1/authorize` with `x-agent-key` placeholder (or “operator session cookie in console”), request body JSON and sample response shape; copy button.
- If agent currently has kill switch active / revoked, show warning in form.

### Polish, accessibility, states
- All tables/cards must handle empty/loading/error; no dead buttons; destructive actions confirm; forms validate client-side and display server field errors; toasts auto-hide (~3.5s) with `role=status`; modals trap Escape/backdrop click and have accessible labels; buttons disabled while pending.
- Keep existing navigation and visual style; all copy professional English (bilingual not required for AgentGuard).
- Mobile 390px: sidebar collapses to top nav or horizontal scroll; tables become stacked cards or horizontally scrollable; no overflow.
- Ensure no hydration mismatches (client-only data fetching; stable initial state). No `window` use during SSR.

### Verification (must actually run)
- `npm test` (existing 42 tests + any new helper tests — e.g. formatting/amount/client helpers), `npm run lint`, `npm run build` all pass.
- Real production smoke (build + start on test port, fresh temp PGlite dir via env support if present else remove `.pglite`), using **headless Chrome with JS + cookies** (CDP/script, no external libs needed):
  1. Load `/` → console renders Overview with 4 agents, 2 pending approvals, live KPIs; check zero console errors/page errors/exceptions/failed requests.
  2. Playground preset `issue_refund ₹18,000` (Payouts) → returns **PAUSED** with approval id; Overview/Approvals shows the new pending approval.
  3. Approvals → Approve that approval → response ALLOW + receipt modal; verify receipt appears; Overview pending reduced; audit event added.
  4. Playground `payout ₹4,500` → **ALLOWED** with receipt; `kyc_override` → **BLOCKED** (action not allowed); `credit_limit_change ₹75,000` for underwriting → **PAUSED**.
  5. Kill Switch → activate tenant switch (confirm) → topbar banner appears → next `payout ₹1,000` returns **BLOCKED** with kill switch reason → release switch → payout allowed again.
  6. Audit Ledger → shows events, Verify chain shows valid, Export JSON triggers download/fetch 200; rotate an agent key modal shows new raw key once.
  7. Sandbox check if feasible: with `AGENTGUARD_PUBLIC_SANDBOX=1` start, clear cookies, reload → sandbox banner + isolated seeded data; owner/other sandbox not visible (can be verified via API); stop server and clean temp PGlite.
- Capture desktop (1440×900) and mobile (390×844) screenshots for Overview, Approvals, Playground result, Audit; inspect/verify layout; report file paths. Stop server.
- Final report: pages/features wired, API endpoints used, new tests count, smoke checks results, remaining production hardening (Docker/migrate/env strictness/docs).
