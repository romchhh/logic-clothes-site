import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
import {
  getAnalyticsSummary,
  type AnalyticsRange,
} from "@/lib/siteAnalytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseRange(raw: string | null): AnalyticsRange {
  if (raw === "7d" || raw === "90d" || raw === "30d") return raw;
  return "30d";
}

export async function GET(request: NextRequest) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const range = parseRange(request.nextUrl.searchParams.get("range"));
    const summary = await getAnalyticsSummary(range);
    return NextResponse.json(summary);
  } catch (error) {
    console.error("[GET /api/admin/analytics]", error);
    const message =
      error instanceof Error ? error.message : "Failed to load analytics";
    return NextResponse.json(
      { error: "analytics_failed", message },
      { status: 500 }
    );
  }
}
