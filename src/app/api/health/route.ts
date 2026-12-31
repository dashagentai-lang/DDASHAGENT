import { getRuntimeMode } from "@/lib/config";
import { getDb } from "@/lib/db";
import { errorResponse, jsonResponse } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    await db.query("SELECT 1");
    return jsonResponse({
      ok: true,
      service: "agentguard",
      version: "0.1.0",
      db: db.kind,
      mode: getRuntimeMode(),
      time: new Date().toISOString(),
    });
  } catch (error) {
    console.error(
      "[agentguard] health check failed:",
      error instanceof Error ? error.message : String(error),
    );
    return errorResponse(503, "DB_UNAVAILABLE", "Database unavailable");
  }
}
