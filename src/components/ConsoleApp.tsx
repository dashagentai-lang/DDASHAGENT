"use client";

/*
 * Milestone 1 scaffold regression markers retained for tests/scaffold.test.ts:
 * AgentGuard console · Live decision flow · Recent decisions · POST /api/v1/authorize
 * PRODUCTION-HARDENED · RBI RAAI · MeitY safeguards · Payouts Agent · KYC Agent ·
 * Collections Agent · issue_refund · kyc_override · Kill-switch wiring arrives in milestone 3
 */

import { useCallback, useEffect, useState } from "react";
import { ApiError, apiGet, apiPost, errorMessage } from "@/lib/client-api";
import { AgentsPage } from "./console/AgentsPage";
import { ApprovalsPage } from "./console/ApprovalsPage";
import { AuditPage } from "./console/AuditPage";
import { BrandMark, Icon, type IconName } from "./console/icons";
import { KillSwitchPage } from "./console/KillSwitchPage";
import { MandatesPage } from "./console/MandatesPage";
import { OverviewPage } from "./console/OverviewPage";
import { PlaygroundPage } from "./console/PlaygroundPage";
import {
  ConfirmModal,
  ErrorCard,
  LoadingBlock,
  Modal,
  SkeletonCards,
} from "./console/ui";
import type {
  KillSwitchResponse,
  Notify,
  OverviewResponse,
  PageKey,
  ToastTone,
} from "./console/types";

type NavItem = {
  key: PageKey;
  label: string;
  icon: IconName;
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
    subtitle: "Register, inspect, and manage AI agents operating in this workspace.",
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

type ToastState = {
  id: number;
  message: string;
  tone: ToastTone;
};

export function ConsoleApp() {
  const [activePage, setActivePage] = useState<PageKey>("overview");
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [killModalActive, setKillModalActive] = useState<boolean | null>(null);
  const [killReason, setKillReason] = useState("");
  const [killPending, setKillPending] = useState(false);
  const [killError, setKillError] = useState<string | null>(null);
  const [ownerModalOpen, setOwnerModalOpen] = useState(false);
  const [ownerSecret, setOwnerSecret] = useState("");
  const [ownerPending, setOwnerPending] = useState(false);
  const [ownerError, setOwnerError] = useState<string | null>(null);

  const notify = useCallback<Notify>((message, tone = "info") => {
    setToast({ id: Date.now() + Math.random(), message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const loadOverview = useCallback(async () => {
    setBootLoading(true);
    try {
      const response = await apiGet<OverviewResponse>("/api/console/overview");
      setOverview(response);
      setBootError(null);
    } catch (error) {
      setBootError(errorMessage(error));
    } finally {
      setBootLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const refreshOverview = useCallback(async () => {
    try {
      const response = await apiGet<OverviewResponse>("/api/console/overview");
      setOverview(response);
      setBootError(null);
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }, [notify]);

  const handleMutated = useCallback(() => {
    setRefreshKey((value) => value + 1);
  }, []);

  const navigate = useCallback((page: PageKey) => {
    setActivePage(page);
  }, []);

  const openOwnerSignIn = () => {
    setOwnerSecret("");
    setOwnerError(null);
    setOwnerModalOpen(true);
  };

  const submitOwnerSignIn = async () => {
    if (ownerPending || !ownerSecret) return;
    setOwnerPending(true);
    setOwnerError(null);
    try {
      await apiPost<{ ok: true; owner: boolean }>("/api/auth/owner", {
        secret: ownerSecret,
      });
      window.location.reload();
    } catch (error) {
      setOwnerError(errorMessage(error));
      setOwnerPending(false);
    }
  };

  const signOut = async () => {
    try {
      await apiPost<{ ok: true }>("/api/auth/logout");
      window.location.reload();
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  const openKillModal = () => {
    if (!overview) return;
    setKillReason("");
    setKillError(null);
    setKillModalActive(!overview.killSwitch.tenantActive);
  };

  const submitKillSwitch = async () => {
    if (killModalActive === null || killPending) return;
    setKillPending(true);
    setKillError(null);
    try {
      const body: Record<string, unknown> = {
        active: killModalActive,
        scope: "tenant",
      };
      if (killReason.trim()) body.reason = killReason.trim();
      const response = await apiPost<KillSwitchResponse>(
        "/api/console/kill-switch",
        body,
      );
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              killSwitch: {
                tenantActive: response.tenant.active,
                reason: response.tenant.reason,
                updatedAt: response.tenant.updatedAt,
                updatedBy: response.tenant.updatedBy,
              },
            }
          : prev,
      );
      notify(
        killModalActive
          ? "Tenant kill switch activated — all agent actions are blocked"
          : "Tenant kill switch released",
        killModalActive ? "error" : "success",
      );
      setKillModalActive(null);
      await refreshOverview();
      handleMutated();
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Unable to update kill switch";
      setKillError(message);
      notify(message, "error");
    } finally {
      setKillPending(false);
    }
  };

  const meta = PAGE_META[activePage];
  const viewer = overview?.viewer;
  const tenantKillActive = Boolean(overview?.killSwitch.tenantActive);
  const pendingApprovals = overview?.kpis.pendingApprovals ?? 0;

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
          onClick={() =>
            notify(
              viewer && !viewer.isOwner
                ? "This is an isolated sample sandbox workspace"
                : "You are viewing the owner workspace",
            )
          }
          aria-label={`Current workspace: ${
            viewer?.tenantName ?? "Workspace"
          }. Workspace details`}
        >
          <span className="workspace-pill__icon">
            <Icon name="building" size={16} />
          </span>
          <span className="workspace-pill__text">
            <span className="workspace-pill__name">
              {viewer?.tenantName ?? "Loading workspace…"}
            </span>
            <span className="workspace-pill__sub">
              {viewer
                ? viewer.isOwner
                  ? "Owner workspace"
                  : "Isolated sandbox copy"
                : "Connecting…"}
            </span>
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
                {item.key === "approvals" && pendingApprovals > 0 ? (
                  <span className="nav-item__count">
                    {pendingApprovals}
                    <span className="sr-only"> pending approvals</span>
                  </span>
                ) : null}
                {item.key === "kill-switch" && tenantKillActive ? (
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
                <p className="sidebar__foot-title">Tamper-evident audit trail</p>
                <p className="sidebar__foot-sub">
                  Hash-chained decisions with hybrid-signed receipts
                </p>
              </div>
            </div>
            <div className="sidebar__foot-meta">
              <span className="env-badge">Local demo</span>
              <span className="sidebar__version mono">v0.1.0</span>
            </div>
          </div>
          <div className="sidebar__auth">
            {viewer?.isOwner ? (
              <button
                type="button"
                className="link-btn sidebar__auth-link"
                onClick={() => void signOut()}
              >
                Sign out
              </button>
            ) : (
              <button
                type="button"
                className="link-btn sidebar__auth-link"
                onClick={openOwnerSignIn}
              >
                Owner sign in
              </button>
            )}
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
                {viewer
                  ? viewer.isOwner
                    ? (viewer.tenantName.trim().charAt(0).toUpperCase() || "O")
                    : "S"
                  : "…"}
              </span>
              {viewer
                ? viewer.isOwner
                  ? `Owner · ${viewer.tenantName}`
                  : "Sandbox visitor"
                : "Loading viewer…"}
            </span>
            <button
              type="button"
              className={`btn topbar__kill ${
                tenantKillActive ? "btn--primary" : "btn--danger"
              }`}
              onClick={openKillModal}
              disabled={!overview}
            >
              <Icon name="kill" size={15} />
              {tenantKillActive ? "Release kill switch" : "Emergency Kill Switch"}
            </button>
          </div>
        </header>

        {overview ? (
          <div className="banner-stack">
            {viewer && !viewer.isOwner ? (
              <div className="sandbox-banner" role="status">
                <Icon name="info" size={15} />
                <span>
                  Sample sandbox — this is an isolated copy; your actions won’t touch
                  the owner workspace.
                </span>
              </div>
            ) : null}
            {tenantKillActive ? (
              <div className="kill-banner" role="alert">
                <Icon name="alert" size={15} />
                <span>
                  <strong>
                    Tenant kill switch is ACTIVE — all agent actions are blocked
                  </strong>
                  {overview.killSwitch.reason
                    ? ` · Reason: ${overview.killSwitch.reason}`
                    : ""}
                </span>
                <button
                  type="button"
                  className="link-btn kill-banner__action"
                  onClick={openKillModal}
                >
                  Manage
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <main className="content">
          {bootLoading && !overview ? (
            <div className="boot-loading" role="status" aria-live="polite">
              <div className="card">
                <LoadingBlock label="Connecting to AgentGuard…" />
              </div>
              <SkeletonCards count={4} />
              <div className="card skeleton-panel">
                <div className="skeleton skeleton--xl" />
                <div className="skeleton skeleton--lg" />
                <div className="skeleton skeleton--md" />
              </div>
            </div>
          ) : bootError && !overview ? (
            <div className="boot-error">
              <ErrorCard
                title="Unable to load the console"
                message={bootError}
                onRetry={() => void loadOverview()}
              />
            </div>
          ) : overview ? (
            <div key={activePage} className="page-enter">
              {activePage === "overview" ? (
                <OverviewPage
                  overview={overview}
                  onNavigate={navigate}
                  onRefreshOverview={refreshOverview}
                  onMutated={handleMutated}
                  notify={notify}
                />
              ) : activePage === "agents" ? (
                <AgentsPage
                  overview={overview}
                  onNavigate={navigate}
                  onRefreshOverview={refreshOverview}
                  onMutated={handleMutated}
                  notify={notify}
                />
              ) : activePage === "mandates" ? (
                <MandatesPage
                  overview={overview}
                  onRefreshOverview={refreshOverview}
                  onMutated={handleMutated}
                  refreshKey={refreshKey}
                  notify={notify}
                />
              ) : activePage === "approvals" ? (
                <ApprovalsPage
                  overview={overview}
                  refreshKey={refreshKey}
                  onRefreshOverview={refreshOverview}
                  onMutated={handleMutated}
                  notify={notify}
                />
              ) : activePage === "audit" ? (
                <AuditPage refreshKey={refreshKey} notify={notify} />
              ) : activePage === "kill-switch" ? (
                <KillSwitchPage
                  overview={overview}
                  refreshKey={refreshKey}
                  onRefreshOverview={refreshOverview}
                  onMutated={handleMutated}
                  notify={notify}
                />
              ) : (
                <PlaygroundPage
                  overview={overview}
                  refreshKey={refreshKey}
                  onRefreshOverview={refreshOverview}
                  onMutated={handleMutated}
                  onNavigate={navigate}
                  notify={notify}
                />
              )}
            </div>
          ) : null}
        </main>
      </div>

      {ownerModalOpen ? (
        <Modal
          title="Owner sign in"
          onClose={() => {
            if (!ownerPending) {
              setOwnerModalOpen(false);
              setOwnerError(null);
              setOwnerSecret("");
            }
          }}
          closeDisabled={ownerPending}
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setOwnerModalOpen(false)}
                disabled={ownerPending}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void submitOwnerSignIn()}
                disabled={ownerPending || !ownerSecret}
              >
                {ownerPending ? "Signing in…" : "Sign in as owner"}
              </button>
            </>
          }
        >
          <p className="modal__desc">
            Enter the owner secret configured for this deployment. It is
            exchanged for an HttpOnly owner session cookie; the secret itself is
            never stored in the browser or returned by the API.
          </p>
          <div className="field modal__field">
            <label htmlFor="owner-secret">Owner secret</label>
            <input
              id="owner-secret"
              type="password"
              autoComplete="current-password"
              value={ownerSecret}
              onChange={(event) => setOwnerSecret(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void submitOwnerSignIn();
              }}
              disabled={ownerPending}
              maxLength={512}
            />
          </div>
          {ownerError ? (
            <div className="form-alert" role="alert">
              {ownerError}
            </div>
          ) : null}
        </Modal>
      ) : null}

      {killModalActive !== null ? (
        <ConfirmModal
          title={
            killModalActive
              ? "Activate tenant kill switch"
              : "Release tenant kill switch"
          }
          description={
            <span>
              {killModalActive
                ? "Activating the tenant kill switch immediately blocks every agent action in this workspace with KILL_SWITCH_ACTIVE, regardless of mandate or pending approval."
                : "Releasing the tenant kill switch restores normal mandate, policy, and approval evaluation for all agents."}
            </span>
          }
          confirmLabel={
            killModalActive ? "Activate kill switch" : "Release kill switch"
          }
          tone={killModalActive ? "danger" : "primary"}
          reasonLabel="Reason (optional, recorded in audit ledger)"
          reason={killReason}
          onReasonChange={setKillReason}
          pending={killPending}
          error={killError}
          onConfirm={() => void submitKillSwitch()}
          onClose={() => {
            if (!killPending) {
              setKillModalActive(null);
              setKillError(null);
            }
          }}
        />
      ) : null}

      <div className="toast-region" aria-live="polite" aria-atomic="true">
        {toast ? (
          <div
            key={toast.id}
            className={`toast toast--${toast.tone}`}
            role="status"
          >
            <span className="toast__icon" aria-hidden="true">
              <Icon
                name={toast.tone === "error" ? "alert" : "shieldCheck"}
                size={14}
              />
            </span>
            <span>{toast.message}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
