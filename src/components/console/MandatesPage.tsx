"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError, apiGet, apiPatch, apiPost, fieldErrorsFromDetails } from "@/lib/client-api";
import {
  formatDate,
  formatINR,
  fromDateTimeLocal,
  parseActionList,
  toDateTimeLocal,
} from "@/lib/format";
import { ACTION_CATALOG_NAMES, ACTION_OPTIONS } from "./actions";
import { Icon } from "./icons";
import {
  ConfirmModal,
  EmptyState,
  ErrorCard,
  LoadingBlock,
  Modal,
  Spinner,
  StatusBadge,
} from "./ui";
import type {
  MandateItem,
  MandatesResponse,
  Notify,
  OverviewAgent,
  OverviewResponse,
} from "./types";

type MandateFormState = {
  agentId: string;
  name: string;
  riskTier: "LOW" | "MEDIUM" | "HIGH";
  selectedActions: string[];
  extraActions: string;
  selectedHuman: string[];
  extraHuman: string;
  perTxn: string;
  daily: string;
  monthly: string;
  threshold: string;
  validUntil: string;
};

const CATALOG = ACTION_OPTIONS;
const CATALOG_SET = new Set(ACTION_CATALOG_NAMES);

function emptyForm(agents: OverviewAgent[]): MandateFormState {
  const preferred =
    agents.find((agent) => agent.status === "active" && !agent.mandate) ??
    agents.find((agent) => agent.status === "active") ??
    agents[0];
  return {
    agentId: preferred?.id ?? "",
    name: "",
    riskTier: "MEDIUM",
    selectedActions: [],
    extraActions: "",
    selectedHuman: [],
    extraHuman: "",
    perTxn: "0",
    daily: "0",
    monthly: "",
    threshold: "0",
    validUntil: "",
  };
}

function formFromMandate(mandate: MandateItem): MandateFormState {
  return {
    agentId: mandate.agent_id,
    name: mandate.name,
    riskTier: (mandate.risk_tier as MandateFormState["riskTier"]) ?? "MEDIUM",
    selectedActions: mandate.allowed_actions.filter((a) => CATALOG_SET.has(a)),
    extraActions: mandate.allowed_actions.filter((a) => !CATALOG_SET.has(a)).join(", "),
    selectedHuman: mandate.require_human_actions.filter((a) => CATALOG_SET.has(a)),
    extraHuman: mandate.require_human_actions
      .filter((a) => !CATALOG_SET.has(a))
      .join(", "),
    perTxn: String(mandate.per_txn_cap),
    daily: String(mandate.daily_cap),
    monthly: mandate.monthly_cap === null ? "" : String(mandate.monthly_cap),
    threshold: String(mandate.approval_threshold),
    validUntil: toDateTimeLocal(mandate.valid_until),
  };
}

function parseCap(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return Number.NaN;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
}

export function MandatesPage({
  overview,
  onRefreshOverview,
  onMutated,
  refreshKey,
  notify,
}: {
  overview: OverviewResponse;
  onRefreshOverview: () => Promise<void>;
  onMutated: () => void;
  refreshKey: number;
  notify: Notify;
}) {
  const [mandates, setMandates] = useState<MandateItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalState, setModalState] = useState<
    null | { mode: "create" } | { mode: "edit"; mandate: MandateItem }
  >(null);
  const [form, setForm] = useState<MandateFormState>(() => emptyForm(overview.agents));
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<MandateItem | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revokePending, setRevokePending] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiGet<MandatesResponse>("/api/console/mandates");
      setMandates(response.mandates);
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to load mandates.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const agentNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const agent of overview.agents) map.set(agent.id, agent.name);
    return map;
  }, [overview.agents]);

  const openCreate = () => {
    setForm(emptyForm(overview.agents));
    setFormErrors({});
    setFormError(null);
    setModalState({ mode: "create" });
  };

  const openEdit = (mandate: MandateItem) => {
    setForm(formFromMandate(mandate));
    setFormErrors({});
    setFormError(null);
    setModalState({ mode: "edit", mandate });
  };

  const toggleValue = (
    key: "selectedActions" | "selectedHuman",
    value: string,
  ) => {
    setForm((prev) => {
      const current = prev[key];
      return {
        ...prev,
        [key]: current.includes(value)
          ? current.filter((item) => item !== value)
          : [...current, value],
      };
    });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!modalState || saving) return;
    const isCreate = modalState.mode === "create";
    const errors: Record<string, string> = {};
    const allowed = Array.from(
      new Set([...form.selectedActions, ...parseActionList(form.extraActions)]),
    );
    const human = Array.from(
      new Set([...form.selectedHuman, ...parseActionList(form.extraHuman)]),
    );
    const perTxn = parseCap(form.perTxn);
    const daily = parseCap(form.daily);
    const monthly = form.monthly.trim() ? parseCap(form.monthly) : null;
    const threshold = parseCap(form.threshold);
    let validUntilIso: string | undefined;

    if (isCreate && !form.agentId) errors.agent_id = "Select an agent.";
    if (!form.name.trim()) errors.name = "Mandate name is required.";
    if (allowed.length === 0) {
      errors.allowed_actions = "Select or enter at least one allowed action.";
    }
    if (perTxn === null || Number.isNaN(perTxn)) {
      errors.per_txn_cap = "Enter a non-negative whole number.";
    }
    if (daily === null || Number.isNaN(daily)) {
      errors.daily_cap = "Enter a non-negative whole number.";
    }
    if (monthly !== null && Number.isNaN(monthly)) {
      errors.monthly_cap = "Enter a non-negative whole number or leave empty.";
    }
    if (threshold === null || Number.isNaN(threshold)) {
      errors.approval_threshold = "Enter a non-negative whole number.";
    }
    if (form.validUntil.trim()) {
      const converted = fromDateTimeLocal(form.validUntil);
      if (!converted) {
        errors.valid_until = "Enter a valid expiry date-time.";
      } else {
        validUntilIso = converted;
      }
    }
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) return;

    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      allowed_actions: allowed,
      per_txn_cap: perTxn,
      daily_cap: daily,
      monthly_cap: monthly,
      approval_threshold: threshold,
      require_human_actions: human,
      risk_tier: form.riskTier,
      ...(validUntilIso ? { valid_until: validUntilIso } : {}),
    };
    if (isCreate) {
      payload.agent_id = form.agentId;
      payload.status = "active";
    }

    setSaving(true);
    setFormError(null);
    try {
      if (isCreate) {
        await apiPost<{ ok: true; mandate: MandateItem }>(
          "/api/console/mandates",
          payload,
        );
        notify(`Mandate ${form.name.trim()} created`, "success");
      } else {
        await apiPatch<{ ok: true; mandate: MandateItem }>(
          `/api/console/mandates/${encodeURIComponent(modalState.mandate.id)}`,
          payload,
        );
        notify(`Mandate ${form.name.trim()} updated`, "success");
      }
      setModalState(null);
      await load();
      await onRefreshOverview();
      onMutated();
    } catch (err) {
      if (err instanceof ApiError) {
        setFormErrors(fieldErrorsFromDetails(err.details));
        setFormError(err.message);
      } else {
        setFormError("Unable to save mandate. Please try again.");
      }
      notify("Unable to save mandate", "error");
    } finally {
      setSaving(false);
    }
  };

  const submitRevoke = async () => {
    if (!revokeTarget || revokePending) return;
    setRevokePending(true);
    setRevokeError(null);
    try {
      await apiPost(
        `/api/console/mandates/${encodeURIComponent(revokeTarget.id)}/revoke`,
        { ...(revokeReason.trim() ? { reason: revokeReason.trim() } : {}) },
      );
      notify(`Mandate ${revokeTarget.name} revoked`, "success");
      setRevokeTarget(null);
      setRevokeReason("");
      await load();
      await onRefreshOverview();
      onMutated();
    } catch (err) {
      setRevokeError(
        err instanceof ApiError ? err.message : "Unable to revoke mandate.",
      );
      notify("Unable to revoke mandate", "error");
    } finally {
      setRevokePending(false);
    }
  };

  return (
    <>
      <section className="page-head" aria-labelledby="mandates-heading">
        <div className="page-head__text">
          <span className="eyebrow">Signed authority</span>
          <h2 className="page-head__title" id="mandates-heading">
            Mandate registry
          </h2>
          <p className="page-head__desc">
            Scoped, hybrid-signed permissions that bound what each agent can do.
            Every update increments the version and re-signs the mandate payload.
          </p>
        </div>
        <div className="page-head__actions">
          <button type="button" className="btn btn--primary" onClick={openCreate}>
            <Icon name="plus" size={15} />
            New mandate
          </button>
        </div>
      </section>

      {loading && mandates === null ? (
        <section className="card">
          <LoadingBlock label="Loading mandates…" />
        </section>
      ) : error ? (
        <ErrorCard
          title="Unable to load mandates"
          message={error}
          onRetry={() => void load()}
        />
      ) : mandates && mandates.length === 0 ? (
        <section className="card">
          <EmptyState
            icon="mandates"
            title="No mandates yet"
            text="Create a signed mandate to authorize actions for an agent."
            action={
              <button type="button" className="btn btn--primary btn--sm" onClick={openCreate}>
                <Icon name="plus" size={14} />
                New mandate
              </button>
            }
          />
        </section>
      ) : (
        <div className="entity-grid entity-grid--two">
          {(mandates ?? []).map((mandate) => {
            const revoked = mandate.status === "revoked";
            return (
              <article className="card entity-card" key={mandate.id}>
                <div className="entity-card__head">
                  <div className="entity-card__title-wrap">
                    <div className="entity-card__title-row">
                      <h3 className="entity-card__title">{mandate.name}</h3>
                      <StatusBadge status={mandate.status} />
                    </div>
                    <div className="entity-card__tags">
                      <span className="pill pill--indigo">
                        {mandate.agentName || agentNames.get(mandate.agent_id) || "Unknown agent"}
                      </span>
                      <span className="pill">{mandate.risk_tier} risk</span>
                      <span className="pill">v{mandate.version}</span>
                      {mandate.signatureValid ? (
                        <span className="pill pill--emerald">
                          <Icon name="shieldCheck" size={11} />
                          Hybrid signature valid
                        </span>
                      ) : (
                        <span className="pill pill--red">
                          <Icon name="alert" size={11} />
                          Signature invalid
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {revoked && mandate.revoked_reason ? (
                  <div className="notice notice--red">
                    <Icon name="alert" size={14} />
                    <span>
                      Revoked{mandate.revoked_at ? ` on ${formatDate(mandate.revoked_at)}` : ""}:{" "}
                      {mandate.revoked_reason}
                    </span>
                  </div>
                ) : null}

                <div className="entity-card__section">
                  <p className="entity-card__section-label">Allowed actions</p>
                  <div className="chip-row">
                    {mandate.allowed_actions.map((action) => (
                      <span className="chip mono" key={action}>
                        {action}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="entity-card__section">
                  <p className="entity-card__section-label">Numeric guardrails</p>
                  <dl className="stat-grid">
                    <div>
                      <dt>Per-txn cap</dt>
                      <dd>{formatINR(mandate.per_txn_cap)}</dd>
                    </div>
                    <div>
                      <dt>Daily cap</dt>
                      <dd>{formatINR(mandate.daily_cap)}</dd>
                    </div>
                    <div>
                      <dt>Monthly cap</dt>
                      <dd>
                        {mandate.monthly_cap === null ? "—" : formatINR(mandate.monthly_cap)}
                      </dd>
                    </div>
                    <div>
                      <dt>Approval threshold</dt>
                      <dd>{formatINR(mandate.approval_threshold)}</dd>
                    </div>
                    <div>
                      <dt>Valid from</dt>
                      <dd>{formatDate(mandate.valid_from)}</dd>
                    </div>
                    <div>
                      <dt>Valid until</dt>
                      <dd>{formatDate(mandate.valid_until)}</dd>
                    </div>
                  </dl>
                </div>

                <div className="entity-card__section">
                  <p className="entity-card__section-label">Requires human approval</p>
                  {mandate.require_human_actions.length > 0 ? (
                    <div className="chip-row">
                      {mandate.require_human_actions.map((action) => (
                        <span className="chip chip--amber mono" key={action}>
                          {action}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="muted">No actions explicitly require approval</span>
                  )}
                </div>

                <div className="entity-card__actions">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => openEdit(mandate)}
                    disabled={revoked}
                  >
                    <Icon name="edit" size={14} />
                    Edit mandate
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm btn--danger-ghost"
                    onClick={() => {
                      setRevokeReason("");
                      setRevokeError(null);
                      setRevokeTarget(mandate);
                    }}
                    disabled={revoked}
                  >
                    <Icon name="trash" size={14} />
                    Revoke mandate
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {modalState ? (
        <Modal
          title={modalState.mode === "create" ? "New mandate" : "Edit mandate"}
          onClose={() => {
            if (!saving) setModalState(null);
          }}
          closeDisabled={saving}
          wide
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setModalState(null)}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="mandate-form"
                className="btn btn--primary"
                disabled={saving}
              >
                {saving ? <Spinner size={14} /> : <Icon name="shieldCheck" size={14} />}
                {saving
                  ? "Saving…"
                  : modalState.mode === "create"
                    ? "Create mandate"
                    : "Save changes"}
              </button>
            </>
          }
        >
          <form id="mandate-form" className="form-stack" onSubmit={submit} noValidate>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="mandate-agent">Agent</label>
                <select
                  id="mandate-agent"
                  value={form.agentId}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, agentId: event.target.value }))
                  }
                  disabled={saving || modalState.mode === "edit"}
                  aria-invalid={Boolean(formErrors.agent_id)}
                >
                  <option value="">Select an agent…</option>
                  {overview.agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name} ({agent.kind})
                    </option>
                  ))}
                </select>
                {modalState.mode === "edit" ? (
                  <span className="field__hint">
                    Agent cannot be changed for an existing mandate.
                  </span>
                ) : null}
                {formErrors.agent_id ? (
                  <span className="field__error">{formErrors.agent_id}</span>
                ) : null}
              </div>
              <div className="field">
                <label htmlFor="mandate-name">Name</label>
                <input
                  id="mandate-name"
                  value={form.name}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                  maxLength={120}
                  placeholder="e.g. Payouts Disbursal Mandate"
                  disabled={saving}
                  aria-invalid={Boolean(formErrors.name)}
                />
                {formErrors.name ? (
                  <span className="field__error">{formErrors.name}</span>
                ) : null}
              </div>
            </div>

            <div className="form-grid form-grid--three">
              <div className="field">
                <label htmlFor="mandate-risk">Risk tier</label>
                <select
                  id="mandate-risk"
                  value={form.riskTier}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      riskTier: event.target.value as MandateFormState["riskTier"],
                    }))
                  }
                  disabled={saving}
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="mandate-per-txn">Per-txn cap (₹)</label>
                <input
                  id="mandate-per-txn"
                  inputMode="numeric"
                  value={form.perTxn}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, perTxn: event.target.value }))
                  }
                  disabled={saving}
                  aria-invalid={Boolean(formErrors.per_txn_cap)}
                />
                {formErrors.per_txn_cap ? (
                  <span className="field__error">{formErrors.per_txn_cap}</span>
                ) : null}
              </div>
              <div className="field">
                <label htmlFor="mandate-daily">Daily cap (₹)</label>
                <input
                  id="mandate-daily"
                  inputMode="numeric"
                  value={form.daily}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, daily: event.target.value }))
                  }
                  disabled={saving}
                  aria-invalid={Boolean(formErrors.daily_cap)}
                />
                {formErrors.daily_cap ? (
                  <span className="field__error">{formErrors.daily_cap}</span>
                ) : null}
              </div>
              <div className="field">
                <label htmlFor="mandate-monthly">Monthly cap (₹, optional)</label>
                <input
                  id="mandate-monthly"
                  inputMode="numeric"
                  value={form.monthly}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, monthly: event.target.value }))
                  }
                  placeholder="No monthly limit"
                  disabled={saving}
                  aria-invalid={Boolean(formErrors.monthly_cap)}
                />
                {formErrors.monthly_cap ? (
                  <span className="field__error">{formErrors.monthly_cap}</span>
                ) : null}
              </div>
              <div className="field">
                <label htmlFor="mandate-threshold">Approval threshold (₹)</label>
                <input
                  id="mandate-threshold"
                  inputMode="numeric"
                  value={form.threshold}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, threshold: event.target.value }))
                  }
                  disabled={saving}
                  aria-invalid={Boolean(formErrors.approval_threshold)}
                />
                {formErrors.approval_threshold ? (
                  <span className="field__error">{formErrors.approval_threshold}</span>
                ) : null}
              </div>
              <div className="field">
                <label htmlFor="mandate-valid-until">Valid until (optional)</label>
                <input
                  id="mandate-valid-until"
                  type="datetime-local"
                  value={form.validUntil}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, validUntil: event.target.value }))
                  }
                  disabled={saving}
                  aria-invalid={Boolean(formErrors.valid_until)}
                />
                {formErrors.valid_until ? (
                  <span className="field__error">{formErrors.valid_until}</span>
                ) : null}
              </div>
            </div>

            <fieldset className="fieldset">
              <legend>Allowed actions</legend>
              <div className="check-grid">
                {CATALOG.map((option) => {
                  const checked = form.selectedActions.includes(option.action);
                  return (
                    <label
                      className={`check-chip${checked ? " is-checked" : ""}`}
                      key={option.action}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleValue("selectedActions", option.action)}
                        disabled={saving}
                      />
                      <span className="mono">{option.action}</span>
                      <span className="check-chip__risk">{option.risk}</span>
                    </label>
                  );
                })}
              </div>
              <div className="field">
                <label htmlFor="mandate-extra-actions">
                  Additional allowed actions (comma-separated)
                </label>
                <input
                  id="mandate-extra-actions"
                  value={form.extraActions}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, extraActions: event.target.value }))
                  }
                  placeholder="e.g. custom_action, another_action"
                  disabled={saving}
                />
              </div>
              {formErrors.allowed_actions ? (
                <span className="field__error">{formErrors.allowed_actions}</span>
              ) : null}
            </fieldset>

            <fieldset className="fieldset">
              <legend>Require human approval for</legend>
              <div className="check-grid">
                {CATALOG.map((option) => {
                  const checked = form.selectedHuman.includes(option.action);
                  return (
                    <label
                      className={`check-chip${checked ? " is-checked check-chip--amber" : ""}`}
                      key={option.action}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleValue("selectedHuman", option.action)}
                        disabled={saving}
                      />
                      <span className="mono">{option.action}</span>
                    </label>
                  );
                })}
              </div>
              <div className="field">
                <label htmlFor="mandate-extra-human">
                  Additional human-approval actions (comma-separated)
                </label>
                <input
                  id="mandate-extra-human"
                  value={form.extraHuman}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, extraHuman: event.target.value }))
                  }
                  placeholder="e.g. issue_refund"
                  disabled={saving}
                />
              </div>
            </fieldset>

            {formError ? (
              <div className="form-alert form-alert--error" role="alert">
                {formError}
              </div>
            ) : null}
          </form>
        </Modal>
      ) : null}

      {revokeTarget ? (
        <ConfirmModal
          title="Revoke mandate"
          description={
            <span>
              Revoke <strong>{revokeTarget.name}</strong> for{" "}
              {revokeTarget.agentName || agentNames.get(revokeTarget.agent_id)}? The
              agent will immediately fail mandate checks for future requests.
            </span>
          }
          confirmLabel="Revoke mandate"
          tone="danger"
          reasonLabel="Revocation reason"
          reason={revokeReason}
          onReasonChange={setRevokeReason}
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
