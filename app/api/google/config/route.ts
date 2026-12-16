import { NextResponse } from "next/server";
import { getEnvVar } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * GET /api/google/config — the public OAuth client id for "Open in Google Sheets".
 * Read at runtime so it can be set on Cloud Run without rebuilding. The id is not a secret.
 */
export function GET() {
  return NextResponse.json(
    { clientId: getEnvVar("GOOGLE_CLIENT_ID") || null },
    { headers: { "Cache-Control": "private, max-age=300" } }
  );
}
