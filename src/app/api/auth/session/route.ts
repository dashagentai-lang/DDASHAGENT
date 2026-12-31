import {
  SANDBOX_COOKIE,
  getTenantById,
  getTenantBySlug,
  verifyOwnerSession,
} from "@/lib/tenant";
import { getOrCreateOwnerTenant, readRequestCookie } from "@/lib/access";
import {
  handleRouteError,
  jsonResponse,
} from "@/lib/http";
import { isPublicSandboxMode } from "@/lib/access";
import { isStrictProduction } from "@/lib/config";
import { migrate } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  try {
    await migrate();
    const cookie = readRequestCookie(request, "ag_owner");
    const session = await verifyOwnerSession(cookie);
    if (session) {
      const tenant = await getTenantById(session.tenantId);
      if (tenant && tenant.kind === "owner") {
        return jsonResponse({
          ok: true,
          owner: true,
          tenantName: tenant.name,
          publicSandbox: isPublicSandboxMode(),
        });
      }
    }

    const sandboxCookie = readRequestCookie(request, SANDBOX_COOKIE);
    if (sandboxCookie && UUID_PATTERN.test(sandboxCookie)) {
      const tenant = await getTenantBySlug(`sandbox-${sandboxCookie}`);
      if (tenant) {
        return jsonResponse({
          ok: true,
          owner: false,
          tenantName: tenant.name,
          sandbox: sandboxCookie,
          publicSandbox: isPublicSandboxMode(),
        });
      }
    }

    if (
      !isPublicSandboxMode() &&
      process.env.NODE_ENV !== "production" &&
      !isStrictProduction()
    ) {
      const tenant = await getOrCreateOwnerTenant();
      return jsonResponse({
        ok: true,
        owner: false,
        tenantName: tenant.name,
        localOwnerConvenience: true,
        publicSandbox: false,
      });
    }

    return jsonResponse({
      ok: true,
      owner: false,
      tenantName: null,
      publicSandbox: isPublicSandboxMode(),
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
