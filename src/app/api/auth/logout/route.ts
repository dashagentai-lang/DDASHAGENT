import { clearOwnerCookie, isSecureRequest } from "@/lib/access";
import {
  guardSameOrigin,
  handleRouteError,
  jsonResponse,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const originError = guardSameOrigin(request);
    if (originError) return originError;
    const response = jsonResponse({ ok: true, owner: false });
    return clearOwnerCookie(response, isSecureRequest(request));
  } catch (error) {
    return handleRouteError(error);
  }
}
