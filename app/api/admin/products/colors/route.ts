import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
import { getProductById, upsertProduct } from "@/lib/adminStore";
import {
  getPaletteColor,
  swatchesFromPaletteIds,
} from "@/lib/colorPalette";

export const runtime = "nodejs";

type UpdateRow = {
  id: string;
  paletteId?: string | null;
  colorLabel?: string | null;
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

    let updated = 0;
    for (const row of updates) {
      const id = String(row.id || "").trim();
      if (!id) continue;
      const current = await getProductById(id);
      if (!current) continue;

      const paletteId = String(row.paletteId || "").trim();
      const shade = paletteId ? getPaletteColor(paletteId) : null;
      if (!shade) continue;

      const customLabel = String(row.colorLabel ?? "").trim();
      const label = customLabel || shade.label;
      const img = current.images?.[0] || "";
      const labels = { [shade.id]: label };

      const next = {
        ...current,
        color: label,
        colorHex: shade.hex,
        swatches: swatchesFromPaletteIds([shade.id], img, labels),
      };
      await upsertProduct(next);
      updated += 1;
    }

    return NextResponse.json({ ok: true, updated });
  } catch (error) {
    console.error("[PUT /api/admin/products/colors]", error);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
