"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ADMIN_LIST_SORT_OPTIONS,
  parseAdminListSort,
  sortByNameAndDate,
  type AdminListSort,
} from "@/lib/adminListSort";
import { CACHE_KEYS, clearCachedData } from "@/lib/cache";
import {
  getPaletteColor,
  getPaletteGroups,
  groupForPaletteId,
  paintGroupPreviewHex,
  productPaletteSelection,
  resolvePaletteId,
} from "@/lib/colorPalette";
import { getProductImageSrc } from "@/lib/getFirstProductImage";
import type { Product } from "@/lib/types";

type RowState = {
  groupId: string;
  colorLabel: string;
};

function rowFromProduct(p: Product): RowState {
  const selection = productPaletteSelection(p);
  const shadeId =
    selection.primaryId ||
    resolvePaletteId({ color: p.color, colorHex: p.colorHex });
  const group = groupForPaletteId(shadeId);
  return {
    groupId: group?.id || "",
    colorLabel: (p.color || "").trim(),
  };
}

function rowsEqual(a: RowState, b: RowState): boolean {
  return a.groupId === b.groupId && a.colorLabel === b.colorLabel;
}

function previewHex(
  p: Product,
  groupId: string,
  colorLabel: string
): string {
  const fromLabel = resolvePaletteId({ color: colorLabel });
  if (fromLabel) {
    const shade = getPaletteColor(fromLabel);
    if (shade) return shade.hex;
  }
  const group = getPaletteGroups().find((g) => g.id === groupId);
  if (group) return paintGroupPreviewHex(group);
  return p.colorHex || "#ddd";
}

export default function BulkColorEditor() {
  const groups = useMemo(() => getPaletteGroups(), []);
  const [products, setProducts] = useState<Product[]>([]);
  const [initial, setInitial] = useState<Record<string, RowState>>({});
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<AdminListSort>("name-asc");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/products", {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Product[];
      const list = Array.isArray(data) ? data : [];
      const map: Record<string, RowState> = {};
      for (const p of list) map[p.id] = rowFromProduct(p);
      setProducts(list);
      setInitial(map);
      setRows(map);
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
    const list = !q
      ? products
      : products.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q) ||
            String(p.color || "")
              .toLowerCase()
              .includes(q) ||
            String(p.sku ?? "").toLowerCase().includes(q)
        );
    return sortByNameAndDate(list, sort);
  }, [products, search, sort]);

  const dirtyIds = useMemo(() => {
    const ids: string[] = [];
    for (const p of products) {
      const cur = rows[p.id];
      const orig = initial[p.id];
      if (cur && orig && !rowsEqual(cur, orig)) ids.push(p.id);
    }
    return ids;
  }, [products, rows, initial]);

  function patchRow(id: string, patch: Partial<RowState>) {
    setRows((prev) => {
      const current = prev[id] ?? { groupId: "", colorLabel: "" };
      return { ...prev, [id]: { ...current, ...patch } };
    });
    setSavedMsg(null);
  }

  async function saveAll() {
    if (!dirtyIds.length) {
      setSavedMsg(null);
      setError("Немає змін для збереження");
      return;
    }

    const missing = dirtyIds.filter((id) => {
      const r = rows[id];
      return !String(r?.colorLabel || "").trim() && !String(r?.groupId || "").trim();
    });
    if (missing.length) {
      setError(
        `Вкажіть палітру або назву кольору (${missing.length} товарів без кольору)`
      );
      return;
    }

    const idsSnapshot = [...dirtyIds];
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const updates = idsSnapshot.map((id) => ({
        id,
        groupId: rows[id]?.groupId || null,
        colorLabel: rows[id]?.colorLabel ?? "",
      }));

      const res = await fetch("/api/admin/products/colors", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        updated?: number;
        ok?: boolean;
        results?: Array<{ id: string; ok: boolean; error?: string }>;
      };

      const savedIds = new Set(
        (data.results || [])
          .filter((r) => r.ok && r.id)
          .map((r) => r.id)
      );
      // Fallback if older API shape without per-row results.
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
        list.map((p) => {
          if (!savedIds.has(p.id)) return p;
          const r = rows[p.id];
          if (!r) return p;
          return {
            ...p,
            color: r.colorLabel.trim() || p.color,
            colorHex: previewHex(p, r.groupId, r.colorLabel),
          };
        })
      );

      const updated = savedIds.size || data.updated || 0;
      const failed = idsSnapshot.length - updated;
      if (failed > 0) {
        setError(
          `Збережено ${updated}, не вдалося ${failed}. Перевірте рядки з помилкою й збережіть ще раз.`
        );
      } else {
        setSavedMsg(`Збережено колір для ${updated} товарів`);
      }
    } catch (e) {
      console.error(e);
      setError(
        "Не вдалося зберегти кольори — спробуйте ще раз (зміни не скинуто)"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="admin-panel">
      <div className="admin-panel-head flex-wrap gap-3">
        <div>
          <h2 className="admin-panel-title">Колір товарів</h2>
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

      <div className="flex flex-col gap-2 border-b border-gray-100 px-4 py-3 dark:border-white/[0.05] sm:flex-row sm:items-center sm:px-5">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Пошук за назвою, кольором або ID…"
          className="admin-input max-w-md"
        />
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

      <p className="border-b border-gray-100 px-4 py-2 text-[12px] text-gray-500 dark:border-white/[0.05] dark:text-gray-400 sm:px-5">
        Зліва — палітра (тикаєте на квадратик → з’являється назва). Справа —
        вписуєте конкретний колір вручну.
      </p>

      {error ? (
        <div className="border-b border-red-100 bg-red-50/80 px-5 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {savedMsg ? (
        <div className="border-b border-emerald-100 bg-emerald-50/80 px-5 py-3 text-sm text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300">
          {savedMsg}
        </div>
      ) : null}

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
            const selectedGroup =
              groups.find((g) => g.id === r.groupId) ?? null;
            return (
              <div
                key={p.id}
                className={`flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:gap-4 lg:px-5 ${
                  dirty ? "bg-amber-50/40 dark:bg-amber-950/10" : ""
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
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

                <div className="flex min-w-0 flex-[1.4] flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {groups.map((group) => {
                      const on = r.groupId === group.id;
                      return (
                        <button
                          key={group.id}
                          type="button"
                          title={group.label}
                          aria-pressed={on}
                          aria-label={group.label}
                          className={`h-8 w-8 shrink-0 rounded border transition ${
                            on
                              ? "border-gray-900 ring-2 ring-gray-900 ring-offset-1 dark:border-[#B7E1DF] dark:ring-[#B7E1DF]"
                              : "border-gray-200 hover:border-gray-400 dark:border-gray-700"
                          }`}
                          style={{
                            background: paintGroupPreviewHex(group),
                          }}
                          onClick={() =>
                            patchRow(p.id, {
                              groupId: on ? "" : group.id,
                            })
                          }
                        />
                      );
                    })}
                  </div>
                  <p className="min-h-[1.1rem] text-[12px] text-gray-600 dark:text-gray-300">
                    {selectedGroup ? (
                      <>
                        Палітра:{" "}
                        <span className="font-medium text-gray-900 dark:text-white">
                          {selectedGroup.label}
                        </span>
                      </>
                    ) : (
                      <span className="text-gray-400">Палітра не обрана</span>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-3 lg:w-[240px] lg:shrink-0">
                  <span
                    className="h-8 w-8 shrink-0 rounded border border-gray-200 dark:border-gray-700"
                    style={{
                      background: previewHex(p, r.groupId, r.colorLabel),
                    }}
                    aria-hidden
                  />
                  <input
                    type="text"
                    className="admin-input w-full"
                    value={r.colorLabel}
                    placeholder="Колір (впишіть)…"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={`Колір: ${p.name}`}
                    onChange={(e) =>
                      patchRow(p.id, { colorLabel: e.target.value })
                    }
                  />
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
