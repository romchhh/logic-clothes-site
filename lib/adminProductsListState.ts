export type AdminProductsSort =
  | "default"
  | "name-asc"
  | "name-desc"
  | "price-asc"
  | "price-desc"
  | "date-desc"
  | "date-asc";

export type AdminProductsVisibility = "all" | "draft" | "published";

export type AdminProductsListState = {
  q: string;
  cat: string;
  sort: AdminProductsSort;
  page: number;
  visibility: AdminProductsVisibility;
};

export const ADMIN_PRODUCTS_LIST_DEFAULT: AdminProductsListState = {
  q: "",
  cat: "",
  sort: "default",
  page: 1,
  visibility: "all",
};

const STORAGE_KEY = "lc_admin_products_list";

/** Clean list URL — filters/page live in sessionStorage and restore on back. */
export function getAdminProductsListHref(): string {
  return "/admin/products";
}

export function parseAdminProductsSort(
  v: string | null | undefined
): AdminProductsSort {
  if (
    v === "name-asc" ||
    v === "name-desc" ||
    v === "price-asc" ||
    v === "price-desc" ||
    v === "date-desc" ||
    v === "date-asc"
  ) {
    return v;
  }
  return "default";
}

export function parseAdminProductsVisibility(
  v: string | null | undefined
): AdminProductsVisibility {
  if (v === "draft" || v === "published" || v === "all") return v;
  return "all";
}

export function readAdminProductsListState(): AdminProductsListState {
  if (typeof window === "undefined") return { ...ADMIN_PRODUCTS_LIST_DEFAULT };
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...ADMIN_PRODUCTS_LIST_DEFAULT };
    const parsed = JSON.parse(raw) as Partial<AdminProductsListState>;
    const page = Number(parsed.page);
    return {
      q: typeof parsed.q === "string" ? parsed.q : "",
      cat: typeof parsed.cat === "string" ? parsed.cat : "",
      sort: parseAdminProductsSort(parsed.sort),
      page: Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1,
      visibility: parseAdminProductsVisibility(parsed.visibility),
    };
  } catch {
    return { ...ADMIN_PRODUCTS_LIST_DEFAULT };
  }
}

export function writeAdminProductsListState(
  state: AdminProductsListState
): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* private mode / quota */
  }
}

export function clearAdminProductsListState(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
