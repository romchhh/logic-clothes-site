import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
import {
  deleteProduct,
  getProductById,
  patchProductColumns,
  patchProductMedia,
  syncColorVariants,
  upsertProduct,
} from "@/lib/adminStore";
import { normalizeMediaAdjust } from "@/lib/mediaAdjust";
import { productFromBody } from "@/lib/productPayload";
import { bustProductCache } from "@/lib/productCache";
import type { ProductMedia } from "@/lib/types";

function parseMediaPatch(body: Record<string, unknown>): ProductMedia[] | null {
  if (!Array.isArray(body.media) && !Array.isArray(body.images)) return null;

  if (Array.isArray(body.media)) {
    return body.media
      .map((m) => {
        if (!m || typeof m !== "object") return null;
        const row = m as Record<string, unknown>;
        const url = String(row.url || "").trim();
        if (!url) return null;
        const posterRaw =
          typeof row.poster === "string" ? row.poster.trim() : "";
        return {
          url,
          type: row.type === "video" ? ("video" as const) : ("image" as const),
          ...(typeof row.width === "number" ? { width: row.width } : {}),
          ...(typeof row.height === "number" ? { height: row.height } : {}),
          ...(normalizeMediaAdjust(row.adjust)
            ? { adjust: normalizeMediaAdjust(row.adjust) }
            : {}),
          ...(posterRaw ? { poster: posterRaw } : {}),
        };
      })
      .filter((m): m is ProductMedia => Boolean(m));
  }

  return (body.images as unknown[])
    .map((u) => String(u || "").trim())
    .filter(Boolean)
    .map((url) => ({ url, type: "image" as const }));
}

export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const product = await getProductById(id);
  if (!product) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json(product);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const current = await getProductById(id);
  if (!current) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    // Media-only PUT (legacy crop tools) → light patch, no full child rewrite.
    const bodyKeys = Object.keys(body).filter(
      (k) => body[k] !== undefined
    );
    const mediaOnly =
      bodyKeys.length > 0 &&
      bodyKeys.every((k) => k === "media" || k === "images");
    if (mediaOnly) {
      const mediaPatch = parseMediaPatch(body);
      if (!mediaPatch?.length) {
        return NextResponse.json({ error: "media_required" }, { status: 400 });
      }
      const ok = await patchProductMedia(id, mediaPatch);
      if (!ok) {
        return NextResponse.json({ error: "media_update_failed" }, { status: 400 });
      }
      const fresh = await getProductById(id);
      return NextResponse.json(fresh ?? current);
    }

    const product = productFromBody(body, {
      ...current,
      id,
      colorVariants: undefined,
    });
    await upsertProduct(product);

    if (Array.isArray(body.colorVariantIds)) {
      await syncColorVariants(
        id,
        (body.colorVariantIds as unknown[]).map(String)
      );
    }

    const fresh = await getProductById(id);
    return NextResponse.json(fresh ?? product);
  } catch (error) {
    console.error("[PUT /api/admin/products/:id]", error);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}

/** Partial update for list quick-toggles (stock / visibility). */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const current = await getProductById(id);
  if (!current) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const columnPatch: Parameters<typeof patchProductColumns>[1] = {};

    if (typeof body.inStock === "boolean") columnPatch.inStock = body.inStock;
    if (typeof body.madeToOrder === "boolean") {
      columnPatch.madeToOrder = body.madeToOrder;
    }
    if (typeof body.isVisible === "boolean") {
      columnPatch.isVisible = body.isVisible;
    }
    if (typeof body.category === "string") {
      columnPatch.category = body.category.trim() || null;
    }
    if (typeof body.color === "string") {
      columnPatch.color = body.color.trim();
    }
    if (typeof body.colorHex === "string") {
      columnPatch.colorHex = body.colorHex.trim();
    }
    if (body.season !== undefined) {
      const s = body.season;
      columnPatch.season =
        s === "summer" || s === "winter" ? s : null;
    }

    if (body.priceNum !== undefined) {
      const n = Number(body.priceNum);
      if (!Number.isFinite(n) || n < 0) {
        return NextResponse.json({ error: "invalid_price" }, { status: 400 });
      }
      columnPatch.priceNum = n;
    }
    if (body.priceEur !== undefined) {
      if (body.priceEur === null || body.priceEur === "") {
        columnPatch.priceEur = null;
      } else {
        const e = Number(body.priceEur);
        columnPatch.priceEur = Number.isFinite(e) && e > 0 ? e : null;
      }
    }
    if (body.priceUsd !== undefined) {
      if (body.priceUsd === null || body.priceUsd === "") {
        columnPatch.priceUsd = null;
      } else {
        const u = Number(body.priceUsd);
        columnPatch.priceUsd = Number.isFinite(u) && u > 0 ? u : null;
      }
    }
    if (body.compareAtPriceNum !== undefined) {
      if (body.compareAtPriceNum === null || body.compareAtPriceNum === "") {
        columnPatch.compareAtPriceNum = null;
      } else {
        const c = Number(body.compareAtPriceNum);
        columnPatch.compareAtPriceNum =
          Number.isFinite(c) && c > 0 ? c : null;
      }
    }

    const mediaPatch = parseMediaPatch(body);
    const hasColumns = Object.keys(columnPatch).length > 0;
    const hasMedia = Boolean(mediaPatch?.length);
    let touched = false;

    if (hasColumns) {
      await patchProductColumns(id, columnPatch, { bustCache: false });
      touched = true;
    }
    if (hasMedia && mediaPatch) {
      const ok = await patchProductMedia(id, mediaPatch, { bustCache: false });
      if (!ok) {
        return NextResponse.json({ error: "media_update_failed" }, { status: 400 });
      }
      touched = true;
    }

    if (Array.isArray(body.colorVariantIds)) {
      await syncColorVariants(
        id,
        (body.colorVariantIds as unknown[]).map(String)
      );
      touched = true;
    } else if (touched) {
      bustProductCache({ productIds: [id] });
    }

    const fresh = await getProductById(id);
    return NextResponse.json(fresh ?? current);
  } catch (error) {
    console.error("[PATCH /api/admin/products/:id]", error);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const ok = await deleteProduct(id);
  if (!ok) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
