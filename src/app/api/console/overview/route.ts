import type { NextResponse } from "next/server";
import { listAuditEvents } from "@/lib/audit";
import { checkConsoleRateLimit } from "@/lib/console";
import { getDb } from "@/lib/db";
import { getDemoPresets } from "@/lib/demo";
import {
  applyViewerCookies,
  errorResponse,
  handleRouteError,
  jsonResponse,
  requireViewer,
} from "@/lib/http";
import { listAgents, listMandates } from "@/lib/registry";
import {
  expireStaleApprovals,
  listApprovals,
  listAuthorizations,
} from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export async function GET(request: Request) {
  try {
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "overview", "read");
    if (!limit.ok) {
      return applyViewerCookies(
        errorResponse(
          429,
          "RATE_LIMITED",
          "Too many requests; retry later",
          undefined,
          { "Retry-After": String(limit.retryAfterSec) },
        ),
        viewer,
      );
    }

    const tenantId = viewer.tenant.id;
    await expireStaleApprovals(tenantId);

    const db = await getDb();
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);

    const stats = await db.one<{
      active_agents: number;
      total_agents: number;
      decisions_today: number;
      allowed_today: number;
      blocked_paused: number;
      pending_approvals: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM agents WHERE tenant_id = $1 AND status = 'active') AS active_agents,
         (SELECT COUNT(*)::int FROM agents WHERE tenant_id = $1) AS total_agents,
         (SELECT COUNT(*)::int FROM authorizations WHERE tenant_id = $1 AND created_at >= $2::timestamptz) AS decisions_today,
         (SELECT COUNT(*)::int FROM authorizations WHERE tenant_id = $1 AND created_at >= $2::timestamptz AND decision = 'ALLOW') AS allowed_today,
         (SELECT COUNT(*)::int FROM authorizations WHERE tenant_id = $1 AND created_at >= $2::timestamptz AND decision IN ('BLOCK', 'PAUSE')) AS blocked_paused,
         (SELECT COUNT(*)::int FROM approvals WHERE tenant_id = $1 AND status = 'pending') AS pending_approvals`,
      [tenantId, dayStart.toISOString()],
    );

    const killerRow = await db.one<{
      active: boolean;
      reason: string | null;
      updated_at: Date | string | null;
      updated_by: string | null;
    }>(
      `SELECT active, reason, updated_at, updated_by
       FROM kill_switches
       WHERE tenant_id = $1 AND scope = 'tenant' AND active = TRUE
       ORDER BY updated_at DESC
       LIMIT 1`,
      [tenantId],
    );

    const agents = await listAgents(tenantId);
    const mandates = await listMandates(tenantId);
    const mandateByAgent = new Map(mandates.map((mandate) => [mandate.agent_id, mandate]));
    const agentNameById = new Map(agents.map((agent) => [agent.id, agent.name]));

    const recentAuthorizations = await listAuthorizations(tenantId, { limit: 10 });
    const recentDecisions = recentAuthorizations.map((authorization) => ({
      id: authorization.id,
      agentName:
        agentNameById.get(authorization.agent_id) ?? "Unknown agent",
      action: authorization.action,
      amount: authorization.amount,
      decision: authorization.decision,
      reasons: authorization.reasons,
      requestId: authorization.request_id,
      at: authorization.created_at,
      receiptId: authorization.receipt_id,
    }));

    const auditResult = await listAuditEvents(tenantId, { limit: 10 });
    const recentAudit = auditResult.events.map((event) => ({
      seq: event.seq,
      ts: event.ts,
      eventType: event.event_type,
      summary: event.summary,
      decision: event.decision,
      action: event.action,
      amount: event.amount,
      entryHash: event.entry_hash,
      actorType: event.actor_type,
    }));

    const approvals = await listApprovals(tenantId, {
      status: "pending",
      limit: 50,
    });
    const pendingApprovals = approvals.map((approval) => {
      const description =
        typeof approval.payload.description === "string"
          ? approval.payload.description
          : null;
      const rawReasons = approval.payload.reasons;
      const reasons = Array.isArray(rawReasons) ? rawReasons : [];
      return {
        id: approval.id,
        agentName: agentNameById.get(approval.agent_id) ?? "Unknown agent",
        action: approval.action,
        amount: approval.amount,
        status: approval.status,
        requestId: approval.request_id,
        requestedAt: approval.requested_at,
        expiresAt: approval.expires_at,
        summary:
          description ??
          `${approval.action} for INR ${approval.amount} awaiting review`,
        reasons,
      };
    });

    const agentPayload = agents.map((agent) => {
      const mandate = mandateByAgent.get(agent.id);
      return {
        id: agent.id,
        name: agent.name,
        kind: agent.kind,
        status: agent.status,
        description: agent.description,
        apiKeyPrefix: agent.api_key_prefix,
        apiKeyLast4: agent.api_key_last4,
        apiKeyExpiresAt: agent.api_key_expires_at,
        requestSignatureRequired: agent.request_signature_required,
        mandate: mandate
          ? {
              id: mandate.id,
              name: mandate.name,
              status: mandate.status,
              allowed_actions: mandate.allowed_actions,
              per_txn_cap: mandate.per_txn_cap,
              daily_cap: mandate.daily_cap,
              monthly_cap: mandate.monthly_cap,
              approval_threshold: mandate.approval_threshold,
              require_human_actions: mandate.require_human_actions,
              risk_tier: mandate.risk_tier,
              version: mandate.version,
              valid_until: mandate.valid_until,
            }
          : null,
      };
    });

    const response = jsonResponse({
      ok: true,
      viewer: {
        isOwner: viewer.isOwner,
        tenantId: tenantId,
        tenantName: viewer.tenant.name,
        kind: viewer.tenant.kind,
        sandbox: viewer.isOwner ? null : viewer.sandboxId ?? true,
      },
      killSwitch: {
        tenantActive: Boolean(killerRow?.active),
        reason: killerRow?.reason ?? null,
        updatedAt: iso(killerRow?.updated_at),
        updatedBy: killerRow?.updated_by ?? null,
      },
      kpis: {
        activeAgents: Number(stats?.active_agents ?? 0),
        decisionsToday: Number(stats?.decisions_today ?? 0),
        blockedPaused: Number(stats?.blocked_paused ?? 0),
        pendingApprovals: Number(stats?.pending_approvals ?? 0),
        allowedToday: Number(stats?.allowed_today ?? 0),
        totalAgents: Number(stats?.total_agents ?? 0),
      },
      agents: agentPayload,
      recentDecisions,
      recentAudit,
      pendingApprovals,
      demoActions: getDemoPresets(),
    });
    return applyViewerCookies(response, viewer);
  } catch (error) {
    return handleRouteError(error);
  }
}
