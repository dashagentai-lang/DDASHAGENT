import { recordAuditEvent } from "@/lib/audit";
import { checkConsoleRateLimit, consoleActor } from "@/lib/console";
import {
  applyViewerCookies,
  errorResponse,
  guardSameOrigin,
  handleRouteError,
  jsonResponse,
  readJson,
  requireViewer,
} from "@/lib/http";
import {
  createMandate,
  getAgentById,
  listAgents,
  listMandates,
  verifyMandateSignature,
} from "@/lib/registry";
import {
  MandateInputSchema,
  MandateStatusSchema,
  formatZodError,
} from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "mandates:list", "read");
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

    const url = new URL(request.url);
    const agentId = url.searchParams.get("agent_id")?.trim() || undefined;
    const statusParam = url.searchParams.get("status")?.trim() || undefined;
    let status: ReturnType<typeof MandateStatusSchema.parse> | undefined;
    if (statusParam) {
      const parsedStatus = MandateStatusSchema.safeParse(statusParam);
      if (!parsedStatus.success) {
        return applyViewerCookies(
          errorResponse(
            400,
            "VALIDATION_ERROR",
            "status must be active, revoked, or expired",
          ),
          viewer,
        );
      }
      status = parsedStatus.data;
    }

    const mandates = await listMandates(viewer.tenant.id, { agentId, status });
    const agents = await listAgents(viewer.tenant.id);
    const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));
    const withVerification = await Promise.all(
      mandates.map(async (mandate) => ({
        ...mandate,
        agentName: agentNames.get(mandate.agent_id) ?? "Unknown agent",
        signatureValid: await verifyMandateSignature(mandate, viewer.tenant.id),
      })),
    );

    return applyViewerCookies(
      jsonResponse({ ok: true, mandates: withVerification }),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const originError = guardSameOrigin(request);
    if (originError) return originError;
    const viewer = await requireViewer(request);
    const limit = checkConsoleRateLimit(viewer, "mandates:create", "write");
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
    const validated = MandateInputSchema.safeParse(parsed.value);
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

    const agent = await getAgentById(
      viewer.tenant.id,
      validated.data.agent_id,
    );
    if (!agent) {
      return applyViewerCookies(
        errorResponse(404, "AGENT_NOT_FOUND", "Agent not found in this workspace"),
        viewer,
      );
    }

    let mandate;
    try {
      mandate = await createMandate(viewer.tenant.id, validated.data);
    } catch (error) {
      return applyViewerCookies(
        errorResponse(
          400,
          "REGISTRY_ERROR",
          error instanceof Error ? error.message : "Failed to create mandate",
        ),
        viewer,
      );
    }

    const actor = consoleActor(viewer);
    await recordAuditEvent(viewer.tenant.id, {
      actorType: actor.actorType,
      actorId: actor.actorId,
      eventType: "mandate.created",
      agentId: mandate.agent_id,
      mandateId: mandate.id,
      summary: `Mandate ${mandate.name} v${mandate.version} created for ${agent.name}`,
      data: {
        mandateId: mandate.id,
        agentId: mandate.agent_id,
        version: mandate.version,
        riskTier: mandate.risk_tier,
        perTxnCap: mandate.per_txn_cap,
        dailyCap: mandate.daily_cap,
        approvalThreshold: mandate.approval_threshold,
      },
    });

    const signatureValid = await verifyMandateSignature(
      mandate,
      viewer.tenant.id,
    );
    return applyViewerCookies(
      jsonResponse(
        { ok: true, mandate: { ...mandate, signatureValid } },
        { status: 201 },
      ),
      viewer,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}

