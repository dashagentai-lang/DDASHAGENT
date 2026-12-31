"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import {
  countdownLabel,
  decisionLabel,
  decisionTone,
  formatDateTime,
  formatINR,
} from "@/lib/format";
import { Icon } from "./icons";
import type {
  AuthorizeResponse,
  Receipt,
  Reason,
} from "./types";

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <span
      className="spinner"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}

export function LoadingBlock({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="loading-block" role="status" aria-live="polite">
      <Spinner />
      <span>{label}</span>
    </div>
  );
}

export function SkeletonCards({ count = 4 }: { count?: number }) {
  return (
    <div className="skeleton-grid" aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => (
        <div className="skeleton-card" key={index}>
          <div className="skeleton skeleton--sm" />
          <div className="skeleton skeleton--lg" />
          <div className="skeleton skeleton--md" />
        </div>
      ))}
    </div>
  );
}

export function ErrorCard({
  title = "Unable to load data",
  message,
  onRetry,
  retryLabel = "Retry",
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="error-card" role="alert">
      <span className="error-card__icon" aria-hidden="true">
        <Icon name="alert" size={18} />
      </span>
      <div className="error-card__body">
        <p className="error-card__title">{title}</p>
        <p className="error-card__message">{message}</p>
      </div>
      {onRetry ? (
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
          <Icon name="refresh" size={14} />
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  icon = "info",
  title,
  text,
  action,
}: {
  icon?: "info" | "approvals" | "agents" | "audit" | "mandates" | "playground" | "kill";
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state__icon" aria-hidden="true">
        <Icon name={icon} size={20} />
      </span>
      <p className="empty-state__title">{title}</p>
      {text ? <p className="empty-state__text">{text}</p> : null}
      {action}
    </div>
  );
}

export function DecisionBadge({
  decision,
  size = "normal",
}: {
  decision: string;
  size?: "normal" | "large";
}) {
  const tone = decisionTone(decision);
  return (
    <span
      className={`badge badge--${tone}${size === "large" ? " badge--lg" : ""}`}
    >
      <span className="badge__dot" />
      {decisionLabel(decision)}
    </span>
  );
}

const STATUS_TONE: Record<string, string> = {
  active: "allow",
  approved: "allow",
  allowed: "allow",
  revoked: "block",
  blocked: "block",
  denied: "block",
  expired: "block",
  failed: "block",
  paused: "pause",
  pending: "pause",
  cancelled: "neutral",
};

export function StatusBadge({ status }: { status: string }) {
  const tone = STATUS_TONE[status.toLowerCase()] ?? "neutral";
  return (
    <span className={`badge badge--${tone}`}>
      <span className="badge__dot" />
      {status}
    </span>
  );
}

export function ReasonList({ reasons }: { reasons: Reason[] }) {
  if (!reasons || reasons.length === 0) {
    return <span className="muted">No policy reasons recorded</span>;
  }
  return (
    <ul className="reason-list">
      {reasons.map((reason, index) => (
        <li className="reason-item" key={`${reason.code}-${index}`}>
          <code className="reason-item__code">{reason.code}</code>
          <span className="reason-item__msg">{reason.message}</span>
        </li>
      ))}
    </ul>
  );
}

export function CopyButton({
  text,
  label = "Copy",
  compact = false,
}: {
  text: string;
  label?: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      } else if (typeof document !== "undefined") {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      className={`copy-btn${compact ? " copy-btn--compact" : ""}`}
      onClick={() => void copy()}
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
    >
      <Icon name={copied ? "check" : "copy"} size={compact ? 13 : 14} />
      {compact ? null : <span>{copied ? "Copied" : label}</span>}
    </button>
  );
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide = false,
  closeDisabled = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  closeDisabled?: boolean;
}) {
  const titleId = useId();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !closeDisabled) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeDisabled, onClose]);

  return (
    <div
      className="modal-veil"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closeDisabled) {
          onClose();
        }
      }}
    >
      <div
        className={`modal${wide ? " modal--wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="modal__head">
          <h3 className="modal__title" id={titleId}>
            {title}
          </h3>
          <button
            type="button"
            className="modal__close"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Close dialog"
          >
            <Icon name="x" size={17} />
          </button>
        </div>
        <div className="modal__body">{children}</div>
        {footer ? <div className="modal__foot">{footer}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmModal({
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "primary",
  pending = false,
  error,
  onConfirm,
  onClose,
  showReason = true,
  reasonLabel = "Reason (optional)",
  reason,
  onReasonChange,
  children,
}: {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "primary" | "danger";
  pending?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
  showReason?: boolean;
  reasonLabel?: string;
  reason?: string;
  onReasonChange?: (value: string) => void;
  children?: ReactNode;
}) {
  const reasonId = useId();
  return (
    <Modal
      title={title}
      onClose={onClose}
      closeDisabled={pending}
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            disabled={pending}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === "danger" ? "btn--danger" : "btn--primary"}`}
            onClick={onConfirm}
            disabled={pending}
          >
            {pending ? <Spinner size={14} /> : null}
            {pending ? "Working…" : confirmLabel}
          </button>
        </>
      }
    >
      {description ? <div className="modal__desc">{description}</div> : null}
      {children}
      {showReason && onReasonChange ? (
        <div className="field modal__field">
          <label htmlFor={reasonId}>{reasonLabel}</label>
          <textarea
            id={reasonId}
            rows={2}
            maxLength={500}
            value={reason ?? ""}
            onChange={(event) => onReasonChange(event.target.value)}
            placeholder="Add context for the audit trail (optional)"
            disabled={pending}
          />
        </div>
      ) : null}
      {error ? (
        <div className="form-alert form-alert--error" role="alert">
          {error}
        </div>
      ) : null}
    </Modal>
  );
}

export function ReceiptModal({
  receipt,
  onClose,
  title = "Signed receipt issued",
}: {
  receipt: Receipt;
  onClose: () => void;
  title?: string;
}) {
  const expires = countdownLabel(receipt.expires_at);
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <button type="button" className="btn btn--primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="receipt-card">
        <div className="receipt-card__head">
          <span className="pill pill--emerald">
            <span className="pill__dot" />
            Receipt valid
          </span>
          <span className="mono muted">{receipt.currency ?? "INR"}</span>
        </div>
        <div className="receipt-card__amount">
          {formatINR(receipt.amount)}
          <span className="receipt-card__action mono">{receipt.action}</span>
        </div>
        <dl className="meta-list">
          <div className="meta-list__row">
            <dt>Receipt ID</dt>
            <dd className="mono">
              {receipt.receipt_id}{" "}
              <CopyButton text={receipt.receipt_id} compact label="Copy receipt ID" />
            </dd>
          </div>
          <div className="meta-list__row">
            <dt>Action / amount</dt>
            <dd>
              <span className="mono">{receipt.action}</span> ·{" "}
              {formatINR(receipt.amount)}
            </dd>
          </div>
          <div className="meta-list__row">
            <dt>Issued</dt>
            <dd>{formatDateTime(receipt.issued_at)}</dd>
          </div>
          <div className="meta-list__row">
            <dt>Expires</dt>
            <dd>
              {formatDateTime(receipt.expires_at)}{" "}
              <span className={expires.expired ? "text-danger" : "muted"}>
                ({expires.expired ? "expired" : `${expires.text} remaining`})
              </span>
            </dd>
          </div>
          <div className="meta-list__row">
            <dt>Signature</dt>
            <dd>
              <span className="mono">
                {receipt.signature?.alg ?? "hybrid-ed25519-ml-dsa-65"}
              </span>
            </dd>
          </div>
          <div className="meta-list__row">
            <dt>Key fingerprint</dt>
            <dd className="mono" title={receipt.public_key_fingerprint}>
              {receipt.public_key_fingerprint
                ? `${receipt.public_key_fingerprint.slice(0, 16)}…`
                : "—"}
            </dd>
          </div>
          <div className="meta-list__row">
            <dt>Request ID</dt>
            <dd className="mono">{receipt.request_id}</dd>
          </div>
        </dl>
      </div>
    </Modal>
  );
}

export function ResultPanel({
  result,
  onGoApprovals,
  onOpenPlayground,
}: {
  result: AuthorizeResponse;
  onGoApprovals?: () => void;
  onOpenPlayground?: () => void;
}) {
  const tone = decisionTone(result.decision);
  const expiresInfo = result.approval?.expires_at
    ? countdownLabel(result.approval.expires_at)
    : null;

  return (
    <section
      className={`result-panel result-panel--${tone}`}
      aria-labelledby="result-heading"
    >
      <div className="result-panel__head">
        <div>
          <span className="eyebrow">Authorization result</span>
          <h3 className="result-panel__title" id="result-heading">
            <DecisionBadge decision={result.decision} size="large" />
          </h3>
        </div>
        <div className="result-panel__meta">
          <span className="pill">
            <span className="pill__dot" />
            proceed: {String(result.proceed)}
          </span>
          {result.replayed ? <span className="pill pill--amber">Replayed</span> : null}
        </div>
      </div>

      <div className="result-panel__body">
        <div className="result-kv-grid">
          <div className="result-kv">
            <span className="result-kv__label">Request ID</span>
            <span className="result-kv__value mono">
              {result.request_id}{" "}
              <CopyButton text={result.request_id} compact label="Copy request ID" />
            </span>
          </div>
          <div className="result-kv">
            <span className="result-kv__label">Authorization ID</span>
            <span className="result-kv__value mono">
              {result.authorization_id ?? "—"}
            </span>
          </div>
        </div>

        <div>
          <p className="result-section-label">Policy reasons</p>
          <ReasonList reasons={result.reasons} />
        </div>

        {result.decision === "PAUSE" && result.approval ? (
          <div className="result-note result-note--amber">
            <div>
              <p className="result-note__title">Human approval required</p>
              <p className="result-note__text">
                Approval ID <code className="mono">{result.approval.approval_id}</code>
                {result.approval.expires_at
                  ? ` · expires ${formatDateTime(result.approval.expires_at)}${
                      expiresInfo && !expiresInfo.expired
                        ? ` (${expiresInfo.text} remaining)`
                        : ""
                    }`
                  : ""}
              </p>
            </div>
            {onGoApprovals ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={onGoApprovals}
              >
                Go to approvals
                <Icon name="arrowRight" size={13} />
              </button>
            ) : null}
          </div>
        ) : null}

        {result.decision === "ALLOW" && result.receipt ? (
          <div className="result-note result-note--emerald">
            <div>
              <p className="result-note__title">Signed receipt issued</p>
              <p className="result-note__text">
                <code className="mono">{result.receipt.receipt_id}</code>
                {" · "}
                {formatINR(result.receipt.amount)}
                {" · expires "}
                {formatDateTime(result.receipt.expires_at)}
              </p>
            </div>
            <CopyButton text={result.receipt.receipt_id} label="Copy receipt ID" />
          </div>
        ) : null}

        {result.decision === "BLOCK" ? (
          <div className="result-note result-note--red">
            <div>
              <p className="result-note__title">Action blocked before execution</p>
              <p className="result-note__text">
                No receipt was issued. Resolve the policy reasons above and submit a new
                request with a fresh request ID.
              </p>
            </div>
            {onOpenPlayground ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={onOpenPlayground}
              >
                Open playground
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
