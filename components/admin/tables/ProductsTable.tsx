"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Pagination from "./Pagination";
import AdminAnchoredMenu from "@/components/admin/AdminAnchoredMenu";
import type { AdminProductsSort } from "@/lib/adminProductsListState";
import {
  clearAdminProductsListState,
  readAdminProductsListState,
  writeAdminProductsListState,
} from "@/lib/adminProductsListState";
import {
  applyPricePatch,
  parsePriceInput,
} from "@/lib/adminProductPrices";
import { getProductImageSrc } from "@/lib/getFirstProductImage";
import type { Category } from "@/lib/categories";
import { sortProductsByCreatedAt } from "@/lib/productSort";
import type { Product } from "@/lib/types";

const BULK_LINKS = [
  { href: "/admin/products/categories", label: "Категорії" },
  { href: "/admin/products/crops", label: "Кадр фото" },
  { href: "/admin/products/prices", label: "Усі ціни" },
  { href: "/admin/products/colors", label: "Кольори" },
  { href: "/admin/products/stock", label: "Наявність" },
  { href: "/admin/products/season", label: "Сезонність" },
] as const;

const PER_PAGE = 20;

type PriceDraftRow = { uah?: string; eur?: string; usd?: string };

function sortProducts(list: Product[], sort: AdminProductsSort): Product[] {
  if (sort === "name-asc") {
    return [...list].sort((a, b) => a.name.localeCompare(b.name, "uk"));
  }
  if (sort === "name-desc") {
    return [...list].sort((a, b) => b.name.localeCompare(a.name, "uk"));
  }
  if (sort === "price-asc") {
    return [...list].sort((a, b) => a.priceNum - b.priceNum);
  }
  if (sort === "price-desc") {
    return [...list].sort((a, b) => b.priceNum - a.priceNum);
  }
  if (sort === "date-desc") {
    return sortProductsByCreatedAt(list, "desc");
  }
  if (sort === "date-asc") {
    return sortProductsByCreatedAt(list, "asc");
  }
  return [...list].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

export default function ProductsTable() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [visibilityFilter, setVisibilityFilter] = useState<
    "all" | "draft" | "published"
  >("all");
  const [sort, setSort] = useState<AdminProductsSort>("default");
  const [page, setPage] = useState(1);
  const [listHydrated, setListHydrated] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState<Record<string, PriceDraftRow>>(
    {}
  );
  const [flash, setFlash] = useState<string | null>(null);
  const rowMenuBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const saved = readAdminProductsListState();
    setSearch(saved.q);
    setCategoryId(saved.cat);
    setSort(saved.sort);
    setPage(saved.page);
    setVisibilityFilter(saved.visibility);
    setListHydrated(true);
    try {
      const msg = sessionStorage.getItem("admin_products_flash");
      if (msg) {
        sessionStorage.removeItem("admin_products_flash");
        setFlash(msg);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!listHydrated) return;
    writeAdminProductsListState({
      q: search,
      cat: categoryId,
      sort,
      page,
      visibility: visibilityFilter,
    });
  }, [listHydrated, search, categoryId, sort, page, visibilityFilter]);

  const categoryLabels = useMemo(
    () => Object.fromEntries(categories.map((c) => [c.id, c.label.uk])),
    [categories]
  );

  const categoryLabel = useCallback(
    (id?: string) => {
      if (!id) return "Без категорії";
      return categoryLabels[id] ?? id;
    },
    [categoryLabels]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [productsRes, catsRes] = await Promise.all([
        fetch("/api/admin/products", {
          credentials: "include",
          cache: "no-store",
        }),
        fetch("/api/admin/categories", {
          credentials: "include",
          cache: "no-store",
        }),
      ]);
      if (!productsRes.ok) {
        let detail = `HTTP ${productsRes.status}`;
        try {
          const body = (await productsRes.json()) as { message?: string };
          if (body?.message) detail = body.message;
        } catch {
          /* ignore */
        }
        throw new Error(detail);
      }
      const data = (await productsRes.json()) as Product[];
      setProducts(Array.isArray(data) ? data : []);
      if (catsRes.ok) {
        const cats = (await catsRes.json()) as Category[];
        if (Array.isArray(cats)) setCategories(cats);
      }
    } catch (e) {
      console.error("Error fetching products:", e);
      const detail = e instanceof Error ? e.message : "";
      setError(
        detail
          ? `Не вдалося завантажити товари: ${detail}`
          : "Не вдалося завантажити товари"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(() => {
    const out = products.filter((p) => !p.inStock && !p.madeToOrder).length;
    const made = products.filter((p) => p.madeToOrder).length;
    const drafts = products.filter((p) => p.isVisible === false).length;
    return {
      total: products.length,
      inStock: products.filter((p) => p.inStock).length,
      made,
      out,
      drafts,
    };
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (categoryId && p.category !== categoryId) return false;
      if (visibilityFilter === "draft" && p.isVisible !== false) return false;
      if (visibilityFilter === "published" && p.isVisible === false)
        return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        String(p.sku ?? "")
          .toLowerCase()
          .includes(q) ||
        categoryLabel(p.category).toLowerCase().includes(q)
      );
    });
    return sortProducts(list, sort);
  }, [products, search, categoryId, visibilityFilter, sort, categoryLabel]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const currentPage = Math.min(page, totalPages);
  const paginated = useMemo(
    () => filtered.slice((currentPage - 1) * PER_PAGE, currentPage * PER_PAGE),
    [filtered, currentPage]
  );

  useEffect(() => {
    // Don't clamp while the list is empty/loading — that would wipe a restored page.
    if (!listHydrated || loading) return;
    if (page !== currentPage) setPage(currentPage);
  }, [listHydrated, loading, page, currentPage]);

  const productCategories = useMemo(
    () =>
      categories
        .filter((c) => c.kind === "category" || !c.kind)
        .sort((a, b) => a.label.uk.localeCompare(b.label.uk, "uk")),
    [categories]
  );

  async function patchProduct(
    id: string,
    patch: Partial<
      Pick<
        Product,
        | "inStock"
        | "madeToOrder"
        | "isVisible"
        | "priceNum"
        | "priceEur"
        | "priceUsd"
        | "compareAtPriceNum"
        | "category"
      >
    >
  ) {
    const prev = products;
    setProducts((list) =>
      list.map((p) =>
        p.id === id ? applyPricePatch({ ...p, ...patch }, patch) : p
      )
    );
    setBusyId(id);
    try {
      const res = await fetch(
        `/api/admin/products/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const fresh = (await res.json()) as Product;
      setProducts((list) => list.map((p) => (p.id === id ? fresh : p)));
      const { CACHE_KEYS, clearCachedData } = await import("@/lib/cache");
      clearCachedData(CACHE_KEYS.PRODUCTS);
    } catch (e) {
      console.error(e);
      setProducts(prev);
      alert("Не вдалося зберегти зміну");
    } finally {
      setBusyId(null);
    }
  }

  function clearPriceDraftField(id: string, field: keyof PriceDraftRow) {
    setPriceDraft((d) => {
      const next = { ...d };
      const row = { ...next[id] };
      delete row[field];
      if (Object.keys(row).length === 0) delete next[id];
      else next[id] = row;
      return next;
    });
  }

  async function saveListPriceUah(id: string) {
    const raw = priceDraft[id]?.uah;
    if (raw === undefined) return;
    const parsed = parsePriceInput(raw);
    if (parsed == null) {
      clearPriceDraftField(id, "uah");
      return;
    }
    const current = products.find((p) => p.id === id);
    if (current && current.priceNum === parsed) {
      clearPriceDraftField(id, "uah");
      return;
    }
    await patchProduct(id, { priceNum: parsed });
    clearPriceDraftField(id, "uah");
  }

  async function handleDelete(product: Product) {
    if (!confirm(`Видалити «${product.name}»?`)) return;
    setMenuOpenId(null);
    try {
      const res = await fetch(
        `/api/admin/products/${encodeURIComponent(product.id)}`,
        { method: "DELETE", credentials: "include" }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setProducts((prev) => prev.filter((p) => p.id !== product.id));
    } catch (e) {
      console.error("Error deleting product:", e);
      alert("Не вдалося видалити товар");
    }
  }

  async function handleDuplicate(product: Product) {
    setMenuOpenId(null);
    const asColorway = window.confirm(
      "Звʼязати копію як інший колір цієї моделі?\n\nOK — так (колір + фото далі). Скасувати — просто копія."
    );
    setBusyId(product.id);
    try {
      const res = await fetch(
        `/api/admin/products/${encodeURIComponent(product.id)}/duplicate`,
        { method: "POST", credentials: "include" }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const copy = (await res.json()) as Product;
      if (asColorway) {
        const linkRes = await fetch(
          `/api/admin/products/${encodeURIComponent(copy.id)}`,
          {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ colorVariantIds: [product.id] }),
          }
        );
        if (!linkRes.ok) {
          throw new Error(`link HTTP ${linkRes.status}`);
        }
      }
      window.location.href = `/admin/products/${encodeURIComponent(copy.id)}/edit${
        asColorway ? "#section-color" : ""
      }`;
    } catch (e) {
      console.error(e);
      alert("Не вдалося скопіювати товар");
      setBusyId(null);
    }
  }

  function cycleStockPatch(product: Product): {
    inStock: boolean;
    madeToOrder: boolean;
  } {
    if (product.inStock) return { inStock: false, madeToOrder: true };
    if (product.madeToOrder) return { inStock: false, madeToOrder: false };
    return { inStock: true, madeToOrder: false };
  }

  function stockLabel(product: Product): string {
    if (product.inStock) return "В наявності";
    if (product.madeToOrder) return "14 днів";
    return "Немає";
  }

  async function persistOrder(next: Product[]) {
    const ranked = next.map((p, i) => ({ ...p, sortOrder: i }));
    const prev = products;
    setProducts(ranked);
    try {
      const res = await fetch("/api/admin/products", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reorder",
          ids: ranked.map((p) => p.id),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.error(e);
      setProducts(prev);
      alert("Не вдалося зберегти порядок");
    }
  }

  function moveProduct(id: string, direction: -1 | 1) {
    if (sort !== "default") {
      alert("Щоб змінити порядок вручну, оберіть сортування «За пріоритетом»");
      return;
    }
    const from = products.findIndex((p) => p.id === id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= products.length) return;
    const next = [...products];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    void persistOrder(next);
  }

  function resetFilters() {
    setSearch("");
    setCategoryId("");
    setVisibilityFilter("all");
    setSort("default");
    setPage(1);
    clearAdminProductsListState();
  }

  const hasActiveFilters =
    Boolean(search.trim()) ||
    Boolean(categoryId) ||
    visibilityFilter !== "all" ||
    sort !== "default";

  return (
    <div className="admin-panel" data-tour="tour-products-table">
      {flash ? (
        <p
          className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-200"
          role="status"
        >
          {flash}
        </p>
      ) : null}
      <div className="admin-panel-head" data-tour="tour-products-toolbar">
        <div>
          <h2 className="admin-panel-title">
            Каталог{" "}
            <span className="font-normal text-gray-400">
              ({loading ? "…" : filtered.length}
              {!loading && filtered.length !== counts.total
                ? ` з ${counts.total}`
                : ""}
              )
            </span>
          </h2>
          <p className="admin-panel-desc">
            {counts.inStock} в наявності
            {counts.made ? ` · ${counts.made} за 14 днів` : ""}
            {counts.out ? ` · ${counts.out} без статусу` : ""}
            {" · "}сторінка й фільтри зберігаються в сесії
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <nav className="admin-bulk-links" aria-label="Масові дії">
            {BULK_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="admin-bulk-link"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <button
            type="button"
            onClick={() => void load()}
            className="admin-btn-secondary !h-9 !px-3 !text-xs"
            title="Оновити список"
          >
            Оновити
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2.5 border-b border-gray-100 px-3 py-3 dark:border-white/[0.05] sm:gap-3 sm:px-5">
        <div
          className="admin-filter-tabs"
          role="tablist"
          aria-label="Статус публікації"
        >
          {(
            [
              { id: "all", label: "Усі", count: counts.total },
              { id: "draft", label: "Чернетки", count: counts.drafts },
              {
                id: "published",
                label: "На сайті",
                count: counts.total - counts.drafts,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={visibilityFilter === tab.id}
              className={`admin-filter-tab ${visibilityFilter === tab.id ? "is-active" : ""}`}
              onClick={() => {
                setVisibilityFilter(tab.id);
                setPage(1);
              }}
            >
              {tab.label}
              <span className="admin-filter-tab-count">{tab.count}</span>
            </button>
          ))}
        </div>
        <div className="admin-list-toolbar">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Пошук: назва, ID, SKU…"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="admin-input admin-list-toolbar-search"
          />
          <select
            value={categoryId}
            onChange={(e) => {
              setCategoryId(e.target.value);
              setPage(1);
            }}
            className="admin-input admin-category-select admin-list-toolbar-category"
            aria-label="Категорія"
          >
            <option value="">Усі категорії</option>
            {productCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label.uk}
              </option>
            ))}
          </select>
          <div className="admin-sort-row" role="group" aria-label="Сортування">
            <div className="admin-sort" role="group" aria-label="Ціна">
              <span className="admin-sort-prefix">Ціна</span>
              <button
                type="button"
                className={`admin-sort-arrow${sort === "price-asc" ? " is-active" : ""}`}
                aria-label="Ціна: від низької"
                aria-pressed={sort === "price-asc"}
                onClick={() => {
                  setSort("price-asc");
                  setPage(1);
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 15l6-6 6 6" />
                </svg>
              </button>
              <button
                type="button"
                className={`admin-sort-arrow${sort === "price-desc" ? " is-active" : ""}`}
                aria-label="Ціна: від високої"
                aria-pressed={sort === "price-desc"}
                onClick={() => {
                  setSort("price-desc");
                  setPage(1);
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
            </div>
            <div className="admin-sort" role="group" aria-label="Додано">
              <span className="admin-sort-prefix">Додано</span>
              <button
                type="button"
                className={`admin-sort-arrow${sort === "date-desc" ? " is-active" : ""}`}
                aria-label="Спочатку нові"
                aria-pressed={sort === "date-desc"}
                onClick={() => {
                  setSort("date-desc");
                  setPage(1);
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 15l6-6 6 6" />
                </svg>
              </button>
              <button
                type="button"
                className={`admin-sort-arrow${sort === "date-asc" ? " is-active" : ""}`}
                aria-label="Спочатку старі"
                aria-pressed={sort === "date-asc"}
                onClick={() => {
                  setSort("date-asc");
                  setPage(1);
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
            </div>
            <button
              type="button"
              className={`admin-sort-default${sort === "default" ? " is-active" : ""}`}
              aria-pressed={sort === "default"}
              title="Порядок як у каталозі (перетягування)"
              onClick={() => {
                setSort("default");
                setPage(1);
              }}
            >
              Пріоритет
            </button>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="admin-btn-ghost !h-9"
            >
              Скинути
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-red-100 bg-red-50/80 px-5 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="admin-btn-secondary !h-8 !px-3 !text-xs"
          >
            Спробувати знову
          </button>
        </div>
      )}

      <div className="divide-y divide-gray-100 dark:divide-white/[0.05]">
        {loading ? (
          <div className="px-5 py-10 text-center text-sm text-gray-500">
            Завантаження…
          </div>
        ) : paginated.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-gray-500">
            {visibilityFilter === "draft" && !search.trim() && !categoryId
              ? "Чернеток немає — усі товари вже на сайті"
              : hasActiveFilters
                ? "Нічого не знайдено за цими фільтрами"
                : "Товарів ще немає"}
          </div>
        ) : (
          paginated.map((p) => {
            const idx = products.findIndex((x) => x.id === p.id);
            const busy = busyId === p.id;
            const isDraft = p.isVisible === false;
            return (
              <div
                key={p.id}
                className={`admin-table-row flex flex-col gap-2.5 px-3 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5 sm:py-3.5 ${
                  isDraft ? "is-draft" : ""
                }`}
              >
                <div className="flex items-start gap-2.5 sm:min-w-0 sm:flex-1 sm:gap-3">
                  <div className="flex shrink-0 flex-col items-center gap-0.5 pt-0.5 sm:pt-1">
                    <button
                      type="button"
                      className="admin-btn-icon !h-9 !w-9 text-xs"
                      disabled={idx <= 0 || busy || sort !== "default"}
                      onClick={() => moveProduct(p.id, -1)}
                      title="Вище в каталозі"
                      aria-label="Вище"
                    >
                      ↑
                    </button>
                    <span className="tabular-nums text-[10px] font-medium text-gray-400">
                      {idx + 1}
                    </span>
                    <button
                      type="button"
                      className="admin-btn-icon !h-9 !w-9 text-xs"
                      disabled={
                        idx < 0 ||
                        idx >= products.length - 1 ||
                        busy ||
                        sort !== "default"
                      }
                      onClick={() => moveProduct(p.id, 1)}
                      title="Нижче в каталозі"
                      aria-label="Нижче"
                    >
                      ↓
                    </button>
                  </div>

                  <div className="flex min-w-0 flex-1 gap-2.5 sm:gap-3">
                    <Link
                      href={`/admin/products/${encodeURIComponent(p.id)}/edit`}
                      className="group shrink-0"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={getProductImageSrc(p.images)}
                        alt=""
                        className="h-16 w-12 rounded-lg border border-gray-200 object-cover sm:h-[72px] sm:w-[54px] dark:border-gray-700"
                      />
                    </Link>
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/admin/products/${encodeURIComponent(p.id)}/edit`}
                        className="group block min-w-0"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-[14px] font-semibold text-gray-900 group-hover:underline dark:text-white">
                            {p.name}
                          </span>
                          {isDraft ? (
                            <span className="admin-draft-badge">Чернетка</span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 truncate text-[12px] text-gray-400">
                          {p.id}
                          {p.sku != null && p.sku !== ""
                            ? ` · SKU ${p.sku}`
                            : ""}
                          {p.createdAt &&
                          (sort === "date-asc" || sort === "date-desc")
                            ? ` · ${new Date(p.createdAt).toLocaleDateString("uk-UA")}`
                            : ""}
                        </div>
                      </Link>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1.5 text-[12px] text-gray-500 dark:text-gray-400">
                        <span className="admin-product-list-category">
                          {categoryLabel(p.category)}
                        </span>
                        <label
                          className="inline-flex basis-full items-center gap-1 sm:basis-auto"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Ціна в грн: ${p.name}`}
                            className="admin-input !h-7 !w-[72px] !px-2 !text-[12px] tabular-nums"
                            value={
                              priceDraft[p.id]?.uah ??
                              String(p.priceNum ?? 0)
                            }
                            disabled={busy}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setPriceDraft((d) => ({
                                ...d,
                                [p.id]: {
                                  ...d[p.id],
                                  uah: e.target.value,
                                },
                              }))
                            }
                            onBlur={() => void saveListPriceUah(p.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void saveListPriceUah(p.id);
                                (e.target as HTMLInputElement).blur();
                              }
                              if (e.key === "Escape") {
                                e.preventDefault();
                                clearPriceDraftField(p.id, "uah");
                                (e.target as HTMLInputElement).blur();
                              }
                            }}
                          />
                          <span>₴</span>
                        </label>
                        {p.isNew ? (
                          <span className="rounded bg-[#B7E1DF]/50 px-1.5 py-0.5 text-[10px] font-semibold text-gray-800 dark:bg-[#B7E1DF]/20 dark:text-[#B7E1DF]">
                            New
                          </span>
                        ) : null}
                        {p.isSale ? (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                            Sale
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-9 sm:ml-auto sm:pl-0 sm:shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void patchProduct(p.id, cycleStockPatch(p))
                    }
                    className={`inline-flex h-10 shrink-0 items-center rounded-lg px-2.5 text-[12px] font-semibold transition sm:h-8 ${
                      p.inStock
                        ? "bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : p.madeToOrder
                          ? "bg-sky-50 text-sky-800 hover:bg-sky-100 dark:bg-sky-950/40 dark:text-sky-300"
                          : "bg-gray-100 text-gray-500 hover:bg-gray-200 dark:bg-white/10 dark:text-gray-400"
                    }`}
                    title="Натисніть, щоб змінити: в наявності → 14 днів → немає"
                  >
                    {stockLabel(p)}
                  </button>

                  <Link
                    href={`/admin/products/${encodeURIComponent(p.id)}/edit`}
                    className="admin-btn-secondary !h-10 shrink-0 !px-3 !text-xs sm:!h-8"
                  >
                    Редагувати
                  </Link>

                  <div className="relative">
                    <button
                      type="button"
                      className="admin-btn-icon !h-10 !w-10 sm:!h-8 sm:!w-8"
                      aria-label="Ще дії"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        const btn = e.currentTarget;
                        setMenuOpenId((cur) => {
                          if (cur === p.id) {
                            rowMenuBtnRef.current = null;
                            return null;
                          }
                          rowMenuBtnRef.current = btn;
                          return p.id;
                        });
                      }}
                    >
                      ⋯
                    </button>
                    {menuOpenId === p.id ? (
                      <AdminAnchoredMenu
                        open
                        anchorRef={rowMenuBtnRef}
                        onClose={() => {
                          setMenuOpenId(null);
                          rowMenuBtnRef.current = null;
                        }}
                        width={180}
                        align="right"
                      >
                        {isDraft ? (
                          <button
                            type="button"
                            className="admin-anchored-menu-item"
                            onClick={() => {
                              setMenuOpenId(null);
                              void patchProduct(p.id, { isVisible: true });
                            }}
                          >
                            Опублікувати
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="admin-anchored-menu-item"
                            onClick={() => {
                              setMenuOpenId(null);
                              void patchProduct(p.id, { isVisible: false });
                            }}
                          >
                            У чернетку
                          </button>
                        )}
                        <button
                          type="button"
                          className="admin-anchored-menu-item"
                          onClick={() => void handleDuplicate(p)}
                        >
                          Копія / новий колір
                        </button>
                        <button
                          type="button"
                          className="admin-anchored-menu-item is-danger"
                          onClick={() => void handleDelete(p)}
                        >
                          Видалити
                        </button>
                      </AdminAnchoredMenu>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {!loading && filtered.length > PER_PAGE && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-3 py-3 dark:border-white/[0.05] sm:px-5 sm:py-4">
          <p className="text-[12px] text-gray-400">
            {(currentPage - 1) * PER_PAGE + 1}–
            {Math.min(currentPage * PER_PAGE, filtered.length)} з{" "}
            {filtered.length}
          </p>
          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={(p) => setPage(Math.min(Math.max(1, p), totalPages))}
          />
        </div>
      )}
    </div>
  );
}
