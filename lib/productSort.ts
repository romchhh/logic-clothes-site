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
 * Primary: createdAt. Stable tie-break: id.
 * Do not mix in isNew / sortOrder — that made site and admin diverge.
 */
export function compareProductsByCreatedAt(
  a: Pick<Product, "id" | "createdAt">,
  b: Pick<Product, "id" | "createdAt">,
  direction: "asc" | "desc"
): number {
  const ta = productCreatedAtMs(a);
  const tb = productCreatedAtMs(b);
  if (ta !== tb) return direction === "desc" ? tb - ta : ta - tb;
  return a.id.localeCompare(b.id);
}

export function sortProductsByCreatedAt<
  T extends Pick<Product, "id" | "createdAt">,
>(list: T[], direction: "asc" | "desc"): T[] {
  return [...list].sort((a, b) => compareProductsByCreatedAt(a, b, direction));
}
