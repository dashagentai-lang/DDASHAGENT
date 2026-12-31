"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError, apiGet, apiPost, fieldErrorsFromDetails } from "@/lib/client-api";
import { decisionLabel, formatINR } from "@/lib/format";
import { ACTION_CATALOG_NAMES, ACTION_OPTIONS } from "./actions";
import { Icon } from "./icons";
import {
  DecisionBadge,
  EmptyState,
  ErrorCard,
  LoadingBlock,
  ResultPanel,
  Spinner,
} from "./ui";
import type {
  AuthorizeResponse,
  KillSwitchResponse,
  Notify,
  OverviewResponse,
  PageKey,
} from "./types";

type FormValues = {
  agentId: string;
  action: string;
  amount: string;
  rail: string;
  counterparty: string;
  description: string;
  requestId: string;
};

type SnippetTab = "curl" | "node" | "python";

function newRequestId(): string {
  return `req_ui_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

const EXPECTED_BY_FLOW: Record<string, string> = {
  "issue_refund:18000": "Expect PAUSED",
  "payout:4500": "Expect ALLOWED",
  "kyc_override:0": "Expect BLOCKED",
  "credit_limit_change:75000": "Expect PAUSED",
  "credit_limit_change:20000": "Expect ALLOWED",
  "send_collections_message:0": "Expect ALLOWED",
  "request_document:0": "Expect ALLOWED",
};

export function PlaygroundPage({
  overview,
  refreshKey,
  onRefreshOverview,
  onMutated,
  onNavigate,
  notify,
}: {
  overview: OverviewResponse;
  refreshKey: number;
  onRefreshOverview: () => Promise<void>;
  onMutated: () => void;
  onNavigate: (page: PageKey) => void;
  notify: Notify;
}) {
  const activeAgents = useMemo(
    () => overview.agents.filter((agent) => agent.status === "active"),
    [overview.agents],
  );
  const [killState, setKillState] = useState<KillSwitchResponse | null>(null);
  const [form, setForm] = useState<FormValues>({
    agentId: "",
    action: "issue_refund",
    amount: "18000",
    rail: "",
    counterparty: "",
    description: "",
    requestId: "",
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<AuthorizeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [snippetTab, setSnippetTab] = useState<SnippetTab>("curl");

  useEffect(() => {
    setForm((prev) =>
      prev.requestId ? prev : { ...prev, requestId: newRequestId() },
    );
  }, []);

  useEffect(() => {
    setForm((prev) => {
      if (activeAgents.length === 0) {
        return prev.agentId ? { ...prev, agentId: "" } : prev;
      }
      if (activeAgents.some((agent) => agent.id === prev.agentId)) return prev;
      return { ...prev, agentId: activeAgents[0].id };
    });
  }, [activeAgents]);

  const loadKillState = useCallback(async () => {
    try {
      const response = await apiGet<KillSwitchResponse>("/api/console/kill-switch");
      setKillState(response);
    } catch {
      setKillState(null);
    }
  }, []);

  useEffect(() => {
    void loadKillState();
  }, [loadKillState, refreshKey]);

  const selectedAgent = overview.agents.find((agent) => agent.id === form.agentId);
  const tenantKillActive =
    overview.killSwitch.tenantActive || Boolean(killState?.tenant.active);
  const agentKillActive = Boolean(
    killState?.agents.some(
      (entry) => (entry.agentId ?? entry.id) === form.agentId && entry.active,
    ),
  );

  const validate = (values: FormValues): Record<string, string> => {
    const errors: Record<string, string> = {};
    if (!values.agentId) errors.agent_id = "Select an active agent.";
    const action = values.action.trim();
    if (action.length < 2) errors.action = "Action must be at least 2 characters.";
    else if (
      action.length > 80 ||
      !/^[A-Za-z0-9][A-Za-z0-9._:/@ -]*$/.test(action)
    ) {
      errors.action = "Action contains unsupported characters.";
    }
    if (!/^\d+$/.test(values.amount.trim())) {
      errors.amount = "Amount must be a whole number of rupees.";
    } else {
      const parsed = Number(values.amount);
      if (parsed < 0 || parsed > 10_000_000) {
        errors.amount = "Amount must be between 0 and 10,000,000 INR.";
      }
    }
    const requestId = values.requestId.trim();
    if (requestId.length < 8) {
      errors.request_id = "Request ID must be at least 8 characters.";
    } else if (
      requestId.length > 128 ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(requestId)
    ) {
      errors.request_id = "Request ID contains unsupported characters.";
    }
    if (values.rail.trim().length > 64) {
      errors.rail = "Rail must be at most 64 characters.";
    }
    if (values.counterparty.trim().length > 200) {
      errors.counterparty = "Counterparty must be at most 200 characters.";
    }
    if (values.description.trim().length > 500) {
      errors.description = "Description must be at most 500 characters.";
    }
    return errors;
  };

  const execute = async (values: FormValues) => {
    setSubmitError(null);
    setLoading(true);
    try {
      const payload: Record<string, unknown> = {
        agent_id: values.agentId,
        request_id: values.requestId.trim(),
        action: values.action.trim(),
        amount: Number(values.amount),
        currency: "INR",
      };
      if (values.rail.trim()) payload.rail = values.rail.trim();
      if (values.counterparty.trim()) payload.counterparty = values.counterparty.trim();
      if (values.description.trim()) payload.description = values.description.trim();
      const response = await apiPost<AuthorizeResponse>("/api/v1/authorize", payload);
      setResult(response);
      notify(
        `${values.action.trim()} ${formatINR(Number(values.amount))}: ${decisionLabel(
          response.decision,
        )}`,
        response.decision === "BLOCK" ? "error" : "success",
      );
      setForm((prev) => ({ ...prev, requestId: newRequestId() }));
      await onRefreshOverview();
      onMutated();
    } catch (err) {
      if (err instanceof ApiError) {
        setFormErrors(fieldErrorsFromDetails(err.details));
        setSubmitError(err.message);
        notify(err.message, "error");
      } else {
        setSubmitError("Unable to send authorization request.");
        notify("Unable to send authorization request", "error");
      }
    } finally {
      setLoading(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (loading) return;
    const errors = validate(form);
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) return;
    await execute(form);
  };

  const runPreset = async (preset: OverviewResponse["demoActions"][number]) => {
    if (loading) return;
    const agent =
      activeAgents.find((item) => item.name === preset.agentName) ??
      overview.agents.find((item) => item.name === preset.agentName);
    if (!agent) {
      const message = `No agent named “${preset.agentName}” exists in this workspace.`;
      setSubmitError(message);
      notify(message, "error");
      return;
    }
    const values: FormValues = {
      agentId: agent.id,
      action: preset.action,
      amount: String(preset.amount),
      rail: "",
      counterparty: "",
      description: preset.description,
      requestId: newRequestId(),
    };
    setForm(values);
    setFormErrors({});
    await execute(values);
  };

  const isCatalogAction = ACTION_CATALOG_NAMES.includes(form.action);
  const actionSelectValue = isCatalogAction ? form.action : "__custom__";

  const snippetBody = useMemo(() => {
    const body: Record<string, unknown> = {
      agent_id: form.agentId || "agt_replace_with_agent_id",
      request_id: form.requestId || "req_ui_demo_0001",
      action: form.action.trim() || "issue_refund",
      amount: /^\d+$/.test(form.amount.trim()) ? Number(form.amount) : 0,
      currency: "INR",
    };
    if (form.rail.trim()) body.rail = form.rail.trim();
    if (form.counterparty.trim()) body.counterparty = form.counterparty.trim();
    if (form.description.trim()) body.description = form.description.trim();
    return body;
  }, [form]);

  const prettyBody = JSON.stringify(snippetBody, null, 2);

  const snippet = useMemo(() => {
    if (snippetTab === "curl") {
      return [
        "curl -s -X POST http://localhost:3000/api/v1/authorize \\",
        '  -H "Content-Type: application/json" \\',
        '  -H "x-agent-key: ag_live_REPLACE_ME" \\',
        '  -H "x-agent-timestamp: $(date +%s)" \\',
        `  -d '${JSON.stringify(snippetBody)}'`,
      ].join("\n");
    }
    if (snippetTab === "node") {
      return [
        "const res = await fetch(\"http://localhost:3000/api/v1/authorize\", {",
        "  method: \"POST\",",
        "  headers: {",
        "    \"content-type\": \"application/json\",",
        "    \"x-agent-key\": process.env.AGENTGUARD_API_KEY ?? \"ag_live_REPLACE_ME\",",
        "    \"x-agent-timestamp\": String(Math.floor(Date.now() / 1000)),",
        "  },",
        `  body: JSON.stringify(${prettyBody.replace(/\n/g, "\n  ")}),`,
        "});",
        "const result = await res.json();",
        "console.log(result.decision, result.receipt_id ?? result.approval_id);",
      ].join("\n");
    }
    return [
      "import os, time, requests",
      "",
      `body = ${prettyBody.replace(/\n/g, "\n")}`,
      "",
      "res = requests.post(",
      '    "http://localhost:3000/api/v1/authorize",',
      "    json=body,",
      "    headers={",
      '        "x-agent-key": os.environ["AGENTGUARD_API_KEY"],',
      '        "x-agent-timestamp": str(int(time.time())),',
      "    },",
      "    timeout=10,",
      ")",
      "print(res.json())",
    ].join("\n");
  }, [snippetTab, snippetBody, prettyBody]);

  const sampleResponse = `{
  "ok": true,
  "decision": "PAUSE",
  "proceed": false,
  "reasons": [{ "code": "HUMAN_APPROVAL_REQUIRED", "message": "Human approval required" }],
  "authorization_id": "auth_...",
  "request_id": "${form.requestId || "req_ui_demo_0001"}",
  "receipt_id": null,
  "approval_id": "apr_..."
}`;

  return (
    <>
      <section className="page-head" aria-labelledby="playground-heading">
        <div className="page-head__text">
          <span className="eyebrow">Developer tools</span>
          <h2 className="page-head__title" id="playground-heading">
            API Playground
          </h2>
          <p className="page-head__desc">
            Compose an authorization request, run it through the live policy
            pipeline, and inspect the decision, approval, and signed receipt.
          </p>
        </div>
        <div className="page-head__actions">
          <span className="pill pill--indigo mono">POST /api/v1/authorize</span>
        </div>
      </section>

      <div className="playground-grid">
        <div className="playground-col">
          <section className="card" aria-labelledby="builder-heading">
            <div className="card__head">
              <div className="card__head-main">
                <h3 className="card__title" id="builder-heading">
                  Request builder
                </h3>
                <p className="card__desc">
                  Sent as the signed-in console operator using the same-origin
                  session cookie.
                </p>
              </div>
            </div>
            <div className="card__body">
              {activeAgents.length === 0 ? (
                <div className="notice notice--amber">
                  <Icon name="alert" size={14} />
                  <span>
                    No active agents are available. Register or activate an agent on
                    the Agents page before sending requests.
                  </span>
                </div>
              ) : null}

              {tenantKillActive ? (
                <div className="notice notice--red">
                  <Icon name="alert" size={14} />
                  <span>
                    <strong>Tenant kill switch is active.</strong> Requests will be
                    blocked with <code className="mono">KILL_SWITCH_ACTIVE</code>{" "}
                    until the switch is released.
                  </span>
                </div>
              ) : null}

              {selectedAgent && selectedAgent.status !== "active" ? (
                <div className="notice notice--amber">
                  <Icon name="alert" size={14} />
                  <span>
                    Selected agent is <strong>{selectedAgent.status}</strong> and
                    will be blocked with <code className="mono">AGENT_INACTIVE</code>.
                  </span>
                </div>
              ) : null}

              {agentKillActive ? (
                <div className="notice notice--red">
                  <Icon name="alert" size={14} />
                  <span>
                    A kill switch is active for <strong>{selectedAgent?.name}</strong>.
                    Requests for this agent will be blocked.
                  </span>
                </div>
              ) : null}

              <form className="form-stack" onSubmit={submit} noValidate>
                <div className="field">
                  <label htmlFor="pg-agent">Agent</label>
                  <select
                    id="pg-agent"
                    value={form.agentId}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, agentId: event.target.value }))
                    }
                    disabled={loading || activeAgents.length === 0}
                    aria-invalid={Boolean(formErrors.agent_id)}
                  >
                    <option value="">Select an active agent…</option>
                    {activeAgents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name} ({agent.kind})
                      </option>
                    ))}
                  </select>
                  {formErrors.agent_id ? (
                    <span className="field__error">{formErrors.agent_id}</span>
                  ) : null}
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="pg-action">Action</label>
                    <select
                      id="pg-action"
                      value={actionSelectValue}
                      onChange={(event) => {
                        const value = event.target.value;
                        setForm((prev) => ({
                          ...prev,
                          action: value === "__custom__" ? "" : value,
                        }));
                      }}
                      disabled={loading}
                      aria-invalid={Boolean(formErrors.action)}
                    >
                      {ACTION_OPTIONS.map((option) => (
                        <option key={option.action} value={option.action}>
                          {option.label} · {option.action}
                        </option>
                      ))}
                      <option value="__custom__">Custom action…</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="pg-amount">Amount (₹)</label>
                    <input
                      id="pg-amount"
                      inputMode="numeric"
                      value={form.amount}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, amount: event.target.value }))
                      }
                      disabled={loading}
                      aria-invalid={Boolean(formErrors.amount)}
                    />
                    {formErrors.amount ? (
                      <span className="field__error">{formErrors.amount}</span>
                    ) : null}
                  </div>
                </div>

                {!isCatalogAction ? (
                  <div className="field">
                    <label htmlFor="pg-custom-action">Custom action</label>
                    <input
                      id="pg-custom-action"
                      value={form.action}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, action: event.target.value }))
                      }
                      disabled={loading}
                      placeholder="e.g. custom_action"
                      aria-invalid={Boolean(formErrors.action)}
                    />
                    {formErrors.action ? (
                      <span className="field__error">{formErrors.action}</span>
                    ) : null}
                  </div>
                ) : formErrors.action ? (
                  <span className="field__error">{formErrors.action}</span>
                ) : null}

                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="pg-request-id">Request ID</label>
                    <input
                      id="pg-request-id"
                      className="mono"
                      value={form.requestId}
                      onChange={(event) =>
                        setForm((prev) => ({
                          ...prev,
                          requestId: event.target.value,
                        }))
                      }
                      disabled={loading}
                      aria-invalid={Boolean(formErrors.request_id)}
                    />
                    {formErrors.request_id ? (
                      <span className="field__error">{formErrors.request_id}</span>
                    ) : (
                      <span className="field__hint">
                        Unique per request. Regenerated after each send.
                      </span>
                    )}
                  </div>
                  <div className="field">
                    <label htmlFor="pg-rail">Rail (optional)</label>
                    <input
                      id="pg-rail"
                      value={form.rail}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, rail: event.target.value }))
                      }
                      disabled={loading}
                      placeholder="e.g. IMPS, NEFT, UPI"
                      aria-invalid={Boolean(formErrors.rail)}
                    />
                    {formErrors.rail ? (
                      <span className="field__error">{formErrors.rail}</span>
                    ) : null}
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="pg-counterparty">Counterparty (optional)</label>
                  <input
                    id="pg-counterparty"
                    value={form.counterparty}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        counterparty: event.target.value,
                      }))
                    }
                    disabled={loading}
                    placeholder="Beneficiary, customer, or merchant reference"
                    aria-invalid={Boolean(formErrors.counterparty)}
                  />
                  {formErrors.counterparty ? (
                    <span className="field__error">{formErrors.counterparty}</span>
                  ) : null}
                </div>

                <div className="field">
                  <label htmlFor="pg-description">Description (optional)</label>
                  <textarea
                    id="pg-description"
                    rows={2}
                    value={form.description}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        description: event.target.value,
                      }))
                    }
                    disabled={loading}
                    maxLength={500}
                    placeholder="Context for the audit trail and approver"
                    aria-invalid={Boolean(formErrors.description)}
                  />
                  {formErrors.description ? (
                    <span className="field__error">{formErrors.description}</span>
                  ) : null}
                </div>

                {submitError ? (
                  <div className="form-alert form-alert--error" role="alert">
                    {submitError}
                  </div>
                ) : null}

                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn btn--primary"
                    disabled={loading || activeAgents.length === 0}
                  >
                    {loading ? <Spinner size={14} /> : <Icon name="send" size={14} />}
                    {loading ? "Sending…" : "Send authorization request"}
                  </button>
                  <span className="muted form-actions__note">
                    Policy decision, approval routing, and receipts are persisted.
                  </span>
                </div>
              </form>
            </div>
          </section>

          {result ? (
            <ResultPanel
              result={result}
              onGoApprovals={() => onNavigate("approvals")}
              onOpenPlayground={() => onNavigate("playground")}
            />
          ) : (
            <section className="card result-placeholder">
              <EmptyState
                icon="playground"
                title="No result yet"
                text="Send a request or pick a preset to see the decision, policy reasons, and receipt details."
              />
            </section>
          )}
        </div>

        <div className="playground-col">
          <section className="card" aria-labelledby="presets-heading">
            <div className="card__head">
              <div className="card__head-main">
                <h3 className="card__title" id="presets-heading">
                  Quick presets
                </h3>
                <p className="card__desc">
                  One click fills the builder and runs the request through the live
                  gateway.
                </p>
              </div>
            </div>
            <div className="card__body card__body--flush">
              {overview.demoActions.length === 0 ? (
                <EmptyState
                  icon="playground"
                  title="No demo presets"
                  text="Compose a request manually using the builder."
                />
              ) : (
                <div className="preset-list">
                  {overview.demoActions.map((preset) => {
                    const expected =
                      EXPECTED_BY_FLOW[`${preset.action}:${preset.amount}`];
                    return (
                      <button
                        type="button"
                        className="preset-card"
                        key={`${preset.agentName}-${preset.action}-${preset.amount}`}
                        onClick={() => void runPreset(preset)}
                        disabled={loading}
                      >
                        <span className="preset-card__body">
                          <span className="preset-card__title">{preset.label}</span>
                          <span className="preset-card__desc">{preset.description}</span>
                          <span className="preset-card__meta">
                            <span className="mono">{preset.action}</span>
                            <span>{preset.agentName}</span>
                          </span>
                        </span>
                        <span className="preset-card__side">
                          {expected ? (
                            <span
                              className={`pill ${
                                expected.includes("ALLOW")
                                  ? "pill--emerald"
                                  : expected.includes("BLOCK")
                                    ? "pill--red"
                                    : "pill--amber"
                              }`}
                            >
                              {expected}
                            </span>
                          ) : null}
                          <span className="preset-card__amount">
                            {formatINR(preset.amount)}
                          </span>
                          <Icon name="play" size={15} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <section className="card" aria-labelledby="snippet-heading">
            <div className="card__head">
              <div className="card__head-main">
                <h3 className="card__title" id="snippet-heading">
                  Integration snippet
                </h3>
                <p className="card__desc">
                  Call the same endpoint from an agent integration.
                </p>
              </div>
              <div className="card__head-side">
                <div className="tabs tabs--sm" role="tablist" aria-label="Code snippet language">
                  {(["curl", "node", "python"] as SnippetTab[]).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={snippetTab === tab}
                      className={`tab${snippetTab === tab ? " tab--active" : ""}`}
                      onClick={() => setSnippetTab(tab)}
                    >
                      {tab === "curl" ? "cURL" : tab === "node" ? "Node" : "Python"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="card__body">
              <div className="snippet-block">
                <div className="snippet-block__bar">
                  <span className="code-block__label">
                    {snippetTab === "curl"
                      ? "authorize.sh"
                      : snippetTab === "node"
                        ? "authorize.mjs"
                        : "authorize.py"}
                  </span>
                  <span className="snippet-block__actions">
                    <span className="code-block__tag">{snippetTab}</span>
                    <CopyButton text={snippet} label="Copy snippet" />
                  </span>
                </div>
                <pre>
                  <code>{snippet}</code>
                </pre>
              </div>
              <p className="snippet-note">
                <Icon name="info" size={13} />
                <span>
                  In this console, requests are sent as the signed-in operator using
                  the same-origin session cookie. For agent integrations send{" "}
                  <code className="mono">x-agent-key</code> and{" "}
                  <code className="mono">x-agent-timestamp</code> (plus{" "}
                  <code className="mono">x-agent-signature</code> when required).
                </span>
              </p>
              <div className="snippet-sample">
                <span className="meta-label">Sample response</span>
                <pre>
                  <code>{sampleResponse}</code>
                </pre>
              </div>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="copy-btn copy-btn--compact"
      onClick={() => {
        void (async () => {
          try {
            if (navigator.clipboard) {
              await navigator.clipboard.writeText(text);
            }
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          } catch {
            setCopied(false);
          }
        })();
      }}
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
    >
      <Icon name={copied ? "check" : "copy"} size={13} />
    </button>
  );
}
