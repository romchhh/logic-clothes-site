import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
import { patchProductColor } from "@/lib/adminStore";
import {
  getPaletteColor,
  getPaletteGroups,
  paintGroupPreviewHex,
  resolvePaletteId,
  swatchesFromPaletteIds,
} from "@/lib/colorPalette";
import { query } from "@/lib/db";
import { bustProductCache } from "@/lib/productCache";

export const runtime = "nodejs";

type UpdateRow = {
  id: string;
  groupId?: string | null;
  colorLabel?: string | null;
};

async function firstImageUrl(slug: string): Promise<string> {
  const [row] = await query<{ url: string }>(
    `SELECT url FROM product_images
     WHERE product_slug = $1
     ORDER BY sort_order ASC, url ASC
     LIMIT 1`,
    [slug]
  );
  return row?.url || "";
}

export async function PUT(request: NextRequest) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = (await request.json()) as { updates?: UpdateRow[] };
    const updates = Array.isArray(body.updates) ? body.updates : [];
    if (!updates.length) {
      return NextResponse.json({ error: "updates_required" }, { status: 400 });
    }

    const groups = getPaletteGroups();
    const touched: string[] = [];
    const results: { id: string; ok: boolean; error?: string }[] = [];

    for (const row of updates) {
      const id = String(row.id || "").trim();
      if (!id) {
        results.push({ id: "", ok: false, error: "missing_id" });
        continue;
      }

      const groupId = String(row.groupId || "").trim();
      const group = groups.find((g) => g.id === groupId) ?? null;
      const typed = String(row.colorLabel ?? "").trim();
      const label = typed || group?.label || "";
      if (!label) {
        results.push({ id, ok: false, error: "color_required" });
        continue;
      }

      const resolvedId = resolvePaletteId({ color: typed || label });
      const resolvedInGroup =
        resolvedId && group
          ? group.shades.find((s) => s.id === resolvedId) ?? null
          : resolvedId
            ? getPaletteColor(resolvedId)
            : null;

      const midShade = group
        ? group.shades[Math.floor(group.shades.length / 2)]
        : null;
      const shade = resolvedInGroup || midShade || null;
      const hex =
        shade?.hex || (group ? paintGroupPreviewHex(group) : "") || "";
      const img = await firstImageUrl(id);

      const swatches = shade
        ? swatchesFromPaletteIds([shade.id], img, { [shade.id]: label })
        : [{ img, label, ...(hex ? { hex } : {}) }];

      try {
        const ok = await patchProductColor(
          id,
          { color: label, colorHex: hex, swatches },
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
    console.error("[PUT /api/admin/products/colors]", error);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
