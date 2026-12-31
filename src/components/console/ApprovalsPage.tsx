"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiGet, apiPost } from "@/lib/client-api";
import {
  countdownLabel,
  formatDateTime,
  formatINR,
} from "@/lib/format";
import { apiErrorDetails } from "./helpers";
import { Icon } from "./icons";
import {
  ConfirmModal,
  DecisionBadge,
  EmptyState,
  ErrorCard,
  LoadingBlock,
  ReasonList,
  ReceiptModal,
  StatusBadge,
} from "./ui";
import type {
  ApprovalDecisionResponse,
  ApprovalItem,
  ApprovalsResponse,
  Notify,
  OverviewResponse,
  Receipt,
} from "./types";

type DecisionTarget = {
  item: ApprovalItem;
  mode: "approve" | "deny";
};

export function ApprovalsPage({
  overview,
  refreshKey,
  onRefreshOverview,
  onMutated,
  notify,
}: {
  overview: OverviewResponse;
  refreshKey: number;
  onRefreshOverview: () => Promise<void>;
  onMutated: () => void;
  notify: Notify;
}) {
  const [tab, setTab] = useState<"pending" | "all">("pending");
  const [items, setItems] = useState<ApprovalItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [decisionTarget, setDecisionTarget] = useState<DecisionTarget | null>(null);
  const [reason, setReason] = useState("");
  const [decisionPending, setDecisionPending] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [pageAlert, setPageAlert] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const expiredHandled = useRef<string>("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiGet<ApprovalsResponse>(
        `/api/console/approvals?status=${tab}`,
      );
      setItems(response.approvals);
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to load approvals.",
      );
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const expiredPending = (items ?? []).filter(
    (item) =>
      item.status === "pending" &&
      item.expiresAt &&
      new Date(item.expiresAt).getTime() <= (now || Date.now()),
  );
  const expiredKey = expiredPending.map((item) => item.id).join(",");

  useEffect(() => {
    if (!expiredKey) {
      expiredHandled.current = "";
      return;
    }
    if (expiredHandled.current === expiredKey) return;
    expiredHandled.current = expiredKey;
    const timer = window.setTimeout(() => {
      void load().then(() => onRefreshOverview());
    }, 600);
    return () => window.clearTimeout(timer);
  }, [expiredKey, load, onRefreshOverview]);

  const submitDecision = async () => {
    if (!decisionTarget || decisionPending) return;
    const { item, mode } = decisionTarget;
    setDecisionPending(true);
    setDecisionError(null);
    setPageAlert(null);
    try {
      const response = await apiPost<ApprovalDecisionResponse>(
        `/api/console/approvals/${encodeURIComponent(item.id)}/decision`,
        {
          decision: mode,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        },
      );
      notify(
        mode === "approve"
          ? `Approved ${item.action} for ${item.agentName}`
          : `Denied ${item.action} for ${item.agentName}`,
        "success",
      );
      setDecisionTarget(null);
      setReason("");
      if (response.receipt) setReceipt(response.receipt);
      await load();
      await onRefreshOverview();
      onMutated();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to record decision";
      const detail = err instanceof ApiError ? apiErrorDetails(err) : "";
      if (err instanceof ApiError && err.status === 409) {
        setPageAlert(`${message}${detail ? ` — ${detail}` : ""}`);
        setDecisionTarget(null);
        notify(message, "error");
      } else {
        setDecisionError(`${message}${detail ? ` — ${detail}` : ""}`);
        notify(message, "error");
      }
      await load();
      await onRefreshOverview();
      onMutated();
    } finally {
      setDecisionPending(false);
    }
  };

  const currentTime = now || Date.now();

  return (
    <>
      <section className="page-head" aria-labelledby="approvals-heading">
        <div className="page-head__text">
          <span className="eyebrow">Human oversight</span>
          <h2 className="page-head__title" id="approvals-heading">
            Approval queue
          </h2>
          <p className="page-head__desc">
            High-risk or above-threshold actions pause here for a human decision.
            Approving re-checks the policy and issues a signed receipt.
          </p>
        </div>
        <div className="page-head__actions">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <Icon name="refresh" size={14} />
            Refresh
          </button>
        </div>
      </section>

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="Approval status filter">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pending"}
            className={`tab${tab === "pending" ? " tab--active" : ""}`}
            onClick={() => setTab("pending")}
          >
            Pending
            <span className="tab__count">{overview.kpis.pendingApprovals}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={`tab${tab === "all" ? " tab--active" : ""}`}
            onClick={() => setTab("all")}
          >
            All
          </button>
        </div>
        <span className="toolbar__note muted">
          Requests expire 15 minutes after creation if no decision is recorded.
        </span>
      </div>

      {pageAlert ? (
        <div className="form-alert form-alert--error page-alert" role="alert">
          <Icon name="alert" size={15} />
          <span>{pageAlert}</span>
          <button
            type="button"
            className="link-btn"
            onClick={() => setPageAlert(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {loading && items === null ? (
        <section className="card">
          <LoadingBlock label="Loading approvals…" />
        </section>
      ) : error ? (
        <ErrorCard
          title="Unable to load approvals"
          message={error}
          onRetry={() => void load()}
        />
      ) : !items || items.length === 0 ? (
        <section className="card">
          <EmptyState
            icon="approvals"
            title={tab === "pending" ? "No pending approvals" : "No approval requests yet"}
            text={
              tab === "pending"
                ? "High-value actions that exceed a mandate threshold will pause here for review."
                : "Approval requests will appear here once an agent triggers a pause."
            }
          />
        </section>
      ) : (
        <div className="approval-list">
          {items.map((item) => {
            const countdown = countdownLabel(item.expiresAt, currentTime);
            const isPending = item.status === "pending";
            const isExpired = isPending && countdown.expired;
            return (
              <article
                className={`card approval-card${
                  isPending ? " approval-card--pending" : ""
                }`}
                key={item.id}
              >
                <div className="approval-card__head">
                  <div className="approval-card__title-wrap">
                    <div className="approval-card__title-row">
                      <h3 className="approval-card__title">
                        <span className="mono">{item.action}</span> ·{" "}
                        {formatINR(item.amount)}
                      </h3>
                      <StatusBadge status={isExpired ? "expired" : item.status} />
                    </div>
                    <p className="approval-card__sub">
                      {item.agentName} · requested {formatDateTime(item.requestedAt)}
                    </p>
                  </div>
                  <div className="approval-card__id">
                    <span className="meta-label">Request ID</span>
                    <span className="mono">{item.requestId}</span>
                  </div>
                </div>

                {item.summary ? (
                  <p className="approval-card__summary">{item.summary}</p>
                ) : null}

                <div className="approval-card__grid">
                  <div>
                    <p className="entity-card__section-label">Policy reasons</p>
                    <ReasonList reasons={item.reasons} />
                  </div>
                  <dl className="meta-list meta-list--compact">
                    <div className="meta-list__row">
                      <dt>Approval ID</dt>
                      <dd className="mono">{item.id}</dd>
                    </div>
                    <div className="meta-list__row">
                      <dt>Expires</dt>
                      <dd>
                        {formatDateTime(item.expiresAt)}
                        {isPending ? (
                          <span
                            className={`countdown${
                              isExpired || countdown.text.startsWith("0:") || countdown.text.startsWith("1:")
                                ? " countdown--urgent"
                                : ""
                            }`}
                          >
                            {countdown.expired
                              ? "Expired"
                              : `${countdown.text} left`}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    {!isPending ? (
                      <>
                        <div className="meta-list__row">
                          <dt>Decided</dt>
                          <dd>{formatDateTime(item.decidedAt)}</dd>
                        </div>
                        <div className="meta-list__row">
                          <dt>Decided by</dt>
                          <dd className="mono">{item.decidedBy ?? "—"}</dd>
                        </div>
                        {item.decisionReason ? (
                          <div className="meta-list__row">
                            <dt>Reason</dt>
                            <dd>{item.decisionReason}</dd>
                          </div>
                        ) : null}
                      </>
                    ) : null}
                  </dl>
                </div>

                {isPending ? (
                  <div className="approval-card__actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm btn--danger-ghost"
                      onClick={() => {
                        setReason("");
                        setDecisionError(null);
                        setDecisionTarget({ item, mode: "deny" });
                      }}
                      disabled={isExpired}
                    >
                      <Icon name="x" size={14} />
                      Deny
                    </button>
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => {
                        setReason("");
                        setDecisionError(null);
                        setDecisionTarget({ item, mode: "approve" });
                      }}
                      disabled={isExpired}
                    >
                      <Icon name="check" size={14} />
                      Approve
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {decisionTarget ? (
        <ConfirmModal
          title={
            decisionTarget.mode === "approve"
              ? "Approve paused request"
              : "Deny paused request"
          }
          description={
            <div className="decision-summary">
              <div className="decision-summary__row">
                <span className="meta-label">Action</span>
                <span className="mono">
                  {decisionTarget.item.action} ·{" "}
                  {formatINR(decisionTarget.item.amount)}
                </span>
              </div>
              <div className="decision-summary__row">
                <span className="meta-label">Agent</span>
                <span>{decisionTarget.item.agentName}</span>
              </div>
              <div className="decision-summary__row">
                <span className="meta-label">Request</span>
                <span className="mono">{decisionTarget.item.requestId}</span>
              </div>
              <p className="muted">
                {decisionTarget.mode === "approve"
                  ? "Approving re-runs mandate and policy checks. If checks pass, a signed receipt is issued."
                  : "Denying blocks the authorization and records the reason in the audit ledger."}
              </p>
            </div>
          }
          confirmLabel={decisionTarget.mode === "approve" ? "Approve" : "Deny"}
          tone={decisionTarget.mode === "approve" ? "primary" : "danger"}
          pending={decisionPending}
          error={decisionError}
          reason={reason}
          onReasonChange={setReason}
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
        <ReceiptModal
          receipt={receipt}
          title="Approval complete — receipt issued"
          onClose={() => setReceipt(null)}
        />
      ) : null}
    </>
  );
}
