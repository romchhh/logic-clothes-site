import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
import { getProductById, upsertProduct } from "@/lib/adminStore";
import {
  getPaletteColor,
  getPaletteGroups,
  paintGroupPreviewHex,
  resolvePaletteId,
  swatchesFromPaletteIds,
} from "@/lib/colorPalette";

export const runtime = "nodejs";

type UpdateRow = {
  id: string;
  groupId?: string | null;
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

    const groups = getPaletteGroups();
    let updated = 0;

    for (const row of updates) {
      const id = String(row.id || "").trim();
      if (!id) continue;
      const current = await getProductById(id);
      if (!current) continue;

      const groupId = String(row.groupId || "").trim();
      const group = groups.find((g) => g.id === groupId) ?? null;
      const typed = String(row.colorLabel ?? "").trim();
      const label = typed || group?.label || current.color || "";
      if (!label) continue;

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
        shade?.hex ||
        (group ? paintGroupPreviewHex(group) : "") ||
        current.colorHex ||
        "";
      const img = current.images?.[0] || "";

      const next = {
        ...current,
        color: label,
        colorHex: hex,
        swatches: shade
          ? swatchesFromPaletteIds([shade.id], img, { [shade.id]: label })
          : [{ img, label, ...(hex ? { hex } : {}) }],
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
