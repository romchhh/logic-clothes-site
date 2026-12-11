import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
import { patchProductColumns } from "@/lib/adminStore";
import { bustProductCache } from "@/lib/productCache";
import { normalizeProductSeason } from "@/lib/productSeason";

export const runtime = "nodejs";

type UpdateRow = {
  id: string;
  season?: "summer" | "winter" | null;
};

export async function PUT(request: NextRequest) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = (await request.json()) as { updates?: UpdateRow[] };
    const updates = Array.isArray(body.updates) ? body.updates : [];
    if (!updates.length) {
      return NextResponse.json({ error: "updates_required" }, { status: 400 });
    }

    const results: { id: string; ok: boolean; error?: string }[] = [];
    const touched: string[] = [];

    for (const row of updates) {
      const id = String(row.id || "").trim();
      if (!id) {
        results.push({ id: "", ok: false, error: "missing_id" });
        continue;
      }
      if (row.season === undefined) {
        results.push({ id, ok: false, error: "season_required" });
        continue;
      }

      try {
        const ok = await patchProductColumns(
          id,
          { season: normalizeProductSeason(row.season) },
          { bustCache: false }
        );
        if (!ok) {
          results.push({ id, ok: false, error: "not_found" });
          continue;
        }
        touched.push(id);
        results.push({ id, ok: true });
      } catch (err) {
        results.push({
          id,
          ok: false,
          error: err instanceof Error ? err.message : "server_error",
        });
      }
    }

    if (touched.length) {
      bustProductCache({ productIds: touched });
    }

    const failed = results.filter((r) => !r.ok);
    return NextResponse.json({
      ok: failed.length === 0,
      updated: touched.length,
      results,
    });
  } catch (error) {
    console.error("[PUT /api/admin/products/season]", error);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
