import { appendAuditEvent } from "@/lib/audit";
import { checkConsoleRateLimit, consoleActor } from "@/lib/console";
import { randomId } from "@/lib/crypto";
import { getDb, tx } from "@/lib/db";
import {
  applyViewerCookies,
  errorResponse,
  guardSameOrigin,
  handleRouteError,
  jsonResponse,
  readJson,
  requireViewer,
} from "@/lib/http";
import { getAgentById } from "@/lib/registry";
import {
  KillSwitchInputSchema,
  formatZodError,
} from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

type KillSwitchRow = {
  id: string;
  tenant_id: string;
  scope: string;
  agent_id: string | null;
  active: boolean;
  reason: string | null;
  updated_by: string | null;
  updated_at: Date | string;
};

type AgentSwitchRow = KillSwitchRow & {
  agent_name: string | null;
  agent_kind: string | null;
};

async function loadKillSwitchState(tenantId: string) {
  const db = await getDb();
  const tenantRow = await db.one<KillSwitchRow>(
    `SELECT * FROM kill_switches
     WHERE tenant_id = $1 AND scope = 'tenant' AND active = TRUE
     ORDER BY updated_at DESC LIMIT 1`,
    [tenantId],
  );
  const agentRows = await db.query<AgentSwitchRow>(
    `SELECT k.*, a.name AS agent_name, a.kind AS agent_kind
     FROM kill_switches k
     JOIN agents a ON a.id = k.agent_id AND a.tenant_id = k.tenant_id
     WHERE k.tenant_id = $1 AND k.scope = 'agent' AND k.active = TRUE
     ORDER BY k.updated_at DESC`,
    [tenantId],
  );

  return {
    tenant: {
      active: Boolean(tenantRow?.active),
      reason: tenantRow?.reason ?? null,
      updatedAt: iso(tenantRow?.updated_at),
      updatedBy: tenantRow?.updated_by ?? null,
    },
    tenantActive: Boolean(tenantRow?.active),
    reason: tenantRow?.reason ?? null,
    agents: agentRows.rows.map((row) => ({
      id: row.agent_id,
      agentId: row.agent_id,
      agentName: row.agent_name ?? "Unknown agent",
      name: row.agent_name ?? "Unknown agent",
      kind: row.agent_kind ?? null,
      active: Boolean(row.active),
      reason: row.reason,
      updatedAt: iso(row.updated_at),
      updatedBy: row.updated_by,
    })),
  };
}

export async function GET(request: Request) {
  try {
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "kill-switch:get", "read");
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
    const state = await loadKillSwitchState(viewer.tenant.id);
    return applyViewerCookies(jsonResponse({ ok: true, ...state }), viewer);
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const originError = guardSameOrigin(request);
    if (originError) return originError;
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "kill-switch:update", "write");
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

    const parsed = await readJson(request);
    if (!parsed.ok) {
      return applyViewerCookies(
        errorResponse(parsed.status, parsed.code, parsed.message),
        viewer,
      );
    }
    const validated = KillSwitchInputSchema.safeParse(parsed.value);
    if (!validated.success) {
      return applyViewerCookies(
        errorResponse(400, "VALIDATION_ERROR", formatZodError(validated.error), {
          issues: validated.error.issues.map((issue) => ({
            path: issue.path.map((part) => String(part)).join("."),
            message: issue.message,
          })),
        }),
        viewer,
      );
    }

    const body = validated.data;
    const tenantId = viewer.tenant.id;
    if (body.scope === "agent" && body.agent_id) {
      const agent = await getAgentById(tenantId, body.agent_id);
      if (!agent) {
        return applyViewerCookies(
          errorResponse(404, "AGENT_NOT_FOUND", "Agent not found in this workspace"),
          viewer,
        );
      }
    }

    const actor = consoleActor(viewer);
    const reason = body.reason ?? null;
    const nowIso = new Date().toISOString();
    const scope = body.scope;
    const agentId = scope === "agent" ? body.agent_id ?? null : null;

    await tx(async (t) => {
      if (scope === "tenant") {
        if (body.active) {
          const existing = await t.one<{ id: string }>(
            `SELECT id FROM kill_switches
             WHERE tenant_id = $1 AND scope = 'tenant' AND active = TRUE
             LIMIT 1`,
            [tenantId],
          );
          if (existing) {
            await t.query(
              `UPDATE kill_switches
               SET reason = $2, updated_by = $3, updated_at = $4::timestamptz
               WHERE tenant_id = $1 AND id = $5`,
              [tenantId, reason, actor.actorId, nowIso, existing.id],
            );
          } else {
            await t.query(
              `INSERT INTO kill_switches (
                 id, tenant_id, scope, agent_id, active, reason, updated_by, updated_at
               ) VALUES ($1, $2, 'tenant', NULL, TRUE, $3, $4, $5::timestamptz)`,
              [randomId("ksw"), tenantId, reason, actor.actorId, nowIso],
            );
          }
        } else {
          await t.query(
            `UPDATE kill_switches
             SET active = FALSE,
                 reason = COALESCE($2, reason),
                 updated_by = $3,
                 updated_at = $4::timestamptz
             WHERE tenant_id = $1 AND scope = 'tenant' AND active = TRUE`,
            [tenantId, reason, actor.actorId, nowIso],
          );
        }
      } else if (agentId) {
        if (body.active) {
          const existing = await t.one<{ id: string }>(
            `SELECT id FROM kill_switches
             WHERE tenant_id = $1 AND scope = 'agent' AND agent_id = $2 AND active = TRUE
             LIMIT 1`,
            [tenantId, agentId],
          );
          if (existing) {
            await t.query(
              `UPDATE kill_switches
               SET reason = $2, updated_by = $3, updated_at = $4::timestamptz
               WHERE tenant_id = $1 AND id = $5`,
              [tenantId, reason, actor.actorId, nowIso, existing.id],
            );
          } else {
            await t.query(
              `INSERT INTO kill_switches (
                 id, tenant_id, scope, agent_id, active, reason, updated_by, updated_at
               ) VALUES ($1, $2, 'agent', $3, TRUE, $4, $5, $6::timestamptz)`,
              [
                randomId("ksw"),
                tenantId,
                agentId,
                reason,
                actor.actorId,
                nowIso,
              ],
            );
          }
        } else {
          await t.query(
            `UPDATE kill_switches
             SET active = FALSE,
                 reason = COALESCE($2, reason),
                 updated_by = $3,
                 updated_at = $4::timestamptz
             WHERE tenant_id = $1 AND scope = 'agent' AND agent_id = $5 AND active = TRUE`,
            [tenantId, reason, actor.actorId, nowIso, agentId],
          );
        }
      }

      const label =
        scope === "tenant"
          ? "Tenant"
          : `Agent ${agentId} `;
      const reasonText = reason ? `: ${reason}` : "";
      await appendAuditEvent(t, tenantId, {
        actorType: actor.actorType,
        actorId: actor.actorId,
        eventType: "kill_switch.updated",
        agentId: agentId,
        summary: `${label} kill switch ${body.active ? "activated" : "deactivated"}${reasonText}`,
        data: {
          scope,
          agentId,
          active: body.active,
          reason,
        },
      });
    });

    const state = await loadKillSwitchState(tenantId);
    return applyViewerCookies(jsonResponse({ ok: true, ...state }), viewer);
  } catch (error) {
    return handleRouteError(error);
  }
}

