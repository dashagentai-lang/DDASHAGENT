"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, apiGet, apiPost } from "@/lib/client-api";
import { formatDateTime } from "@/lib/format";
import { Icon } from "./icons";
import { ConfirmModal, EmptyState, ErrorCard, LoadingBlock, StatusBadge } from "./ui";
import type {
  KillSwitchResponse,
  Notify,
  OverviewResponse,
} from "./types";

type KillTarget =
  | { scope: "tenant"; active: boolean }
  | { scope: "agent"; agentId: string; agentName: string; active: boolean };

export function KillSwitchPage({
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
  const [state, setState] = useState<KillSwitchResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<KillTarget | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiGet<KillSwitchResponse>("/api/console/kill-switch");
      setState(response);
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to load kill-switch state.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const openTarget = (next: KillTarget) => {
    setReason("");
    setModalError(null);
    setTarget(next);
  };

  const submit = async () => {
    if (!target || pending) return;
    setPending(true);
    setModalError(null);
    try {
      const body =
        target.scope === "tenant"
          ? {
              active: target.active,
              scope: "tenant",
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            }
          : {
              active: target.active,
              scope: "agent",
              agent_id: target.agentId,
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            };
      const response = await apiPost<KillSwitchResponse>(
        "/api/console/kill-switch",
        body,
      );
      setState(response);
      notify(
        target.scope === "tenant"
          ? `Tenant kill switch ${target.active ? "activated" : "released"}`
          : `Agent kill switch ${target.active ? "activated" : "released"} for ${target.agentName}`,
        target.active ? "error" : "success",
      );
      setTarget(null);
      await onRefreshOverview();
      onMutated();
    } catch (err) {
      setModalError(
        err instanceof ApiError ? err.message : "Unable to update kill switch.",
      );
      notify("Unable to update kill switch", "error");
    } finally {
      setPending(false);
    }
  };

  const activeAgentIds = new Set(
    (state?.agents ?? []).map((entry) => entry.agentId ?? entry.id ?? ""),
  );
  const agentSwitchMap = new Map(
    (state?.agents ?? []).map((entry) => [entry.agentId ?? entry.id ?? "", entry]),
  );
  const tenantActive = Boolean(state?.tenant.active ?? overview.killSwitch.tenantActive);

  return (
    <>
      <section className="page-head" aria-labelledby="kill-heading">
        <div className="page-head__text">
          <span className="eyebrow">Emergency controls</span>
          <h2 className="page-head__title" id="kill-heading">
            Kill switch
          </h2>
          <p className="page-head__desc">
            Freeze agent activity across the workspace or for a single agent. An
            active kill switch blocks every action at authorization and approval
            re-check, regardless of mandate scope or pending approvals.
          </p>
        </div>
      </section>

      {loading && state === null ? (
        <section className="card">
          <LoadingBlock label="Loading kill-switch state…" />
        </section>
      ) : error ? (
        <ErrorCard
          title="Unable to load kill-switch state"
          message={error}
          onRetry={() => void load()}
        />
      ) : (
        <>
          <section
            className={`card kill-hero${tenantActive ? " kill-hero--active" : ""}`}
            aria-labelledby="tenant-kill-heading"
          >
            <div className="kill-hero__main">
              <div className="kill-hero__head">
                <span
                  className={`kill-state-pill${
                    tenantActive ? " kill-state-pill--on" : " kill-state-pill--off"
                  }`}
                >
                  <span className="pill__dot" />
                  {tenantActive ? "TENANT SWITCH ACTIVE" : "TENANT SWITCH INACTIVE"}
                </span>
                <h3 className="card__title" id="tenant-kill-heading">
                  Tenant-wide kill switch
                </h3>
              </div>
              <p className="kill-hero__desc">
                {tenantActive
                  ? "All agent authorization requests are currently blocked. Approvals will also fail policy re-check while this switch is active."
                  : "No tenant-wide freeze is active. Agents are evaluated against their mandates and approval rules."}
              </p>
              <dl className="meta-list meta-list--compact kill-hero__meta">
                <div className="meta-list__row">
                  <dt>Reason</dt>
                  <dd>{state?.tenant.reason || "No reason recorded"}</dd>
                </div>
                <div className="meta-list__row">
                  <dt>Last updated</dt>
                  <dd>{formatDateTime(state?.tenant.updatedAt)}</dd>
                </div>
                <div className="meta-list__row">
                  <dt>Updated by</dt>
                  <dd className="mono">{state?.tenant.updatedBy ?? "—"}</dd>
                </div>
              </dl>
            </div>
            <div className="kill-hero__control">
              <button
                type="button"
                role="switch"
                aria-checked={tenantActive}
                aria-label="Tenant-wide kill switch"
                className="switch kill-hero__switch"
                onClick={() =>
                  openTarget({ scope: "tenant", active: !tenantActive })
                }
              />
              <button
                type="button"
                className={`btn ${tenantActive ? "btn--primary" : "btn--danger"}`}
                onClick={() =>
                  openTarget({ scope: "tenant", active: !tenantActive })
                }
              >
                <Icon name="kill" size={15} />
                {tenantActive ? "Release tenant kill switch" : "Activate tenant kill switch"}
              </button>
              <p className="kill-hero__hint">
                {tenantActive
                  ? "Release to resume normal policy evaluation."
                  : "Activating immediately blocks all agents in this workspace."}
              </p>
            </div>
          </section>

          <section className="card" aria-labelledby="agent-kill-heading">
            <div className="card__head">
              <div className="card__head-main">
                <h3 className="card__title" id="agent-kill-heading">
                  Per-agent kill switches
                </h3>
                <p className="card__desc">
                  Isolate a single agent without disturbing other workloads. An
                  active switch blocks all actions for that agent regardless of its
                  mandate or approval status.
                </p>
              </div>
              <div className="card__head-side">
                <span className="pill">
                  <span className="pill__dot" />
                  {activeAgentIds.size} active agent switch
                  {activeAgentIds.size === 1 ? "" : "es"}
                </span>
              </div>
            </div>
            {overview.agents.length === 0 ? (
              <EmptyState
                icon="agents"
                title="No agents in this workspace"
                text="Register an agent before configuring per-agent kill switches."
              />
            ) : (
              <ul className="agent-kill-list">
                {overview.agents.map((agent) => {
                  const switchState = agentSwitchMap.get(agent.id);
                  const active = Boolean(switchState?.active);
                  return (
                    <li
                      className={`agent-kill-row${active ? " agent-kill-row--on" : ""}`}
                      key={agent.id}
                    >
                      <div className="agent-kill-row__main">
                        <div className="agent-kill-row__title">
                          <span className="agent-kill-row__name">{agent.name}</span>
                          <span className="pill pill--indigo">{agent.kind}</span>
                          <StatusBadge status={agent.status} />
                          <span
                            className={`kill-state-pill${
                              active
                                ? " kill-state-pill--on"
                                : " kill-state-pill--off"
                            }`}
                          >
                            <span className="pill__dot" />
                            {active ? "SWITCH ACTIVE" : "SWITCH INACTIVE"}
                          </span>
                        </div>
                        <p className="agent-kill-row__meta">
                          {active
                            ? `Reason: ${switchState?.reason || "No reason recorded"} · updated ${formatDateTime(
                                switchState?.updatedAt,
                              )}`
                            : "Agent actions follow its mandate and approval policy."}
                        </p>
                      </div>
                      <div className="agent-kill-row__control">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={active}
                          aria-label={`Kill switch for ${agent.name}`}
                          className="switch"
                          onClick={() =>
                            openTarget({
                              scope: "agent",
                              agentId: agent.id,
                              agentName: agent.name,
                              active: !active,
                            })
                          }
                        />
                        <button
                          type="button"
                          className={`btn btn--sm ${active ? "btn--ghost" : "btn--danger-ghost"}`}
                          onClick={() =>
                            openTarget({
                              scope: "agent",
                              agentId: agent.id,
                              agentName: agent.name,
                              active: !active,
                            })
                          }
                        >
                          {active ? "Release" : "Activate"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      {target ? (
        <ConfirmModal
          title={
            target.scope === "tenant"
              ? target.active
                ? "Activate tenant kill switch"
                : "Release tenant kill switch"
              : target.active
                ? `Activate kill switch for ${target.agentName}`
                : `Release kill switch for ${target.agentName}`
          }
          description={
            <span>
              {target.active
                ? "While active, every agent action in scope is blocked with reason KILL_SWITCH_ACTIVE, regardless of mandate or approval."
                : "Releasing restores normal policy evaluation immediately. Existing receipts and audit history are unchanged."}
            </span>
          }
          confirmLabel={target.active ? "Activate switch" : "Release switch"}
          tone={target.active ? "danger" : "primary"}
          reasonLabel="Reason (optional, recorded in audit ledger)"
          reason={reason}
          onReasonChange={setReason}
          pending={pending}
          error={modalError}
          onConfirm={() => void submit()}
          onClose={() => {
            if (!pending) {
              setTarget(null);
              setModalError(null);
            }
          }}
        />
      ) : null}
    </>
  );
}
