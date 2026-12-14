import type { Product } from "@/lib/types";

/** Parse product upload time; missing/invalid → 0 (sorts as oldest unknown). */
export function productCreatedAtMs(
  p: Pick<Product, "createdAt"> | { createdAt?: string }
): number {
  if (!p.createdAt) return 0;
  const t = Date.parse(p.createdAt);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Shared «Додано» order for storefront + admin.
 * Primary: createdAt. Tie-break: id — reversed with direction so
 * newest/oldest are true mirrors of each other.
 */
export function compareProductsByCreatedAt(
  a: Pick<Product, "id" | "createdAt">,
  b: Pick<Product, "id" | "createdAt">,
  direction: "asc" | "desc"
): number {
  const ta = productCreatedAtMs(a);
  const tb = productCreatedAtMs(b);
  if (ta !== tb) return direction === "desc" ? tb - ta : ta - tb;
  const byId = a.id.localeCompare(b.id);
  return direction === "desc" ? -byId : byId;
}

export function sortProductsByCreatedAt<
  T extends Pick<Product, "id" | "createdAt">,
>(list: T[], direction: "asc" | "desc"): T[] {
  return [...list].sort((a, b) => compareProductsByCreatedAt(a, b, direction));
}
