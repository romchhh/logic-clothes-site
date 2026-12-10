import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
import { patchProductColumns } from "@/lib/adminStore";
import { bustProductCache } from "@/lib/productCache";

export const runtime = "nodejs";

type UpdateRow = {
  id: string;
  inStock?: boolean;
  madeToOrder?: boolean;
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

    const touched: string[] = [];
    for (const row of updates) {
      const id = String(row.id || "").trim();
      if (!id) continue;

      const patch: {
        inStock?: boolean;
        madeToOrder?: boolean;
      } = {};
      if (typeof row.inStock === "boolean") patch.inStock = row.inStock;
      if (typeof row.madeToOrder === "boolean") {
        patch.madeToOrder = row.madeToOrder;
      }
      if (!Object.keys(patch).length) continue;

      const ok = await patchProductColumns(id, patch, { bustCache: false });
      if (ok) touched.push(id);
    }

    if (touched.length) {
      bustProductCache({ productIds: touched });
    }

    return NextResponse.json({ ok: true, updated: touched.length });
  } catch (error) {
    console.error("[PUT /api/admin/products/stock]", error);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
