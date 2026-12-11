"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ADMIN_LIST_SORT_OPTIONS,
  parseAdminListSort,
  sortByNameAndDate,
  type AdminListSort,
} from "@/lib/adminListSort";
import { getProductImageSrc } from "@/lib/getFirstProductImage";
import { CACHE_KEYS, clearCachedData } from "@/lib/cache";
import type { Category } from "@/lib/categories";
import type { Product } from "@/lib/types";

type RowState = { category: string };

function rowFromProduct(p: Product): RowState {
  return { category: p.category ?? "" };
}

function rowsEqual(a: RowState, b: RowState): boolean {
  return a.category === b.category;
}

function CategorySelectShell({
  value,
  displayLabel,
  onChange,
  className = "",
  children,
}: {
  value: string;
  displayLabel: string;
  onChange: (value: string) => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`admin-category-picker-shell ${className}`.trim()}>
      <p className="admin-category-picker-label" aria-hidden>
        {displayLabel}
      </p>
      <select
        className="admin-input admin-category-select admin-category-picker-native"
        value={value}
        aria-label={displayLabel}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </div>
  );
}

export default function BulkCategoryEditor() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [initial, setInitial] = useState<Record<string, RowState>>({});
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [search, setSearch] = useState("");
  const [filterCat, setFilterCat] = useState("");
  const [sort, setSort] = useState<AdminListSort>("name-asc");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const productCategories = useMemo(
    () =>
      categories
        .filter((c) => c.kind === "category" || !c.kind)
        .sort((a, b) => a.label.uk.localeCompare(b.label.uk, "uk")),
    [categories]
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
      if (!productsRes.ok) throw new Error(`HTTP ${productsRes.status}`);
      const data = (await productsRes.json()) as Product[];
      const list = Array.isArray(data) ? data : [];
      const map: Record<string, RowState> = {};
      for (const p of list) map[p.id] = rowFromProduct(p);
      setProducts(list);
      setInitial(map);
      setRows(map);
      if (catsRes.ok) {
        const cats = (await catsRes.json()) as Category[];
        if (Array.isArray(cats)) setCategories(cats);
      }
    } catch (e) {
      console.error(e);
      setError("Не вдалося завантажити товари");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      const cat = rows[p.id]?.category ?? p.category ?? "";
      if (filterCat === "__none__" && cat) return false;
      if (filterCat && filterCat !== "__none__" && cat !== filterCat)
        return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        String(p.sku ?? "").toLowerCase().includes(q)
      );
    });
    return sortByNameAndDate(list, sort);
  }, [products, search, filterCat, rows, sort]);

  const dirtyIds = useMemo(() => {
    const ids: string[] = [];
    for (const p of products) {
      const cur = rows[p.id];
      const orig = initial[p.id];
      if (cur && orig && !rowsEqual(cur, orig)) ids.push(p.id);
    }
    return ids;
  }, [products, rows, initial]);

  function setRow(id: string, category: string) {
    setRows((prev) => ({
      ...prev,
      [id]: { category },
    }));
    setSavedMsg(null);
  }

  async function saveAll() {
    if (!dirtyIds.length) {
      setSavedMsg(null);
      setError("Немає змін для збереження");
      return;
    }
    const idsSnapshot = [...dirtyIds];
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const updates = idsSnapshot.map((id) => ({
        id,
        category: rows[id].category,
      }));

      const res = await fetch("/api/admin/products/categories", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        updated?: number;
        ok?: boolean;
        results?: Array<{ id: string; ok: boolean }>;
      };
      const savedIds = new Set(
        (data.results || [])
          .filter((r) => r.ok && r.id)
          .map((r) => r.id)
      );
      if (!data.results && data.ok) {
        for (const id of idsSnapshot) savedIds.add(id);
      }

      clearCachedData(CACHE_KEYS.PRODUCTS);
      setInitial((prev) => {
        const next = { ...prev };
        for (const id of savedIds) {
          if (rows[id]) next[id] = { ...rows[id] };
        }
        return next;
      });
      setProducts((list) =>
        list.map((p) =>
          savedIds.has(p.id)
            ? {
                ...p,
                category: rows[p.id].category || undefined,
              }
            : p
        )
      );
      const updated = savedIds.size || data.updated || 0;
      const failed = idsSnapshot.length - updated;
      if (failed > 0) {
        setError(
          `Збережено ${updated}, не вдалося ${failed}. Збережіть ще раз решту.`
        );
      } else {
        setSavedMsg(`Збережено ${updated} товарів`);
      }
    } catch (e) {
      console.error(e);
      setError(
        "Не вдалося зберегти категорії — спробуйте ще раз (зміни не скинуто)"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="admin-panel">
      <div className="admin-panel-head flex-wrap gap-3">
        <div>
          <h2 className="admin-panel-title">Категорії товарів</h2>
          <p className="admin-panel-desc">
            {loading
              ? "Завантаження…"
              : `${products.length} товарів · змінено: ${dirtyIds.length}`}
          </p>
        </div>
        <div className="hidden flex-wrap items-center gap-2 sm:flex">
          <button
            type="button"
            onClick={() => void load()}
            className="admin-btn-secondary !h-9 !px-3 !text-xs"
            disabled={loading || saving}
          >
            Оновити
          </button>
          <button
            type="button"
            onClick={() => void saveAll()}
            className="admin-btn-primary !h-9 !px-4 !text-xs"
            disabled={saving || dirtyIds.length === 0}
          >
            {saving ? "Збереження…" : "Зберегти всі зміни"}
          </button>
        </div>
      </div>

      <div className="admin-bulk-category-toolbar flex flex-col gap-2 border-b border-gray-100 px-4 py-3 dark:border-white/[0.05] sm:flex-row sm:items-center sm:px-5">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Пошук за назвою або ID…"
          className="admin-input max-w-md"
        />
        <CategorySelectShell
          className="admin-list-toolbar-category w-full"
          value={filterCat}
          displayLabel={
            filterCat === ""
              ? "Усі категорії"
              : filterCat === "__none__"
                ? "Без категорії"
                : (productCategories.find((c) => c.id === filterCat)?.label.uk ??
                  filterCat)
          }
          onChange={setFilterCat}
        >
          <option value="">Усі категорії</option>
          <option value="__none__">Без категорії</option>
          {productCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label.uk}
            </option>
          ))}
        </CategorySelectShell>
        <select
          value={sort}
          onChange={(e) => setSort(parseAdminListSort(e.target.value))}
          className="admin-input sm:w-52"
          aria-label="Сортування"
        >
          {ADMIN_LIST_SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="border-b border-red-100 bg-red-50/80 px-5 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}
      {savedMsg && (
        <div className="border-b border-emerald-100 bg-emerald-50/80 px-5 py-3 text-sm text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300">
          {savedMsg}
        </div>
      )}

      <div className="divide-y divide-gray-100 dark:divide-white/[0.05]">
        {loading ? (
          <div className="px-5 py-10 text-center text-sm text-gray-500">
            Завантаження…
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-gray-500">
            Нічого не знайдено
          </div>
        ) : (
          filtered.map((p) => {
            const r = rows[p.id] ?? rowFromProduct(p);
            const dirty = initial[p.id] && !rowsEqual(r, initial[p.id]);
            const selectedCatLabel =
              productCategories.find((c) => c.id === r.category)?.label.uk ??
              (r.category ? r.category : "— без категорії —");
            return (
              <div
                key={p.id}
                className={`admin-bulk-category-row${
                  dirty ? " is-dirty" : ""
                }`}
              >
                <div className="admin-bulk-category-product">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={getProductImageSrc(p.images)}
                    alt=""
                    className="h-[80px] w-[54px] shrink-0 rounded-lg border border-gray-200 object-cover dark:border-gray-700"
                  />
                  <div className="min-w-0">
                    <Link
                      href={`/admin/products/${encodeURIComponent(p.id)}/edit`}
                      className="truncate text-[14px] font-semibold text-gray-900 hover:underline dark:text-white"
                    >
                      {p.name}
                    </Link>
                    <p className="truncate text-[12px] text-gray-400">{p.id}</p>
                  </div>
                </div>

                <div className="admin-bulk-category-field">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">
                    Категорія
                  </span>
                  <CategorySelectShell
                    value={r.category}
                    displayLabel={selectedCatLabel}
                    onChange={(v) => setRow(p.id, v)}
                  >
                    <option value="">— без категорії —</option>
                    {productCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label.uk}
                      </option>
                    ))}
                  </CategorySelectShell>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="admin-sticky-bar sm:hidden">
        <button
          type="button"
          onClick={() => void load()}
          className="admin-btn-secondary flex-1 !h-10 !text-xs"
          disabled={loading || saving}
        >
          Оновити
        </button>
        <button
          type="button"
          onClick={() => void saveAll()}
          className="admin-btn-primary flex-[1.4] !h-10 !text-xs"
          disabled={saving || dirtyIds.length === 0}
        >
          {saving
            ? "Збереження…"
            : dirtyIds.length
              ? `Зберегти (${dirtyIds.length})`
              : "Зберегти"}
        </button>
      </div>
    </div>
  );
}
