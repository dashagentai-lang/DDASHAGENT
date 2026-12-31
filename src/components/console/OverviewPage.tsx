"use client";

import { useState } from "react";
import { apiErrorDetails } from "./helpers";
import { ApiError, apiPost } from "@/lib/client-api";
import {
  decisionLabel,
  decisionTone,
  formatDateTime,
  formatINR,
  maskKey,
  timeAgo,
} from "@/lib/format";
import { Icon } from "./icons";
import {
  ConfirmModal,
  CopyButton,
  DecisionBadge,
  EmptyState,
  ReasonList,
  ReceiptModal,
  ResultPanel,
  StatusBadge,
} from "./ui";
import type {
  ApprovalDecisionResponse,
  AuthorizeResponse,
  Notify,
  OverviewResponse,
  PageKey,
  Receipt,
} from "./types";

type DecisionTarget = {
  approvalId: string;
  mode: "approve" | "deny";
  action: string;
  amount: number;
  agentName: string;
};

export function OverviewPage({
  overview,
  onNavigate,
  onRefreshOverview,
  onMutated,
  notify,
}: {
  overview: OverviewResponse;
  onNavigate: (page: PageKey) => void;
  onRefreshOverview: () => Promise<void>;
  onMutated: () => void;
  notify: Notify;
}) {
  const { kpis, killSwitch } = overview;
  const [demoResult, setDemoResult] = useState<AuthorizeResponse | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [runningLabel, setRunningLabel] = useState<string | null>(null);
  const [decisionTarget, setDecisionTarget] = useState<DecisionTarget | null>(null);
  const [decisionReason, setDecisionReason] = useState("");
  const [decisionPending, setDecisionPending] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const flowSteps = [
    {
      step: "1",
      stage: "Identity",
      title: "Verify mandate",
      detail: "Signed scope + hybrid signature",
      state: "done" as const,
    },
    {
      step: "2",
      stage: "Bounds",
      title: "Policy caps",
      detail: "Action allow-list, per-txn and daily caps",
      state: "done" as const,
    },
    {
      step: "3",
      stage: "Rate",
      title: "Velocity",
      detail: "Daily and monthly spend limits",
      state: "done" as const,
    },
    {
      step: "4",
      stage: "Oversight",
      title: "Human approval",
      detail: "Maker–checker above mandate threshold",
      state: kpis.pendingApprovals > 0 ? ("pending" as const) : ("done" as const),
    },
    {
      step: "5",
      stage: "Proof",
      title: "Signed receipt",
      detail: "Receipt issuance and hash-chained audit",
      state: kpis.allowedToday > 0 ? ("done" as const) : ("idle" as const),
    },
  ];

  const runDemo = async (preset: OverviewResponse["demoActions"][number]) => {
    if (runningLabel) return;
    const agent = overview.agents.find(
      (item) => item.name === preset.agentName,
    );
    if (!agent) {
      setDemoError(
        `No agent named “${preset.agentName}” exists in this workspace. Create one on the Agents page first.`,
      );
      notify(`Agent ${preset.agentName} was not found`, "error");
      return;
    }
    setRunningLabel(preset.label);
    setDemoError(null);
    const requestId = `req_ui_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    try {
      const response = await apiPost<AuthorizeResponse>("/api/v1/authorize", {
        agent_id: agent.id,
        request_id: requestId,
        action: preset.action,
        amount: preset.amount,
        currency: "INR",
        description: preset.description,
      });
      setDemoResult(response);
      notify(
        `${preset.label}: ${decisionLabel(response.decision)}`,
        response.decision === "BLOCK" ? "error" : "success",
      );
      await onRefreshOverview();
      onMutated();
    } catch (error) {
      const message =
        error instanceof ApiError ? error.message : "Authorization request failed";
      setDemoError(message);
      notify(message, "error");
    } finally {
      setRunningLabel(null);
    }
  };

  const submitDecision = async () => {
    if (!decisionTarget || decisionPending) return;
    setDecisionPending(true);
    setDecisionError(null);
    try {
      const response = await apiPost<ApprovalDecisionResponse>(
        `/api/console/approvals/${encodeURIComponent(decisionTarget.approvalId)}/decision`,
        {
          decision: decisionTarget.mode,
          ...(decisionReason.trim() ? { reason: decisionReason.trim() } : {}),
        },
      );
      notify(
        decisionTarget.mode === "approve"
          ? `Approved ${decisionTarget.action} for ${decisionTarget.agentName}`
          : `Denied ${decisionTarget.action} for ${decisionTarget.agentName}`,
        "success",
      );
      setDecisionTarget(null);
      setDecisionReason("");
      if (response.receipt) setReceipt(response.receipt);
      await onRefreshOverview();
      onMutated();
    } catch (error) {
      const message =
        error instanceof ApiError ? error.message : "Unable to record decision";
      const extra =
        error instanceof ApiError ? apiErrorDetails(error) : "";
      setDecisionError(extra ? `${message} — ${extra}` : message);
      notify(message, "error");
      await onRefreshOverview();
      onMutated();
    } finally {
      setDecisionPending(false);
    }
  };

  return (
    <>
      <section className="page-head" aria-labelledby="overview-heading">
        <div className="page-head__text">
          <span className="eyebrow">Command center</span>
          <h2 className="page-head__title" id="overview-heading">
            AgentGuard console
          </h2>
          <p className="page-head__desc">
            Authorize, constrain, and audit every rupee-moving action your AI agents
            take — from signed mandate to tamper-evident receipt.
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
            {kpis.pendingApprovals > 0 ? (
              <span className="btn__count">{kpis.pendingApprovals}</span>
            ) : null}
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
        <article className="kpi-card kpi-card--indigo">
          <div className="kpi-card__top">
            <span className="kpi-card__label">Active agents</span>
            <span className="kpi-card__icon">
              <Icon name="agents" size={16} />
            </span>
          </div>
          <div className="kpi-card__value">{kpis.activeAgents}</div>
          <div className="kpi-card__foot">
            <span className="kpi-card__trend kpi-card__trend--up">
              <Icon name="trendUp" size={13} />
              {kpis.totalAgents} registered
            </span>
            <span className="kpi-card__note">Signed mandates enforced per agent</span>
          </div>
        </article>
        <article className="kpi-card kpi-card--emerald">
          <div className="kpi-card__top">
            <span className="kpi-card__label">Decisions today</span>
            <span className="kpi-card__icon">
              <Icon name="shieldCheck" size={16} />
            </span>
          </div>
          <div className="kpi-card__value">{kpis.decisionsToday}</div>
          <div className="kpi-card__foot">
            <span className="kpi-card__trend kpi-card__trend--up">
              <Icon name="checkCircle" size={13} />
              {kpis.allowedToday} allowed today
            </span>
            <span className="kpi-card__note">Since 00:00 UTC</span>
          </div>
        </article>
        <article className="kpi-card kpi-card--red">
          <div className="kpi-card__top">
            <span className="kpi-card__label">Blocked / paused</span>
            <span className="kpi-card__icon">
              <Icon name="alert" size={16} />
            </span>
          </div>
          <div className="kpi-card__value">{kpis.blockedPaused}</div>
          <div className="kpi-card__foot">
            <span className="kpi-card__trend kpi-card__trend--danger">
              <Icon name="alert" size={13} />
              Stopped before settlement
            </span>
            <span className="kpi-card__note">Policy blocks and approval pauses</span>
          </div>
        </article>
        <article className="kpi-card kpi-card--amber">
          <div className="kpi-card__top">
            <span className="kpi-card__label">Pending approvals</span>
            <span className="kpi-card__icon">
              <Icon name="approvals" size={16} />
            </span>
          </div>
          <div className="kpi-card__value">{kpis.pendingApprovals}</div>
          <div className="kpi-card__foot">
            <span className="kpi-card__trend kpi-card__trend--warn">
              <Icon name="clock" size={13} />
              Awaiting human review
            </span>
            <span className="kpi-card__note">{kpis.allowedToday} ALLOWED today</span>
          </div>
        </article>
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
            <div
              className="flow"
              role="list"
              aria-label="Authorization decision pipeline"
            >
              {flowSteps.map((step, index) => (
                <div
                  className={`flow-step flow-step--${step.state}`}
                  role="listitem"
                  key={step.title}
                >
                  <div className="flow-step__rail" aria-hidden="true">
                    <span className="flow-step__node">
                      {step.state === "done" ? (
                        <Icon name="check" size={13} />
                      ) : (
                        step.step
                      )}
                    </span>
                    {index < flowSteps.length - 1 ? (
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
            {killSwitch.tenantActive ? (
              <div className="flow-summary flow-summary--danger">
                <Icon name="alert" size={14} />
                <span>
                  <strong>Kill switch active:</strong> every agent action is blocked
                  until the tenant switch is released.
                </span>
              </div>
            ) : kpis.pendingApprovals > 0 ? (
              <div className="flow-summary">
                <Icon name="pause" size={14} />
                <span>
                  <strong>In flight:</strong> {kpis.pendingApprovals} request
                  {kpis.pendingApprovals === 1 ? "" : "s"} paused at Human approval
                  awaiting a maker–checker decision.
                </span>
              </div>
            ) : (
              <div className="flow-summary flow-summary--calm">
                <Icon name="shieldCheck" size={14} />
                <span>
                  <strong>All clear:</strong> no requests are waiting for human
                  approval. New high-value actions will pause here automatically.
                </span>
              </div>
            )}
          </div>
        </section>

        <section className="card recent-card" aria-labelledby="recent-heading">
          <div className="card__head">
            <div className="card__head-main">
              <h3 className="card__title" id="recent-heading">
                Recent decisions
              </h3>
              <p className="card__desc">
                Latest authorization outcomes across the workspace.
              </p>
            </div>
            <div className="card__head-side">
              <span className="pill">
                <span className="pill__dot" />
                Live
              </span>
            </div>
          </div>
          {overview.recentDecisions.length === 0 ? (
            <EmptyState
              icon="audit"
              title="No decisions yet"
              text="Run a request from the demo simulator or API Playground to see it here."
            />
          ) : (
            <div className="table-wrap">
              <table className="table table--decisions-wide">
                <caption className="sr-only">Recent authorization decisions</caption>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Agent</th>
                    <th scope="col">Action / amount</th>
                    <th scope="col">Decision</th>
                    <th scope="col">Reasons</th>
                    <th scope="col">Request ID</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.recentDecisions.map((decision) => {
                    const reasonsSummary =
                      decision.reasons?.length > 0
                        ? decision.reasons.map((reason) => reason.code).join(", ")
                        : "—";
                    return (
                      <tr key={decision.id}>
                        <td>
                          <span className="cell-sub cell-sub--strong">
                            {timeAgo(decision.at)}
                          </span>
                          <span className="cell-sub">{formatDateTime(decision.at)}</span>
                        </td>
                        <td>
                          <span className="cell-agent">{decision.agentName}</span>
                        </td>
                        <td>
                          <span className="cell-action mono">{decision.action}</span>
                          <span className="cell-sub">{formatINR(decision.amount)}</span>
                        </td>
                        <td>
                          <DecisionBadge decision={decision.decision} />
                        </td>
                        <td>
                          <span
                            className={`reason-summary reason-summary--${decisionTone(
                              decision.decision,
                            )}`}
                            title={
                              decision.reasons
                                ?.map((reason) => `${reason.code}: ${reason.message}`)
                                .join("\n") || ""
                            }
                          >
                            {reasonsSummary}
                          </span>
                        </td>
                        <td>
                          <span className="mono cell-sub cell-sub--strong">
                            {decision.requestId}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="card__foot">
            <span className="card__foot-note">
              Showing {overview.recentDecisions.length} recent decision
              {overview.recentDecisions.length === 1 ? "" : "s"}
            </span>
            <button type="button" className="link-btn" onClick={() => onNavigate("audit")}>
              Open ledger
              <Icon name="arrowRight" size={13} />
            </button>
          </div>
        </section>
      </div>

      <div className="overview-split">
        <section className="card" aria-labelledby="snapshot-heading">
          <div className="card__head">
            <div className="card__head-main">
              <h3 className="card__title" id="snapshot-heading">
                Agents snapshot
              </h3>
              <p className="card__desc">
                Registered agents with their active mandate guardrails.
              </p>
            </div>
            <div className="card__head-side">
              <button
                type="button"
                className="link-btn"
                onClick={() => onNavigate("agents")}
              >
                View agents
                <Icon name="arrowRight" size={13} />
              </button>
            </div>
          </div>
          <div className="card__body">
            {overview.agents.length === 0 ? (
              <EmptyState
                icon="agents"
                title="No agents registered"
                text="Create an agent to issue it an API key and mandate."
                action={
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => onNavigate("agents")}
                  >
                    <Icon name="plus" size={14} />
                    Register agent
                  </button>
                }
              />
            ) : (
              <div className="agent-mini-grid">
                {overview.agents.map((agent) => (
                  <article className="agent-mini-card" key={agent.id}>
                    <div className="agent-mini-card__head">
                      <div className="agent-mini-card__title">
                        <span className="agent-mini-card__name">{agent.name}</span>
                        <span className="pill pill--indigo">{agent.kind}</span>
                      </div>
                      <StatusBadge status={agent.status} />
                    </div>
                    {agent.description ? (
                      <p className="agent-mini-card__desc">{agent.description}</p>
                    ) : null}
                    <div className="agent-mini-card__meta">
                      <span className="meta-label">Mandate</span>
                      {agent.mandate ? (
                        <span className="meta-value">
                          <span className="mono">
                            {agent.mandate.allowed_actions.slice(0, 3).join(", ")}
                            {agent.mandate.allowed_actions.length > 3
                              ? ` +${agent.mandate.allowed_actions.length - 3}`
                              : ""}
                          </span>
                          <span className="meta-sub">
                            Per txn {formatINR(agent.mandate.per_txn_cap)} · Daily{" "}
                            {formatINR(agent.mandate.daily_cap)} · Approval above{" "}
                            {formatINR(agent.mandate.approval_threshold)}
                          </span>
                        </span>
                      ) : (
                        <span className="meta-value meta-value--warn">
                          No mandate assigned
                        </span>
                      )}
                    </div>
                    <div className="agent-mini-card__foot">
                      <span className="mono muted">
                        <Icon name="key" size={12} />{" "}
                        {maskKey(agent.apiKeyPrefix, agent.apiKeyLast4)}
                      </span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => onNavigate("agents")}
                      >
                        Manage
                        <Icon name="chevronRight" size={12} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="card" aria-labelledby="pending-heading">
          <div className="card__head">
            <div className="card__head-main">
              <h3 className="card__title" id="pending-heading">
                Pending approvals
              </h3>
              <p className="card__desc">Requests paused for human review.</p>
            </div>
            <div className="card__head-side">
              <button
                type="button"
                className="link-btn"
                onClick={() => onNavigate("approvals")}
              >
                View all
                <Icon name="arrowRight" size={13} />
              </button>
            </div>
          </div>
          <div className="card__body card__body--flush">
            {overview.pendingApprovals.length === 0 ? (
              <EmptyState
                icon="approvals"
                title="No pending approvals"
                text="High-value actions that exceed a mandate threshold will appear here."
              />
            ) : (
              <ul className="pending-list">
                {overview.pendingApprovals.slice(0, 3).map((approval) => (
                  <li className="pending-item" key={approval.id}>
                    <div className="pending-item__head">
                      <div className="pending-item__main">
                        <span className="pending-item__title">
                          <span className="mono">{approval.action}</span> ·{" "}
                          {formatINR(approval.amount)}
                        </span>
                        <span className="pending-item__sub">
                          {approval.agentName} · {approval.summary}
                        </span>
                      </div>
                      <span className="badge badge--pause">
                        <span className="badge__dot" />
                        pending
                      </span>
                    </div>
                    <div className="pending-item__reasons">
                      <ReasonList reasons={approval.reasons} />
                    </div>
                    <div className="pending-item__foot">
                      <span className="pending-item__meta mono">
                        {approval.requestId} · expires{" "}
                        {formatDateTime(approval.expiresAt)}
                      </span>
                      <div className="pending-item__actions">
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => {
                            setDecisionReason("");
                            setDecisionError(null);
                            setDecisionTarget({
                              approvalId: approval.id,
                              mode: "deny",
                              action: approval.action,
                              amount: approval.amount,
                              agentName: approval.agentName,
                            });
                          }}
                        >
                          Deny
                        </button>
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          onClick={() => {
                            setDecisionReason("");
                            setDecisionError(null);
                            setDecisionTarget({
                              approvalId: approval.id,
                              mode: "approve",
                              action: approval.action,
                              amount: approval.amount,
                              agentName: approval.agentName,
                            });
                          }}
                        >
                          <Icon name="check" size={13} />
                          Approve
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      <section className="card demo-card" aria-labelledby="demo-heading">
        <div className="card__head">
          <div className="card__head-main">
            <h3 className="card__title" id="demo-heading">
              Demo simulator
            </h3>
            <p className="card__desc">
              Run representative requests through the live gateway policy engine.
            </p>
          </div>
          <div className="card__head-side">
            <span className="pill pill--indigo mono">POST /api/v1/authorize</span>
          </div>
        </div>
        <div className="card__body">
          <div className="demo-grid">
            {overview.demoActions.map((preset) => (
              <button
                type="button"
                className="demo-action"
                key={`${preset.agentName}-${preset.action}-${preset.amount}`}
                onClick={() => void runDemo(preset)}
                disabled={runningLabel !== null}
              >
                <span className="demo-action__title">
                  {runningLabel === preset.label ? (
                    <Spinner size={13} />
                  ) : (
                    <Icon name="play" size={13} />
                  )}
                  {preset.label}
                </span>
                <span className="demo-action__desc">{preset.description}</span>
                <span className="demo-action__meta">
                  <span className="mono">{preset.action}</span>
                  <span>{preset.agentName}</span>
                </span>
              </button>
            ))}
          </div>

          {demoError ? (
            <div className="form-alert form-alert--error demo-result" role="alert">
              {demoError}
            </div>
          ) : null}

          {demoResult ? (
            <div className="demo-result">
              <ResultPanel
                result={demoResult}
                onGoApprovals={() => onNavigate("approvals")}
                onOpenPlayground={() => onNavigate("playground")}
              />
            </div>
          ) : null}
        </div>
      </section>

      {decisionTarget ? (
        <ConfirmModal
          title={
            decisionTarget.mode === "approve"
              ? "Approve paused request"
              : "Deny paused request"
          }
          description={
            <span>
              You are about to{" "}
              <strong>{decisionTarget.mode === "approve" ? "approve" : "deny"}</strong>{" "}
              <code className="mono">{decisionTarget.action}</code> for{" "}
              {formatINR(decisionTarget.amount)} requested by{" "}
              {decisionTarget.agentName}.
            </span>
          }
          confirmLabel={decisionTarget.mode === "approve" ? "Approve" : "Deny"}
          tone={decisionTarget.mode === "approve" ? "primary" : "danger"}
          pending={decisionPending}
          error={decisionError}
          reason={decisionReason}
          onReasonChange={setDecisionReason}
          onConfirm={() => void submitDecision()}
          onClose={() => {
            if (!decisionPending) {
              setDecisionTarget(null);
              setDecisionError(null);
            }
          }}
        />
      ) : null}

      {receipt ? (
        <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
      ) : null}
    </>
  );
}

function Spinner({ size = 14 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} />;
}
