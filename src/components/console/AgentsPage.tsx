"use client";

import { useState, type FormEvent } from "react";
import { ApiError, apiPatch, apiPost, fieldErrorsFromDetails } from "@/lib/client-api";
import { formatDate, formatINR, maskKey } from "@/lib/format";
import { Icon } from "./icons";
import {
  ConfirmModal,
  CopyButton,
  EmptyState,
  Modal,
  Spinner,
  StatusBadge,
} from "./ui";
import type {
  AgentKeyResponse,
  AgentMutationResponse,
  Notify,
  OverviewAgent,
  OverviewResponse,
  PageKey,
} from "./types";

type KeyReveal = {
  title: string;
  agentName: string;
  apiKey: string;
  warning: string;
};

export function AgentsPage({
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
  const [keyReveal, setKeyReveal] = useState<KeyReveal | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ name: "", kind: "", description: "" });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [rotateTarget, setRotateTarget] = useState<OverviewAgent | null>(null);
  const [rotatePending, setRotatePending] = useState(false);
  const [rotateError, setRotateError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<OverviewAgent | null>(null);
  const [revokePending, setRevokePending] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [statusPendingId, setStatusPendingId] = useState<string | null>(null);

  const openCreate = () => {
    setForm({ name: "", kind: "", description: "" });
    setFormErrors({});
    setFormError(null);
    setCreateOpen(true);
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (creating) return;
    const errors: Record<string, string> = {};
    if (!form.name.trim()) errors.name = "Agent name is required.";
    if (!form.kind.trim()) errors.kind = "Agent kind is required.";
    if (form.kind.trim() && !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(form.kind.trim())) {
      errors.kind = "Use letters, numbers, dots, underscores or hyphens.";
    }
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setCreating(true);
    setFormError(null);
    try {
      const response = await apiPost<AgentKeyResponse>("/api/console/agents", {
        name: form.name.trim(),
        kind: form.kind.trim(),
        ...(form.description.trim()
          ? { description: form.description.trim() }
          : {}),
      });
      setCreateOpen(false);
      setKeyReveal({
        title: "Agent registered",
        agentName: response.agent.name,
        apiKey: response.apiKey,
        warning: response.warning,
      });
      notify(`Agent ${response.agent.name} registered`, "success");
      await onRefreshOverview();
      onMutated();
    } catch (error) {
      if (error instanceof ApiError) {
        setFormErrors(fieldErrorsFromDetails(error.details));
        setFormError(error.message);
      } else {
        setFormError("Unable to register agent. Please try again.");
      }
    } finally {
      setCreating(false);
    }
  };

  const submitRotate = async () => {
    if (!rotateTarget || rotatePending) return;
    setRotatePending(true);
    setRotateError(null);
    try {
      const response = await apiPost<AgentKeyResponse>(
        `/api/console/agents/${encodeURIComponent(rotateTarget.id)}/rotate-key`,
      );
      const agentName = rotateTarget.name;
      setRotateTarget(null);
      setKeyReveal({
        title: "API key rotated",
        agentName,
        apiKey: response.apiKey,
        warning: response.warning,
      });
      notify(`API key rotated for ${agentName}`, "success");
      await onRefreshOverview();
      onMutated();
    } catch (error) {
      setRotateError(
        error instanceof ApiError ? error.message : "Unable to rotate API key.",
      );
      notify("Unable to rotate API key", "error");
    } finally {
      setRotatePending(false);
    }
  };

  const submitRevoke = async () => {
    if (!revokeTarget || revokePending) return;
    setRevokePending(true);
    setRevokeError(null);
    try {
      await apiPatch<AgentMutationResponse>(
        `/api/console/agents/${encodeURIComponent(revokeTarget.id)}`,
        { status: "revoked" },
      );
      notify(`Agent ${revokeTarget.name} revoked`, "success");
      setRevokeTarget(null);
      await onRefreshOverview();
      onMutated();
    } catch (error) {
      setRevokeError(
        error instanceof ApiError ? error.message : "Unable to revoke agent.",
      );
      notify("Unable to revoke agent", "error");
    } finally {
      setRevokePending(false);
    }
  };

  const toggleStatus = async (agent: OverviewAgent) => {
    const nextStatus = agent.status === "active" ? "paused" : "active";
    setStatusPendingId(agent.id);
    try {
      await apiPatch<AgentMutationResponse>(
        `/api/console/agents/${encodeURIComponent(agent.id)}`,
        { status: nextStatus },
      );
      notify(
        `${agent.name} ${nextStatus === "active" ? "activated" : "paused"}`,
        "success",
      );
      await onRefreshOverview();
      onMutated();
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Unable to update agent status",
        "error",
      );
    } finally {
      setStatusPendingId(null);
    }
  };

  return (
    <>
      <section className="page-head" aria-labelledby="agents-heading">
        <div className="page-head__text">
          <span className="eyebrow">Identity &amp; registry</span>
          <h2 className="page-head__title" id="agents-heading">
            Agent registry
          </h2>
          <p className="page-head__desc">
            Register AI agents, inspect their scoped mandates, rotate API keys, and
            revoke access without redeploying.
          </p>
        </div>
        <div className="page-head__actions">
          <button type="button" className="btn btn--primary" onClick={openCreate}>
            <Icon name="plus" size={15} />
            Register agent
          </button>
        </div>
      </section>

      {overview.agents.length === 0 ? (
        <section className="card">
          <EmptyState
            icon="agents"
            title="No agents registered"
            text="Register an agent to issue an API key, then assign it a signed mandate."
            action={
              <button type="button" className="btn btn--primary btn--sm" onClick={openCreate}>
                <Icon name="plus" size={14} />
                Register agent
              </button>
            }
          />
        </section>
      ) : (
        <div className="entity-grid">
          {overview.agents.map((agent) => {
            const busy = statusPendingId === agent.id;
            const revoked = agent.status === "revoked";
            return (
              <article className="card entity-card" key={agent.id}>
                <div className="entity-card__head">
                  <div className="entity-card__title-wrap">
                    <div className="entity-card__title-row">
                      <h3 className="entity-card__title">{agent.name}</h3>
                      <StatusBadge status={agent.status} />
                    </div>
                    <div className="entity-card__tags">
                      <span className="pill pill--indigo">{agent.kind}</span>
                      {agent.requestSignatureRequired ? (
                        <span className="pill pill--amber">
                          <Icon name="lock" size={11} />
                          Request signature required
                        </span>
                      ) : (
                        <span className="pill">No request signature</span>
                      )}
                    </div>
                  </div>
                </div>

                {agent.description ? (
                  <p className="entity-card__desc">{agent.description}</p>
                ) : null}

                <div className="entity-card__section">
                  <p className="entity-card__section-label">Mandate guardrails</p>
                  {agent.mandate ? (
                    <>
                      <div className="entity-card__mandate-title">
                        <span>{agent.mandate.name}</span>
                        <StatusBadge status={agent.mandate.status} />
                        <span className="pill">{agent.mandate.risk_tier} risk</span>
                        <span className="pill">v{agent.mandate.version}</span>
                      </div>
                      <div className="chip-row">
                        {agent.mandate.allowed_actions.map((action) => (
                          <span className="chip mono" key={action}>
                            {action}
                          </span>
                        ))}
                      </div>
                      <dl className="stat-grid">
                        <div>
                          <dt>Per txn cap</dt>
                          <dd>{formatINR(agent.mandate.per_txn_cap)}</dd>
                        </div>
                        <div>
                          <dt>Daily cap</dt>
                          <dd>{formatINR(agent.mandate.daily_cap)}</dd>
                        </div>
                        <div>
                          <dt>Approval threshold</dt>
                          <dd>{formatINR(agent.mandate.approval_threshold)}</dd>
                        </div>
                        <div>
                          <dt>Valid until</dt>
                          <dd>{formatDate(agent.mandate.valid_until)}</dd>
                        </div>
                      </dl>
                      {agent.mandate.require_human_actions.length > 0 ? (
                        <p className="entity-card__line">
                          <span className="meta-label">Human approval</span>{" "}
                          <span className="mono">
                            {agent.mandate.require_human_actions.join(", ")}
                          </span>
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <div className="notice notice--amber">
                      <Icon name="alert" size={14} />
                      <span>
                        No mandate assigned. This agent will be blocked with{" "}
                        <code className="mono">NO_MANDATE</code>.{" "}
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => onNavigate("mandates")}
                        >
                          Create a mandate
                        </button>
                      </span>
                    </div>
                  )}
                </div>

                <div className="entity-card__section entity-card__section--keys">
                  <div className="key-row">
                    <span className="meta-label">API key</span>
                    <span className="mono key-mask">
                      {maskKey(agent.apiKeyPrefix, agent.apiKeyLast4)}
                    </span>
                  </div>
                  <div className="key-row">
                    <span className="meta-label">Key expiry</span>
                    <span>{formatDate(agent.apiKeyExpiresAt)}</span>
                  </div>
                </div>

                <div className="entity-card__actions">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setRotateError(null);
                      setRotateTarget(agent);
                    }}
                    disabled={revoked}
                  >
                    <Icon name="key" size={14} />
                    Rotate API key
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => void toggleStatus(agent)}
                    disabled={revoked || busy}
                  >
                    {busy ? (
                      <Spinner size={13} />
                    ) : (
                      <Icon name={agent.status === "active" ? "pause" : "play"} size={14} />
                    )}
                    {agent.status === "active" ? "Pause" : "Activate"}
                  </button>
                  {!revoked ? (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm btn--danger-ghost"
                      onClick={() => {
                        setRevokeError(null);
                        setRevokeTarget(agent);
                      }}
                    >
                      <Icon name="trash" size={14} />
                      Revoke
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {createOpen ? (
        <Modal
          title="Register agent"
          onClose={() => {
            if (!creating) setCreateOpen(false);
          }}
          closeDisabled={creating}
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setCreateOpen(false)}
                disabled={creating}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="create-agent-form"
                className="btn btn--primary"
                disabled={creating}
              >
                {creating ? <Spinner size={14} /> : <Icon name="plus" size={14} />}
                {creating ? "Registering…" : "Register agent"}
              </button>
            </>
          }
        >
          <form id="create-agent-form" className="form-stack" onSubmit={submitCreate} noValidate>
            <div className="field">
              <label htmlFor="agent-name">Name</label>
              <input
                id="agent-name"
                value={form.name}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, name: event.target.value }))
                }
                maxLength={80}
                placeholder="e.g. Treasury Operations Agent"
                disabled={creating}
                aria-invalid={Boolean(formErrors.name)}
              />
              {formErrors.name ? (
                <span className="field__error">{formErrors.name}</span>
              ) : null}
            </div>
            <div className="field">
              <label htmlFor="agent-kind">Kind</label>
              <input
                id="agent-kind"
                value={form.kind}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, kind: event.target.value }))
                }
                maxLength={40}
                placeholder="e.g. treasury"
                disabled={creating}
                aria-invalid={Boolean(formErrors.kind)}
              />
              <span className="field__hint">
                Lowercase identifier used to group agents (payouts, kyc, collections).
              </span>
              {formErrors.kind ? (
                <span className="field__error">{formErrors.kind}</span>
              ) : null}
            </div>
            <div className="field">
              <label htmlFor="agent-description">Description (optional)</label>
              <textarea
                id="agent-description"
                rows={3}
                value={form.description}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, description: event.target.value }))
                }
                maxLength={1000}
                placeholder="What does this agent do?"
                disabled={creating}
              />
              {formErrors.description ? (
                <span className="field__error">{formErrors.description}</span>
              ) : null}
            </div>
            {formError && Object.keys(formErrors).length === 0 ? (
              <div className="form-alert form-alert--error" role="alert">
                {formError}
              </div>
            ) : null}
          </form>
        </Modal>
      ) : null}

      {keyReveal ? (
        <Modal
          title={keyReveal.title}
          onClose={() => setKeyReveal(null)}
          footer={
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setKeyReveal(null)}
            >
              I have stored the key
            </button>
          }
        >
          <div className="notice notice--amber">
            <Icon name="alert" size={15} />
            <span>
              <strong>Shown once.</strong> {keyReveal.warning}
            </span>
          </div>
          <p className="modal__desc">
            Raw API key for <strong>{keyReveal.agentName}</strong>
          </p>
          <div className="key-reveal">
            <code className="mono">{keyReveal.apiKey}</code>
            <CopyButton text={keyReveal.apiKey} label="Copy key" />
          </div>
        </Modal>
      ) : null}

      {rotateTarget ? (
        <ConfirmModal
          title="Rotate API key"
          description={
            <span>
              Rotating the key for <strong>{rotateTarget.name}</strong> invalidates
              the previous key immediately. The new key will be shown once.
            </span>
          }
          confirmLabel="Rotate key"
          showReason={false}
          pending={rotatePending}
          error={rotateError}
          onConfirm={() => void submitRotate()}
          onClose={() => {
            if (!rotatePending) {
              setRotateTarget(null);
              setRotateError(null);
            }
          }}
        />
      ) : null}

      {revokeTarget ? (
        <ConfirmModal
          title="Revoke agent"
          description={
            <span>
              Revoke <strong>{revokeTarget.name}</strong>? This permanently disables
              the agent for authorization requests. Existing audit history is kept.
            </span>
          }
          confirmLabel="Revoke agent"
          tone="danger"
          showReason={false}
          pending={revokePending}
          error={revokeError}
          onConfirm={() => void submitRevoke()}
          onClose={() => {
            if (!revokePending) {
              setRevokeTarget(null);
              setRevokeError(null);
            }
          }}
        />
      ) : null}
    </>
  );
}
