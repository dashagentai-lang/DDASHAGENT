"use client";

import { useEffect, useState } from "react";

type PageKey =
  | "overview"
  | "agents"
  | "mandates"
  | "approvals"
  | "audit"
  | "kill-switch"
  | "playground";

type IconName =
  | "overview"
  | "agents"
  | "mandates"
  | "approvals"
  | "audit"
  | "kill"
  | "playground"
  | "shield"
  | "shieldCheck"
  | "building"
  | "chevronDown"
  | "check"
  | "arrowRight"
  | "trendUp"
  | "clock"
  | "alert"
  | "pause"
  | "lock";

type KpiTone = "indigo" | "emerald" | "red" | "amber";
type TrendTone = "up" | "danger" | "warn";
type FlowState = "done" | "pending" | "idle";
type DecisionTone = "allow" | "pause" | "block";
type PlaceholderPageKey = Exclude<PageKey, "overview">;

type ToastState = {
  id: number;
  message: string;
};

type NavItem = {
  key: PageKey;
  label: string;
  icon: IconName;
};

type Kpi = {
  label: string;
  value: string;
  icon: IconName;
  tone: KpiTone;
  trend: string;
  trendTone: TrendTone;
  note: string;
};

type PlaceholderConfig = {
  eyebrow: string;
  heading: string;
  description: string;
  cardTitle: string;
  cardText: string;
  icon: IconName;
  primaryAction: string;
  secondaryAction: string;
  note: string;
  capabilities: { title: string; text: string }[];
};

const NAV_ITEMS: NavItem[] = [
  { key: "overview", label: "Overview", icon: "overview" },
  { key: "agents", label: "Agents", icon: "agents" },
  { key: "mandates", label: "Mandates", icon: "mandates" },
  { key: "approvals", label: "Approvals", icon: "approvals" },
  { key: "audit", label: "Audit Ledger", icon: "audit" },
  { key: "kill-switch", label: "Kill Switch", icon: "kill" },
  { key: "playground", label: "API Playground", icon: "playground" },
];

const PAGE_META: Record<PageKey, { title: string; subtitle: string }> = {
  overview: {
    title: "Overview",
    subtitle: "Command center for agent authorization, approvals, and audit.",
  },
  agents: {
    title: "Agents",
    subtitle: "Register, inspect, and revoke AI agents operating in this workspace.",
  },
  mandates: {
    title: "Mandates",
    subtitle: "Scoped, signed permissions that bound what each agent can do.",
  },
  approvals: {
    title: "Approvals",
    subtitle: "Human review queue for high-value and high-risk agent actions.",
  },
  audit: {
    title: "Audit Ledger",
    subtitle: "Hash-chained, tamper-evident record of every authorization decision.",
  },
  "kill-switch": {
    title: "Kill Switch",
    subtitle: "Freeze agent activity across the workspace from one control.",
  },
  playground: {
    title: "API Playground",
    subtitle: "Compose, trace, and test authorization requests against the gateway.",
  },
};

const KPIS: Kpi[] = [
  {
    label: "Active agents",
    value: "4",
    icon: "agents",
    tone: "indigo",
    trend: "+1 this week",
    trendTone: "up",
    note: "All mandates verified",
  },
  {
    label: "Decisions today",
    value: "128",
    icon: "shieldCheck",
    tone: "emerald",
    trend: "+12.4% vs. yesterday",
    trendTone: "up",
    note: "Rolling 24-hour window",
  },
  {
    label: "Blocked / paused",
    value: "7",
    icon: "alert",
    tone: "red",
    trend: "5 blocked · 2 paused",
    trendTone: "danger",
    note: "Stopped before settlement",
  },
  {
    label: "Pending approvals",
    value: "2",
    icon: "approvals",
    tone: "amber",
    trend: "Oldest waiting 14 min",
    trendTone: "warn",
    note: "Maker–checker review required",
  },
];

const FLOW_STEPS: {
  step: string;
  stage: string;
  title: string;
  detail: string;
  state: FlowState;
}[] = [
  {
    step: "1",
    stage: "Identity",
    title: "Verify mandate",
    detail: "Agent DID + signed scope",
    state: "done",
  },
  {
    step: "2",
    stage: "Bounds",
    title: "Policy caps",
    detail: "Amount, purpose, rail",
    state: "done",
  },
  {
    step: "3",
    stage: "Rate",
    title: "Velocity",
    detail: "Daily and hourly limits",
    state: "done",
  },
  {
    step: "4",
    stage: "Oversight",
    title: "Human approval",
    detail: "Maker–checker above ₹10,000",
    state: "pending",
  },
  {
    step: "5",
    stage: "Proof",
    title: "Receipt / decision",
    detail: "Hash-chained audit entry",
    state: "idle",
  },
];

const RECENT_DECISIONS: {
  action: string;
  agent: string;
  amount: string;
  decision: string;
  tone: DecisionTone;
  time: string;
}[] = [
  {
    action: "issue_refund",
    agent: "Payouts Agent",
    amount: "₹18,000",
    decision: "PAUSED",
    tone: "pause",
    time: "2 min ago",
  },
  {
    action: "kyc_override",
    agent: "KYC Agent",
    amount: "—",
    decision: "BLOCKED",
    tone: "block",
    time: "6 min ago",
  },
  {
    action: "payout",
    agent: "Collections Agent",
    amount: "₹4,500",
    decision: "ALLOWED",
    tone: "allow",
    time: "9 min ago",
  },
];

const CURL_SAMPLE = [
  "curl -s -X POST http://localhost:3000/api/v1/authorize \\",
  '  -H "Authorization: Bearer $AGENTGUARD_API_KEY" \\',
  '  -H "Content-Type: application/json" \\',
  "  -d '{",
  '    "agent_id": "agt_payouts_01",',
  '    "mandate_id": "mnd_7f3a9c",',
  '    "action": "issue_refund",',
  '    "amount": 18000,',
  '    "currency": "INR",',
  '    "beneficiary": "acct_9x2k"',
  "  }'",
].join("\n");

const PLACEHOLDERS: Record<PlaceholderPageKey, PlaceholderConfig> = {
  agents: {
    eyebrow: "Identity & registry",
    heading: "Agents registry",
    description:
      "Every AI agent gets a verifiable identity and a tightly scoped mandate before it can move money. Register agents, inspect their live permissions, and revoke access instantly.",
    cardTitle: "Registry workspace",
    cardText:
      "This surface will list every agent with its key fingerprint, mandate status, environment, and most recent decision. Registration and revocation controls remain disabled until identity and persistence are wired.",
    icon: "agents",
    primaryAction: "Register agent",
    secondaryAction: "Export registry",
    note: "Preview only. Buttons unlock after the crypto and database milestones.",
    capabilities: [
      {
        title: "Verifiable identity",
        text: "Ed25519 and ML-DSA keypairs with DID-style identifiers and rotation.",
      },
      {
        title: "Environment isolation",
        text: "Separate sandbox, staging, and production agents with independent credentials.",
      },
      {
        title: "Instant revocation",
        text: "Disable one agent without redeploying or disturbing other workloads.",
      },
    ],
  },
  mandates: {
    eyebrow: "Signed authority",
    heading: "Signed mandates",
    description:
      "Capabilities are granted explicitly, bounded numerically, and signed by the owner. An agent can never act beyond the mandate it presents.",
    cardTitle: "Mandate workbench",
    cardText:
      "Owners will draft action scopes, preview numeric caps, and issue signed credentials from this workbench. Until then, the preview shows the guardrails every mandate will carry.",
    icon: "mandates",
    primaryAction: "Issue mandate",
    secondaryAction: "View schema",
    note: "Preview only. Mandate signing arrives with the cryptography milestone.",
    capabilities: [
      {
        title: "Scoped permissions",
        text: "Explicit action allow-lists for payouts, refunds, KYC overrides, and collections.",
      },
      {
        title: "Numeric guardrails",
        text: "Per-transaction, daily, and velocity caps recorded in paise.",
      },
      {
        title: "Expiry & delegation",
        text: "Time-boxed mandates with non-escalating, revocable sub-mandates.",
      },
    ],
  },
  approvals: {
    eyebrow: "Human oversight",
    heading: "Approvals queue",
    description:
      "High-risk or above-threshold actions pause for a human decision. Approvers see the full context, policy reason, and a tamper-evident receipt.",
    cardTitle: "Review workspace",
    cardText:
      "Paused requests will appear here with policy reason, counterparty context, and maker–checker status. Approve and reject actions will write signed receipts to the ledger.",
    icon: "approvals",
    primaryAction: "Approve selected",
    secondaryAction: "Configure routing",
    note: "Preview only. Queue actions arrive with the policy and API milestones.",
    capabilities: [
      {
        title: "Maker–checker",
        text: "Dual control for treasury moves, refunds, and exception overrides.",
      },
      {
        title: "Risk context",
        text: "Counterparty, velocity history, and policy rationale in one view.",
      },
      {
        title: "Audited decisions",
        text: "Approve or reject with a signed, immutable timestamp.",
      },
    ],
  },
  audit: {
    eyebrow: "Evidence trail",
    heading: "Tamper-evident audit ledger",
    description:
      "Every request, policy evaluation, approval, and kill-switch event is written to a hash-chained ledger you can verify independently.",
    cardTitle: "Ledger explorer",
    cardText:
      "Auditors will filter decisions, trace hash links, and export signed evidence bundles from this explorer. Verification controls light up once the ledger and receipt chain are live.",
    icon: "audit",
    primaryAction: "Verify chain",
    secondaryAction: "Export evidence",
    note: "Preview only. Ledger persistence and hashing arrive in the database milestone.",
    capabilities: [
      {
        title: "Hash chaining",
        text: "Each entry commits to the digest of the entry before it.",
      },
      {
        title: "Receipt lookup",
        text: "Resolve any decision by receipt ID in seconds.",
      },
      {
        title: "Evidence bundles",
        text: "Signed exports for RBI, internal audit, and incident reviews.",
      },
    ],
  },
  "kill-switch": {
    eyebrow: "Emergency controls",
    heading: "Kill-switch controls",
    description:
      "Freeze all agent activity, a single agent, or one capability lane in under a second — with a four-eyes rollback path.",
    cardTitle: "Freeze controls",
    cardText:
      "Operators will freeze the workspace, one agent, or a capability lane with a reason code and a four-eyes rollback path. Arming stays disabled until gateway enforcement is wired.",
    icon: "kill",
    primaryAction: "Arm kill switch",
    secondaryAction: "Configure scope",
    note: "Preview only. Emergency arming is intentionally disabled in milestone 1.",
    capabilities: [
      {
        title: "Workspace freeze",
        text: "Stop every agent and revoke in-flight authorizations.",
      },
      {
        title: "Scoped isolation",
        text: "Quarantine one agent, rail, or action family.",
      },
      {
        title: "Rehearsed recovery",
        text: "Two-person re-arm with reason codes and an audit trail.",
      },
    ],
  },
  playground: {
    eyebrow: "Developer tools",
    heading: "API Playground",
    description:
      "Compose an authorization request, inspect the policy trace, and learn the verdict codes before writing a line of integration code.",
    cardTitle: "Request composer",
    cardText:
      "This playground will compile a signed request, run it through the policy pipeline in sandbox mode, and return the trace and receipt. Send stays disabled until the API is live.",
    icon: "playground",
    primaryAction: "Send request",
    secondaryAction: "Save test case",
    note: "Preview only. Requests run once the authorization API lands.",
    capabilities: [
      {
        title: "Request builder",
        text: "Select an agent, mandate, action, amount, and beneficiary.",
      },
      {
        title: "Policy trace",
        text: "See which rule produced ALLOW, PAUSE, or BLOCK.",
      },
      {
        title: "Receipt inspector",
        text: "Inspect the signed decision receipt and its audit reference.",
      },
    ],
  },
};

function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <svg
      className="brand__mark"
      width={size}
      height={size}
      viewBox="0 0 44 44"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="ag-brand-gradient"
          x1="6"
          y1="3"
          x2="38"
          y2="41"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#4F46E5" />
          <stop offset="1" stopColor="#312E81" />
        </linearGradient>
      </defs>
      <path
        d="M22 2.8 39 12.4v19.2L22 41.2 5 31.6V12.4L22 2.8Z"
        fill="url(#ag-brand-gradient)"
      />
      <path
        d="M22 2.8 39 12.4v19.2L22 41.2 5 31.6V12.4L22 2.8Z"
        stroke="#C7D2FE"
        strokeOpacity="0.45"
        strokeWidth="1"
      />
      <path
        d="M22 10.5 31.2 14.3v6.3c0 5.5-3.5 9.8-9.2 11.8-5.7-2-9.2-6.3-9.2-11.8v-6.3L22 10.5Z"
        fill="#FFFFFF"
        fillOpacity="0.15"
        stroke="#FFFFFF"
        strokeOpacity="0.9"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="m17.8 21.7 3 3 5.6-6.2"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Icon({
  name,
  size = 18,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  let content;

  switch (name) {
    case "overview":
      content = (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </>
      );
      break;
    case "agents":
      content = (
        <>
          <rect x="4" y="8" width="16" height="11" rx="2.5" />
          <path d="M12 4.6V8" />
          <circle cx="12" cy="3.4" r="1" />
          <circle cx="9" cy="12.6" r="0.85" fill="currentColor" stroke="none" />
          <circle cx="15" cy="12.6" r="0.85" fill="currentColor" stroke="none" />
          <path d="M9.4 15.8h5.2" />
        </>
      );
      break;
    case "mandates":
      content = (
        <>
          <path d="M7 3h8l3.5 3.5V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
          <path d="M15 3v3.5h3.5" />
          <path d="m9 14.5 2.1 2.1 4-4.4" />
        </>
      );
      break;
    case "approvals":
      content = (
        <>
          <circle cx="9" cy="7.2" r="3.2" />
          <path d="M3 20v-1.4a4.2 4.2 0 0 1 4.2-4.2h3.6" />
          <path d="m15.5 14.6 2.1 2.1 3.9-4.3" />
        </>
      );
      break;
    case "audit":
      content = (
        <>
          <rect x="5.5" y="3" width="13.5" height="18" rx="2" />
          <path d="M9.5 3v18" />
          <path d="M12.5 8h3.5M12.5 12h3.5" />
          <path d="M3 7h2.5M3 12h2.5M3 17h2.5" />
        </>
      );
      break;
    case "kill":
      content = (
        <>
          <path d="M12 2.8v8.7" />
          <path d="M18.1 6.2a8.3 8.3 0 1 1-12.2 0" />
        </>
      );
      break;
    case "playground":
      content = (
        <>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d="m7 9.5 3 2.5-3 2.5" />
          <path d="M12.5 15h4" />
        </>
      );
      break;
    case "shield":
      content = <path d="M12 3 19 6v5.4c0 4.5-2.8 8.2-7 9.7-4.2-1.5-7-5.2-7-9.7V6l7-3Z" />;
      break;
    case "shieldCheck":
      content = (
        <>
          <path d="M12 3 19 6v5.4c0 4.5-2.8 8.2-7 9.7-4.2-1.5-7-5.2-7-9.7V6l7-3Z" />
          <path d="m9 11.9 2.1 2.1 4.1-4.5" />
        </>
      );
      break;
    case "building":
      content = (
        <>
          <path d="M3.5 21h17" />
          <path d="M5.5 21V8.2L12 4l6.5 4.2V21" />
          <path d="M9.5 21v-5h5v5" />
          <path d="M9.5 11.2h.01M12 11.2h.01M14.5 11.2h.01" />
        </>
      );
      break;
    case "chevronDown":
      content = <path d="m6 9 6 6 6-6" />;
      break;
    case "check":
      content = <path d="m5 12.5 4.3 4.3L19 7.2" />;
      break;
    case "arrowRight":
      content = (
        <>
          <path d="M4 12h15" />
          <path d="m13 6 6 6-6 6" />
        </>
      );
      break;
    case "trendUp":
      content = (
        <>
          <path d="m3 17 6-6 4 4 7-8" />
          <path d="M14 7h6v6" />
        </>
      );
      break;
    case "clock":
      content = (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3.2 2" />
        </>
      );
      break;
    case "alert":
      content = (
        <>
          <path d="M12 3.6 21.3 19.8H2.7L12 3.6Z" />
          <path d="M12 9.3v4.2" />
          <path d="M12 16.6h.01" />
        </>
      );
      break;
    case "pause":
      content = (
        <>
          <rect x="6" y="4.5" width="4" height="15" rx="1.2" />
          <rect x="14" y="4.5" width="4" height="15" rx="1.2" />
        </>
      );
      break;
    case "lock":
      content = (
        <>
          <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
          <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
        </>
      );
      break;
  }

  return (
    <svg
      className={className ? `icon ${className}` : "icon"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {content}
    </svg>
  );
}

function Overview({ onNavigate }: { onNavigate: (page: PageKey) => void }) {
  return (
    <>
      <section className="page-head" aria-labelledby="overview-heading">
        <div className="page-head__text">
          <span className="eyebrow">Command center</span>
          <h2 className="page-head__title" id="overview-heading">
            AgentGuard console
          </h2>
          <p className="page-head__desc">
            Authorize, constrain, and audit every rupee-moving action your AI agents take — from
            signed mandate to tamper-evident receipt.
          </p>
        </div>
        <div className="page-head__actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => onNavigate("approvals")}
          >
            <Icon name="approvals" size={15} />
            Review approvals
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => onNavigate("playground")}
          >
            <Icon name="playground" size={15} />
            API Playground
          </button>
        </div>
      </section>

      <section className="kpi-grid" aria-label="Workspace snapshot">
        {KPIS.map((kpi) => (
          <article className={`kpi-card kpi-card--${kpi.tone}`} key={kpi.label}>
            <div className="kpi-card__top">
              <span className="kpi-card__label">{kpi.label}</span>
              <span className="kpi-card__icon">
                <Icon name={kpi.icon} size={16} />
              </span>
            </div>
            <div className="kpi-card__value">{kpi.value}</div>
            <div className="kpi-card__foot">
              <span className={`kpi-card__trend kpi-card__trend--${kpi.trendTone}`}>
                <Icon
                  name={
                    kpi.trendTone === "up"
                      ? "trendUp"
                      : kpi.trendTone === "danger"
                        ? "alert"
                        : "clock"
                  }
                  size={13}
                />
                {kpi.trend}
              </span>
              <span className="kpi-card__note">{kpi.note}</span>
            </div>
          </article>
        ))}
      </section>

      <div className="overview-grid">
        <section className="card flow-card" aria-labelledby="flow-heading">
          <div className="card__head">
            <div className="card__head-main">
              <h3 className="card__title" id="flow-heading">
                Live decision flow
              </h3>
              <p className="card__desc">
                Every request follows one deterministic path from mandate to receipt.
              </p>
            </div>
            <div className="card__head-side">
              <span className="pill pill--indigo">
                <span className="pill__dot" />
                Deterministic
              </span>
            </div>
          </div>
          <div className="card__body">
            <div className="flow" role="list" aria-label="Authorization decision pipeline">
              {FLOW_STEPS.map((step, index) => (
                <div
                  className={`flow-step flow-step--${step.state}`}
                  role="listitem"
                  key={step.title}
                >
                  <div className="flow-step__rail" aria-hidden="true">
                    <span className="flow-step__node">
                      {step.state === "done" ? <Icon name="check" size={13} /> : step.step}
                    </span>
                    {index < FLOW_STEPS.length - 1 ? (
                      <span className="flow-step__connector" />
                    ) : null}
                  </div>
                  <div className="flow-step__body">
                    <span className="flow-step__tag">{step.stage}</span>
                    <span className="flow-step__title">{step.title}</span>
                    <span className="flow-step__note">{step.detail}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="flow__gap" />
            <div className="flow-summary">
              <Icon name="pause" size={14} />
              <span>
                <strong>Example in flight:</strong> issue_refund for ₹18,000 is paused at Human
                approval — maker–checker is required above ₹10,000.
              </span>
            </div>
          </div>
        </section>

        <section className="card recent-card" aria-labelledby="recent-heading">
          <div className="card__head">
            <div className="card__head-main">
              <h3 className="card__title" id="recent-heading">
                Recent decisions
              </h3>
              <p className="card__desc">Latest authorization outcomes across the workspace.</p>
            </div>
            <div className="card__head-side">
              <span className="pill">
                <span className="pill__dot" />
                Sample data
              </span>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table table--decisions">
              <caption className="sr-only">Recent authorization decisions</caption>
              <thead>
                <tr>
                  <th scope="col">Action</th>
                  <th scope="col">Agent</th>
                  <th scope="col">Amount</th>
                  <th scope="col" className="cell-decision">
                    Decision
                  </th>
                </tr>
              </thead>
              <tbody>
                {RECENT_DECISIONS.map((row) => (
                  <tr key={`${row.action}-${row.time}`}>
                    <td>
                      <span className="cell-action mono">{row.action}</span>
                      <span className="cell-sub">{row.time}</span>
                    </td>
                    <td>
                      <span className="cell-agent">{row.agent}</span>
                    </td>
                    <td>
                      <span
                        className={`cell-amount mono${
                          row.amount === "—" ? " cell-amount--muted" : ""
                        }`}
                      >
                        {row.amount}
                      </span>
                    </td>
                    <td className="cell-decision">
                      <span className={`badge badge--${row.tone}`}>
                        <span className="badge__dot" />
                        {row.decision}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card__foot">
            <span className="card__foot-note">Showing 3 of 128 decisions today</span>
            <button type="button" className="link-btn" onClick={() => onNavigate("audit")}>
              Open ledger
              <Icon name="arrowRight" size={13} />
            </button>
          </div>
        </section>

        <section className="card overview-grid__wide" aria-labelledby="api-heading">
          <div className="card__head">
            <div className="card__head-main">
              <h3 className="card__title" id="api-heading">
                Authorize with one API call
              </h3>
              <p className="card__desc">
                Send a signed agent action to the gateway and receive a deterministic verdict.
              </p>
            </div>
            <div className="card__head-side">
              <span className="pill pill--indigo mono">POST /api/v1/authorize</span>
            </div>
          </div>
          <div className="api-grid">
            <div className="code-block">
              <div className="code-block__bar">
                <span className="code-block__dots" aria-hidden="true">
                  <span className="code-block__dot" />
                  <span className="code-block__dot" />
                  <span className="code-block__dot" />
                </span>
                <span className="code-block__label">authorize.sh</span>
                <span className="code-block__tag">bash</span>
              </div>
              <pre>
                <code>{CURL_SAMPLE}</code>
              </pre>
            </div>
            <div className="api-notes">
              <div className="api-note">
                <span className="api-note__num">01</span>
                <div>
                  <p className="api-note__title">Present the mandate</p>
                  <p className="api-note__text">
                    Pass the agent, mandate, action, amount, and beneficiary in one JSON body.
                  </p>
                </div>
              </div>
              <div className="api-note">
                <span className="api-note__num">02</span>
                <div>
                  <p className="api-note__title">Read the verdict</p>
                  <p className="api-note__text">
                    ALLOW returns a signed receipt, PAUSE routes to human approval, and BLOCK
                    returns a reason code.
                  </p>
                </div>
              </div>
              <div className="api-note">
                <span className="api-note__num">03</span>
                <div>
                  <p className="api-note__title">Verify and reconcile</p>
                  <p className="api-note__text">
                    Receipts are hash-chained so finance and audit can independently verify every
                    decision.
                  </p>
                </div>
              </div>
              <div className="api-callout">
                <Icon name="lock" size={14} />
                <span>
                  <strong>Scaffold preview:</strong> this endpoint is not live in milestone 1.
                  Wire-up follows with the crypto, policy, and ledger persistence modules.
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}

function PlaceholderPage({ page }: { page: PlaceholderPageKey }) {
  const config = PLACEHOLDERS[page];

  return (
    <>
      <section className="page-head" aria-labelledby="module-heading">
        <div className="page-head__text">
          <span className="eyebrow">{config.eyebrow}</span>
          <h2 className="page-head__title" id="module-heading">
            {config.heading}
          </h2>
          <p className="page-head__desc">{config.description}</p>
        </div>
        <div className="page-head__actions">
          <span className="pill">
            <span className="pill__dot" />
            Not wired in milestone 1
          </span>
        </div>
      </section>

      <div className="placeholder-grid">
        <section className="card placeholder-card" aria-labelledby="placeholder-title">
          <div className="card__body">
            <div className="placeholder-icon">
              <Icon name={config.icon} size={25} />
            </div>
            <span className="pill pill--indigo">
              <span className="pill__dot" />
              Module scaffolded
            </span>
            <h3 className="placeholder-title" id="placeholder-title">
              {config.cardTitle}
            </h3>
            <p className="placeholder-desc">{config.cardText}</p>
            <div className="placeholder-actions">
              <button type="button" className="btn btn--primary" disabled>
                <Icon name={config.icon} size={15} />
                {config.primaryAction}
              </button>
              <button type="button" className="btn btn--ghost" disabled>
                {config.secondaryAction}
              </button>
            </div>
            <p className="placeholder-note">
              <Icon name="lock" size={13} />
              <span>{config.note}</span>
            </p>
          </div>
        </section>

        <section className="card placeholder-preview" aria-labelledby="capabilities-title">
          <div className="card__head">
            <div className="card__head-main">
              <h3 className="card__title" id="capabilities-title">
                Planned capabilities
              </h3>
              <p className="card__desc">What this module unlocks once wired to the gateway.</p>
            </div>
            <div className="card__head-side">
              <span className="pill">Next milestones</span>
            </div>
          </div>
          <div className="placeholder-list">
            {config.capabilities.map((capability) => (
              <div className="placeholder-list__item" key={capability.title}>
                <span className="placeholder-list__icon" aria-hidden="true">
                  <Icon name="check" size={14} />
                </span>
                <div>
                  <p className="placeholder-list__title">{capability.title}</p>
                  <p className="placeholder-list__text">{capability.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

export function ConsoleApp() {
  const [activePage, setActivePage] = useState<PageKey>("overview");
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    if (!toast) {
      return;
    }

    const timeout = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const notify = (message: string) => {
    setToast({ id: Date.now(), message });
  };

  const navigate = (page: PageKey) => {
    setActivePage(page);
  };

  const meta = PAGE_META[activePage];

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="AgentGuard sidebar">
        <button
          type="button"
          className="brand"
          onClick={() => navigate("overview")}
          aria-label="AgentGuard — go to overview"
        >
          <BrandMark />
          <span className="brand__text">
            <span className="brand__name">
              Agent<em>Guard</em>
            </span>
            <span className="brand__caption">Control plane for financial AI agents</span>
          </span>
        </button>

        <button
          type="button"
          className="workspace-pill"
          onClick={() => notify("Workspace switching arrives with multi-tenant auth")}
          aria-label="Current workspace: BFSI Workspace, Demo tenant. Switch workspace"
        >
          <span className="workspace-pill__icon">
            <Icon name="building" size={16} />
          </span>
          <span className="workspace-pill__text">
            <span className="workspace-pill__name">BFSI Workspace</span>
            <span className="workspace-pill__sub">Demo tenant</span>
          </span>
          <Icon name="chevronDown" size={15} className="workspace-pill__chevron" />
        </button>

        <nav className="nav" aria-label="Primary navigation">
          <span className="nav__label">Control plane</span>
          {NAV_ITEMS.map((item) => {
            const isActive = item.key === activePage;

            return (
              <button
                key={item.key}
                type="button"
                className={`nav-item${isActive ? " is-active" : ""}`}
                aria-current={isActive ? "page" : undefined}
                onClick={() => navigate(item.key)}
              >
                <Icon name={item.icon} size={18} className="nav-item__icon" />
                <span>{item.label}</span>
                {item.key === "approvals" ? (
                  <span className="nav-item__count">
                    2<span className="sr-only"> pending approvals</span>
                  </span>
                ) : null}
                {item.key === "kill-switch" ? (
                  <span className="nav-item__dot" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="sidebar__spacer" />

        <div className="sidebar__foot">
          <div className="sidebar__foot-card">
            <div className="sidebar__foot-main">
              <span className="sidebar__foot-icon" aria-hidden="true">
                <Icon name="shield" size={15} />
              </span>
              <div>
                <p className="sidebar__foot-title">RBI RAAI · MeitY safeguards</p>
                <p className="sidebar__foot-sub">Policy-as-code aligned to FREE-AI guidance</p>
              </div>
            </div>
            <div className="sidebar__foot-meta">
              <span className="env-badge env-badge--hardened">PRODUCTION-HARDENED</span>
              <span className="sidebar__version mono">v0.1.0</span>
            </div>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar__heading">
            <h1 className="topbar__title">{meta.title}</h1>
            <p className="topbar__sub">{meta.subtitle}</p>
          </div>
          <div className="topbar__actions">
            <span className="env-badge">
              <span className="env-badge__dot" aria-hidden="true" />
              Local PGlite demo
            </span>
            <span className="user-chip">
              <span className="user-chip__avatar" aria-hidden="true">
                D
              </span>
              Owner · Debasish
            </span>
            <button
              type="button"
              className="btn btn--danger topbar__kill"
              onClick={() => notify("Kill-switch wiring arrives in milestone 3")}
            >
              <Icon name="kill" size={15} />
              Kill Switch
            </button>
          </div>
        </header>

        <main className="content">
          <div key={activePage} className="page-enter">
            {activePage === "overview" ? (
              <Overview onNavigate={navigate} />
            ) : (
              <PlaceholderPage page={activePage} />
            )}
          </div>
        </main>
      </div>

      <div className="toast-region" aria-live="polite" aria-atomic="true">
        {toast ? (
          <div key={toast.id} className="toast" role="status">
            <span className="toast__icon" aria-hidden="true">
              <Icon name="shieldCheck" size={14} />
            </span>
            <span>{toast.message}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
