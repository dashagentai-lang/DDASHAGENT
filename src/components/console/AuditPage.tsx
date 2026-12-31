"use client";

import { useCallback, useEffect, useState, Fragment } from "react";
import { ApiError, apiGet, apiPost } from "@/lib/client-api";
import { formatDateTime, formatINR, shortHash } from "@/lib/format";
import { Icon } from "./icons";
import {
  DecisionBadge,
  EmptyState,
  ErrorCard,
  LoadingBlock,
  Spinner,
} from "./ui";
import type {
  AuditEvent,
  AuditResponse,
  AuditVerifyResponse,
  Notify,
} from "./types";

export function AuditPage({
  refreshKey,
  notify,
}: {
  refreshKey: number;
  notify: Notify;
}) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextBeforeSeq, setNextBeforeSeq] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<AuditVerifyResponse | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<"json" | "csv" | null>(null);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiGet<AuditResponse>("/api/console/audit?limit=50");
      setEvents(response.events);
      setTotal(response.total);
      setHasMore(response.hasMore);
      setNextBeforeSeq(response.nextBeforeSeq);
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to load audit ledger.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial, refreshKey]);

  const loadMore = async () => {
    if (loadingMore || !hasMore || nextBeforeSeq === null) return;
    setLoadingMore(true);
    try {
      const response = await apiGet<AuditResponse>(
        `/api/console/audit?limit=50&beforeSeq=${nextBeforeSeq}`,
      );
      setEvents((prev) => [...(prev ?? []), ...response.events]);
      setTotal(response.total);
      setHasMore(response.hasMore);
      setNextBeforeSeq(response.nextBeforeSeq);
    } catch (err) {
      notify(
        err instanceof ApiError ? err.message : "Unable to load more audit events",
        "error",
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const verifyChain = async () => {
    if (verifying) return;
    setVerifying(true);
    setVerifyError(null);
    try {
      const response = await apiPost<AuditVerifyResponse>("/api/console/audit/verify");
      setVerifyResult(response);
      notify(
        response.ok
          ? `Audit chain valid · ${response.entries} entries`
          : "Audit chain verification found errors",
        response.ok ? "success" : "error",
      );
    } catch (err) {
      setVerifyResult(null);
      const message =
        err instanceof ApiError ? err.message : "Unable to verify audit chain";
      setVerifyError(message);
      notify(message, "error");
    } finally {
      setVerifying(false);
    }
  };

  const exportAudit = async (format: "json" | "csv") => {
    if (exporting) return;
    setExporting(format);
    try {
      const response = await fetch(`/api/console/audit/export?format=${format}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(`Export failed with status ${response.status}`);
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") ?? "";
      const match = /filename="?([^";]+)"?/i.exec(disposition);
      const filename =
        match?.[1] ?? `ddashagent-audit-export.${format}`;
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      notify(`Audit ledger exported as ${format.toUpperCase()}`, "success");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Unable to export audit ledger",
        "error",
      );
    } finally {
      setExporting(null);
    }
  };

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <>
      <section className="page-head" aria-labelledby="audit-heading">
        <div className="page-head__text">
          <span className="eyebrow">Evidence trail</span>
          <h2 className="page-head__title" id="audit-heading">
            Audit ledger
          </h2>
          <p className="page-head__desc">
            Every request, policy evaluation, approval, and kill-switch change is
            written to a hash-chained ledger you can verify and export.
          </p>
        </div>
        <div className="page-head__actions">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => void loadInitial()}
            disabled={loading}
          >
            <Icon name="refresh" size={14} />
            Refresh
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => void exportAudit("json")}
            disabled={exporting !== null}
          >
            {exporting === "json" ? (
              <Spinner size={13} />
            ) : (
              <Icon name="download" size={14} />
            )}
            Export JSON
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => void exportAudit("csv")}
            disabled={exporting !== null}
          >
            {exporting === "csv" ? (
              <Spinner size={13} />
            ) : (
              <Icon name="download" size={14} />
            )}
            Export CSV
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => void verifyChain()}
            disabled={verifying}
          >
            {verifying ? (
              <Spinner size={13} />
            ) : (
              <Icon name="shieldCheck" size={14} />
            )}
            {verifying ? "Verifying…" : "Verify chain"}
          </button>
        </div>
      </section>

      <div className="notice notice--info audit-note">
        <Icon name="info" size={14} />
        <span>
          Entries are chained with SHA-256 (entry hash) and SHA3-256, with
          hybrid-signed checkpoints (Ed25519 + ML-DSA-65) every 5 events. This is
          a technical evidence trail for operator review — not a regulatory
          certification or legal attestation.
        </span>
      </div>

      {verifyError ? (
        <div className="form-alert form-alert--error page-alert" role="alert">
          <Icon name="alert" size={15} />
          <span>{verifyError}</span>
        </div>
      ) : null}

      {verifyResult ? (
        verifyResult.ok ? (
          <div className="verify-banner verify-banner--ok" role="status">
            <Icon name="shieldCheck" size={18} />
            <span>
              <strong>Chain valid</strong> · {verifyResult.entries} entries ·{" "}
              {verifyResult.checkpoints} checkpoints
            </span>
          </div>
        ) : (
          <div className="verify-banner verify-banner--bad" role="alert">
            <Icon name="alert" size={18} />
            <div>
              <p className="verify-banner__title">
                Chain verification failed · {verifyResult.errors.length} error
                {verifyResult.errors.length === 1 ? "" : "s"}
              </p>
              <ul className="verify-errors">
                {verifyResult.errors.map((message, index) => (
                  <li key={`${index}-${message}`}>{message}</li>
                ))}
              </ul>
            </div>
          </div>
        )
      ) : null}

      {loading && events === null ? (
        <section className="card">
          <LoadingBlock label="Loading audit ledger…" />
        </section>
      ) : error ? (
        <ErrorCard
          title="Unable to load audit ledger"
          message={error}
          onRetry={() => void loadInitial()}
        />
      ) : !events || events.length === 0 ? (
        <section className="card">
          <EmptyState
            icon="audit"
            title="No audit events yet"
            text="Authorizations, approvals, and kill-switch changes will appear here."
          />
        </section>
      ) : (
        <section className="card" aria-labelledby="audit-table-heading">
          <div className="card__head">
            <div className="card__head-main">
              <h3 className="card__title" id="audit-table-heading">
                Ledger events
              </h3>
              <p className="card__desc">
                Showing {events.length} of {total} event{total === 1 ? "" : "s"},
                newest first.
              </p>
            </div>
            <div className="card__head-side">
              <span className="pill">
                <span className="pill__dot" />
                seq 1 → {total}
              </span>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table audit-table">
              <caption className="sr-only">Audit ledger events</caption>
              <thead>
                <tr>
                  <th scope="col">Seq</th>
                  <th scope="col">Time</th>
                  <th scope="col">Event / actor</th>
                  <th scope="col">Summary</th>
                  <th scope="col">Entry hash</th>
                  <th scope="col">Checkpoint</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => {
                  const isOpen = expanded.has(event.id);
                  return (
                    <Fragment key={event.id}>
                      <tr className={isOpen ? "is-expanded" : undefined}>
                        <td>
                          <button
                            type="button"
                            className="expand-btn"
                            onClick={() => toggleExpanded(event.id)}
                            aria-expanded={isOpen}
                            aria-label={`${isOpen ? "Collapse" : "Expand"} audit event ${event.seq}`}
                          >
                            <Icon
                              name={isOpen ? "chevronDown" : "chevronRight"}
                              size={14}
                            />
                            <span className="mono">{event.seq}</span>
                          </button>
                        </td>
                        <td>
                          <span className="cell-sub cell-sub--strong">
                            {formatDateTime(event.ts)}
                          </span>
                          <span className="cell-sub mono" title={event.ts}>
                            {event.id}
                          </span>
                        </td>
                        <td>
                          <span className="cell-action mono">{event.event_type}</span>
                          <span className="cell-sub">
                            {event.actor_type}
                            {event.actor_id ? ` · ${event.actor_id}` : ""}
                          </span>
                        </td>
                        <td>
                          <span className="audit-summary">{event.summary}</span>
                          <span className="audit-summary__meta">
                            {event.action ? (
                              <span className="mono">{event.action}</span>
                            ) : null}
                            {event.amount !== null && event.amount !== undefined ? (
                              <span>{formatINR(event.amount)}</span>
                            ) : null}
                            {event.decision ? (
                              <DecisionBadge decision={event.decision} />
                            ) : null}
                          </span>
                          {event.request_id ? (
                            <span className="cell-sub mono">{event.request_id}</span>
                          ) : null}
                        </td>
                        <td>
                          <span
                            className="mono hash-short"
                            title={event.entry_hash}
                          >
                            {shortHash(event.entry_hash, 14)}
                          </span>
                        </td>
                        <td>
                          {event.checkpoint_signature ? (
                            <span
                              className="pill pill--emerald"
                              title={`Hybrid signature at seq ${event.checkpoint_signature.seq} · ${event.checkpoint_signature.publicKeyFingerprint}`}
                            >
                              <Icon name="shieldCheck" size={11} />
                              Signed
                            </span>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                      </tr>
                      {isOpen ? (
                        <tr className="audit-detail-row">
                          <td colSpan={6}>
                            <div className="audit-detail">
                              <div className="audit-detail__grid">
                                <div>
                                  <span className="meta-label">Prev hash</span>
                                  <code className="hash-full">{event.prev_hash}</code>
                                </div>
                                <div>
                                  <span className="meta-label">Entry hash (SHA-256)</span>
                                  <code className="hash-full">{event.entry_hash}</code>
                                </div>
                                <div>
                                  <span className="meta-label">SHA3-256 hash</span>
                                  <code className="hash-full">
                                    {event.sha3_hash ?? "—"}
                                  </code>
                                </div>
                                <div>
                                  <span className="meta-label">
                                    Checkpoint signature
                                  </span>
                                  {event.checkpoint_signature ? (
                                    <span className="audit-detail__value">
                                      <span className="mono">
                                        {event.checkpoint_signature.signature?.alg ??
                                          "hybrid-ed25519-ml-dsa-65"}
                                      </span>
                                      <span className="muted mono">
                                        signed {formatDateTime(event.checkpoint_signature.signedAt)}
                                      </span>
                                      <span
                                        className="muted mono"
                                        title={
                                          event.checkpoint_signature.publicKeyFingerprint
                                        }
                                      >
                                        key{" "}
                                        {shortHash(
                                          event.checkpoint_signature.publicKeyFingerprint,
                                          16,
                                        )}
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="muted">
                                      Not a checkpoint event
                                    </span>
                                  )}
                                </div>
                              </div>
                              {event.data &&
                              Object.keys(event.data).length > 0 ? (
                                <div>
                                  <span className="meta-label">Event data</span>
                                  <pre className="audit-data">
                                    {JSON.stringify(event.data, null, 2)}
                                  </pre>
                                </div>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="card__foot">
            <span className="card__foot-note">
              {hasMore
                ? `More events available (${Math.max(0, total - events.length)} remaining)`
                : "All audit events loaded"}
            </span>
            {hasMore ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void loadMore()}
                disabled={loadingMore}
              >
                {loadingMore ? <Spinner size={13} /> : null}
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            ) : null}
          </div>
        </section>
      )}
    </>
  );
}
