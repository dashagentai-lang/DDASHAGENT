# AgentGuard

**AI Agent Authorization, Mandate & Kill-Switch Engine** for Indian fintech and BFSI teams.

AgentGuard is a control plane that sits between autonomous AI agents and the financial rails they call. It verifies an agent's signed mandate, evaluates deterministic policy caps and velocity limits, pauses high-risk actions for human approval, and records every decision in a tamper-evident audit ledger. A workspace-wide kill switch gives operators a fast, auditable stop.

## Architecture

> Milestone 1 ships the Next.js 15 console shell with static demo data. The architecture summary below will be expanded as the backend modules land.

- **Console + API** — Next.js 15 App Router, React 19, TypeScript (strict)
- **Storage (planned)** — embedded PGlite locally, PostgreSQL via `pg` in production
- **Cryptography (planned)** — Ed25519 and ML-DSA mandates, receipts, and audit anchoring via `@noble/*`
- **Validation (planned)** — `zod` request and policy schemas
- **Decision path (planned)** — verify mandate → policy caps → velocity → human approval → receipt, persisted to the audit ledger

Milestone 1 includes the responsive institutional console shell, placeholder module surfaces, and the scaffold test suite. API routes, database migrations, signing, policy evaluation, and live kill-switch wiring arrive in later milestones.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # scaffold + design-system checks
npm run lint       # TypeScript, no emit
npm run build      # production build
npm start          # serve the production build
```

No external fonts, CDNs, or images are required; everything runs offline after install.

## Environment

Copy `.env.example` to `.env.local` when later milestones need configuration. Every placeholder is empty by default except the opt-in public sandbox flag.
