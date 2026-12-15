"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AdminSectionNav from "@/components/admin/AdminSectionNav";
import ComponentCard from "@/components/admin/ComponentCard";
import ColorPalettePicker, {
  type PaletteSelection,
} from "@/components/admin/ColorPalettePicker";
import {
  getPaletteColor,
  productPaletteLabels,
  productPaletteSelection,
  swatchesFromPaletteIds,
} from "@/lib/colorPalette";
import ProductMediaManager from "@/components/admin/ProductMediaManager";
import ProductRelationPicker from "@/components/admin/ProductRelationPicker";
import AdminChipField from "@/components/admin/AdminChipField";
import AdminSuggestRail from "@/components/admin/AdminSuggestRail";
import ModelPresetPicker from "@/components/admin/ModelPresetPicker";
import Label from "@/components/admin/form/Label";
import Input from "@/components/admin/form/input/InputField";
import TextArea from "@/components/admin/form/input/TextArea";
import Select from "@/components/admin/form/Select";
import ToggleSwitch from "@/components/admin/form/ToggleSwitch";
import { getAdminProductsListHref } from "@/lib/adminProductsListState";
import {
  clearAdminFormDraft,
  productFormDraftKey,
  readAdminFormDraft,
  writeAdminFormDraft,
} from "@/lib/adminFormDraft";
import { parsePriceInput } from "@/lib/adminProductPrices";
import type { Category } from "@/lib/categories";
import { CACHE_KEYS, clearCachedData } from "@/lib/cache";
import { UAH_PER_EUR } from "@/lib/format";
import {
  loadSuggestions,
  rememberCompositions,
  rememberFabricNames,
  rememberFromCatalog,
  rememberFromProduct,
  rememberSuggestions,
  type SuggestKind,
} from "@/lib/adminProductPresets";
import {
  ADMIN_SIZE_PRESETS,
  MADE_TO_ORDER_SIZE_GRID,
  isBrandGridSize,
  normalizeBrandSize,
  preferCustomSizes,
  suggestBrandSizes,
} from "@/lib/productSizes";
import { slugifyId } from "@/lib/slug";
import {
  DEFAULT_CARE_INSTRUCTIONS,
  type CareId,
  type CareInstruction,
} from "@/lib/careInstructions";
import {
  emptyGarmentMeasures,
  garmentMeasuresFromAdminForm,
  garmentMeasuresToAdminForm,
  GARMENT_DOUBLE_KEYS,
  GARMENT_MEASURE_FIELDS,
  type GarmentMeasureKey,
} from "@/lib/garmentMeasures";
import {
  normalizeProductSeason,
} from "@/lib/productSeason";
import type { Product, ProductMedia } from "@/lib/types";

const PRESET_LENGTHS = ["Mini", "Middle", "Maxi", "Crop", "Long"];

type Props = { productId?: string };

type FormState = {
  nameUk: string;
  nameEn: string;
  id: string;
  priceUah: string;
  priceEur: string;
  priceUsd: string;
  compareAtUah: string;
  category: string;
  fabricName: string;
  material: string;
  lining: string;
  liningComposition: string;
  insulation: string;
  photoSize: string;
  modelParams: string;
  garmentMeasures: Record<GarmentMeasureKey, string>;
  careId: CareId | null;
  sizeOptions: string[];
  lengthOptions: string[];
  materialOptions: string[];
  descriptionUk: string;
  descriptionEn: string;
  sortOrder: string;
  inStock: boolean;
  madeToOrder: boolean;
  /** Apparel season — mutually exclusive summer/winter. */
  season: "summer" | "winter" | null;
  /** Draft = not published to the storefront. */
  isDraft: boolean;
  isNew: boolean;
  isPopular: boolean;
  isSale: boolean;
  media: ProductMedia[];
};

const PRODUCT_FORM_SECTIONS = [
  { id: "section-name", label: "Назва" },
  { id: "section-price", label: "Ціна" },
  { id: "section-category", label: "Каталог" },
  { id: "section-color", label: "Колір" },
  { id: "section-sizes", label: "Розмірний ряд" },
  { id: "section-material", label: "Тканина" },
  { id: "section-description", label: "Опис" },
  { id: "section-media", label: "Фото" },
  { id: "section-length", label: "Довжина" },
  { id: "section-model", label: "Модель" },
  { id: "section-care", label: "Догляд" },
  { id: "section-links", label: "Кольори" },
  { id: "section-look", label: "Лук" },
] as const;

const EMPTY: FormState = {
  nameUk: "",
  nameEn: "",
  id: "",
  priceUah: "",
  priceEur: "",
  priceUsd: "",
  compareAtUah: "",
  category: "",
  fabricName: "",
  material: "",
  lining: "",
  liningComposition: "",
  insulation: "",
  photoSize: "",
  modelParams: "",
  garmentMeasures: emptyGarmentMeasures(),
  careId: null,
  sizeOptions: [],
  lengthOptions: [],
  materialOptions: [],
  descriptionUk: "",
  descriptionEn: "",
  sortOrder: "",
  inStock: true,
  madeToOrder: false,
  season: null,
  isDraft: true,
  isNew: true,
  isPopular: false,
  isSale: false,
  media: [],
};

async function translateText(
  text: string,
  from: "uk" | "en",
  to: "uk" | "en"
): Promise<string> {
  const res = await fetch("/api/admin/translate", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, from, to }),
  });
  if (!res.ok) throw new Error("translate_failed");
  const data = (await res.json()) as { text?: string };
  return data.text?.trim() || "";
}

function TranslateBtn({
  onClick,
  busy,
}: {
  onClick: () => void;
  busy: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="admin-btn-mint"
    >
      {busy ? "Переклад…" : "⇄ Автопереклад"}
    </button>
  );
}

type ProductFormDraft = {
  form: FormState;
  paletteSelection: PaletteSelection;
  colorVariantIds: string[];
  lookProductIds: string[];
};

/** Load from product / draft — fill missing names from palette. */
function normalizePaletteSelection(
  raw?: Partial<PaletteSelection> | null
): PaletteSelection {
  const ids = raw?.ids ?? [];
  const primaryId = raw?.primaryId ?? ids[0] ?? null;
  const labels = { ...(raw?.labels ?? {}) };
  for (const id of ids) {
    if (!labels[id]?.trim()) {
      labels[id] = getPaletteColor(id)?.label ?? id;
    }
  }
  return { ids, primaryId, labels };
}

function prunePaletteSelection(next: PaletteSelection): PaletteSelection {
  const labels = { ...next.labels };
  for (const key of Object.keys(labels)) {
    if (!next.ids.includes(key)) delete labels[key];
  }
  for (const id of next.ids) {
    if (!(id in labels)) {
      labels[id] = getPaletteColor(id)?.label ?? id;
    }
  }
  return { ...next, labels };
}

/** Merge incomplete local drafts so array fields never crash the editor. */
function sanitizeFormState(raw: Partial<FormState> | null | undefined): FormState {
  const base = { ...EMPTY, ...(raw ?? {}) };
  const media = Array.isArray(raw?.media)
    ? raw!.media!.filter(
        (m): m is ProductMedia =>
          Boolean(m) && typeof m === "object" && typeof m.url === "string"
      )
    : [];
  return {
    ...base,
    sizeOptions: Array.isArray(raw?.sizeOptions) ? raw!.sizeOptions! : [],
    lengthOptions: Array.isArray(raw?.lengthOptions) ? raw!.lengthOptions! : [],
    materialOptions: Array.isArray(raw?.materialOptions)
      ? raw!.materialOptions!
      : [],
    garmentMeasures: {
      ...emptyGarmentMeasures(),
      ...(raw?.garmentMeasures && typeof raw.garmentMeasures === "object"
        ? raw.garmentMeasures
        : {}),
    },
    media,
    season: normalizeProductSeason(base.season),
  };
}

export default function ProductForm({ productId }: Props) {
  const router = useRouter();
  const isEdit = Boolean(productId);
  const draftKey = productFormDraftKey(productId);

  const [form, setForm] = useState<FormState>(EMPTY);
  const [customLength, setCustomLength] = useState("");
  const [fabricSuggestions, setFabricSuggestions] = useState<string[]>([]);
  const [compositionSuggestions, setCompositionSuggestions] = useState<
    string[]
  >([]);
  const [liningSuggestions, setLiningSuggestions] = useState<string[]>([]);
  const [liningCompSuggestions, setLiningCompSuggestions] = useState<string[]>(
    []
  );
  const [insulationSuggestions, setInsulationSuggestions] = useState<string[]>(
    []
  );

  function reloadSuggestLists() {
    setFabricSuggestions(loadSuggestions("fabricName"));
    setCompositionSuggestions(loadSuggestions("composition"));
    setLiningSuggestions(loadSuggestions("lining"));
    setLiningCompSuggestions(loadSuggestions("liningComposition"));
    setInsulationSuggestions(loadSuggestions("insulation"));
  }

  function rememberField(kind: SuggestKind, value: string) {
    const next = rememberSuggestions(kind, [value]);
    if (kind === "fabricName") setFabricSuggestions(next);
    if (kind === "composition") setCompositionSuggestions(next);
    if (kind === "lining") setLiningSuggestions(next);
    if (kind === "liningComposition") setLiningCompSuggestions(next);
    if (kind === "insulation") setInsulationSuggestions(next);
  }
  const [loading, setLoading] = useState(isEdit);
  const [draftReady, setDraftReady] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [saving, setSaving] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [translating, setTranslating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [baseCategoryOptions, setBaseCategoryOptions] = useState<
    { value: string; label: string }[]
  >([]);
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [colorVariantIds, setColorVariantIds] = useState<string[]>([]);
  const [paletteSelection, setPaletteSelection] = useState<PaletteSelection>({
    ids: [],
    primaryId: null,
    labels: {},
  });
  const [lookProductIds, setLookProductIds] = useState<string[]>([]);
  const [eurManual, setEurManual] = useState(false);
  const [careCatalog, setCareCatalog] = useState<CareInstruction[]>(
    DEFAULT_CARE_INSTRUCTIONS
  );
  /** When true — do not overwrite description from a same-name catalog match. */
  const descManualRef = useRef(false);
  const [descAutofillHint, setDescAutofillHint] = useState<string | null>(null);

  const set = useCallback(
    <K extends keyof FormState>(key: K, value: FormState[K]) =>
      setForm((prev) => ({ ...prev, [key]: value })),
    []
  );

  const normalizeProductName = useCallback((name: string) => {
    return name
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }, []);

  const findSameNameProduct = useCallback(
    (nameUk: string): Product | null => {
      const needle = normalizeProductName(nameUk);
      if (!needle) return null;
      const matches = catalog.filter((p) => {
        if (productId && p.id === productId) return false;
        const n = normalizeProductName(p.name || "");
        return n === needle;
      });
      if (!matches.length) return null;
      // Prefer one that already has a description
      const withDesc = matches.find(
        (p) =>
          (p.description || p.longDescription || "").trim() ||
          (p.descriptionEn || p.longDescriptionEn || "").trim()
      );
      return withDesc || matches[0];
    },
    [catalog, normalizeProductName, productId]
  );

  const applyDescriptionFromNameMatch = useCallback(
    (nameUk: string, force = false) => {
      if (descManualRef.current && !force) return;
      const match = findSameNameProduct(nameUk);
      if (!match) {
        setDescAutofillHint(null);
        return;
      }
      const uk = (match.description || match.longDescription || "").trim();
      const en = (
        match.descriptionEn ||
        match.longDescriptionEn ||
        ""
      ).trim();
      if (!uk && !en) {
        setDescAutofillHint(null);
        return;
      }
      setForm((prev) => {
        if (descManualRef.current && !force) return prev;
        const nextUk = uk || prev.descriptionUk;
        const nextEn = en || prev.descriptionEn;
        if (
          nextUk === prev.descriptionUk &&
          nextEn === prev.descriptionEn
        ) {
          return prev;
        }
        return {
          ...prev,
          descriptionUk: nextUk,
          descriptionEn: nextEn,
        };
      });
      setDescAutofillHint(
        `Опис підтягнуто з товару «${match.name}» — можна змінити або залишити.`
      );
    },
    [findSameNameProduct]
  );

  const reloadCatalog = useCallback(async () => {
    try {
      const productsRes = await fetch("/api/admin/products", {
        credentials: "include",
        cache: "no-store",
      });
      if (!productsRes.ok) return;
      const data = (await productsRes.json()) as Product[];
      if (Array.isArray(data)) setCatalog(data);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [catsRes, productsRes] = await Promise.all([
          fetch("/api/admin/categories", {
            credentials: "include",
            cache: "no-store",
          }),
          fetch("/api/admin/products", {
            credentials: "include",
            cache: "no-store",
          }),
        ]);
        if (catsRes.ok) {
          const data = (await catsRes.json()) as Category[];
          if (!cancelled && Array.isArray(data)) {
            setBaseCategoryOptions(
              data
                .filter((c) => c.kind === "category")
                .map((c) => ({ value: c.id, label: c.label.uk }))
                .sort((a, b) =>
                  a.label.localeCompare(b.label, "uk", { sensitivity: "base" })
                )
            );
          }
        }
        if (productsRes.ok) {
          const data = (await productsRes.json()) as Product[];
          if (!cancelled && Array.isArray(data)) setCatalog(data);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    reloadSuggestLists();
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/care-instructions", {
          credentials: "include",
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = (await res.json()) as { items?: CareInstruction[] };
        if (!cancelled && Array.isArray(json.items) && json.items.length) {
          setCareCatalog(json.items);
        }
      } catch {
        /* keep defaults */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!catalog.length) return;
    rememberFromCatalog(catalog);
    reloadSuggestLists();
  }, [catalog]);

  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    (async () => {
      try {
        const [res, productsRes] = await Promise.all([
          fetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
            credentials: "include",
            cache: "no-store",
          }),
          fetch("/api/admin/products", {
            credentials: "include",
            cache: "no-store",
          }),
        ]);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const p = (await res.json()) as Product;
        if (cancelled) return;
        let allProducts: Product[] = [];
        if (productsRes.ok) {
          const list = (await productsRes.json()) as Product[];
          if (Array.isArray(list)) allProducts = list;
        }
        if (!cancelled && allProducts.length) setCatalog(allProducts);
        const serverColorSiblingIds = p.colorGroup
          ? allProducts
              .filter(
                (x) => x.colorGroup === p.colorGroup && x.id !== productId
              )
              .map((x) => x.id)
          : [];
        setColorVariantIds(serverColorSiblingIds);
        const media: ProductMedia[] =
          p.media?.length
            ? p.media
            : (p.images || []).map((url) => ({ url, type: "image" as const }));
        setForm({
          nameUk: p.name ?? "",
          nameEn: p.nameEn ?? "",
          id: p.id,
          priceUah: String(p.priceNum ?? ""),
          priceEur:
            p.priceEur != null
              ? String(p.priceEur)
              : p.priceNum
                ? String(Math.max(1, Math.round(p.priceNum / UAH_PER_EUR)))
                : "",
          priceUsd:
            p.priceUsd != null && p.priceUsd > 0 ? String(p.priceUsd) : "",
          compareAtUah:
            p.compareAtPriceNum != null ? String(p.compareAtPriceNum) : "",
          category: p.category ?? "",
          fabricName:
            p.fabricName?.trim() ||
            (Array.isArray(p.materialOptions) && p.materialOptions[0]) ||
            "",
          material: p.material ?? "",
          lining: p.lining ?? "",
          liningComposition: p.liningComposition ?? "",
          insulation: p.insulation ?? "",
          photoSize: p.photoSize ?? "",
          modelParams: p.modelParams ?? "",
          garmentMeasures: garmentMeasuresToAdminForm(p.garmentMeasures),
          careId: p.careId ?? null,
          sizeOptions: Array.isArray(p.sizeOptions)
            ? p.sizeOptions.map(normalizeBrandSize)
            : [],
          lengthOptions: Array.isArray(p.lengthOptions) ? p.lengthOptions : [],
          materialOptions: Array.isArray(p.materialOptions)
            ? p.materialOptions
            : [],
          descriptionUk:
            (p.description || p.longDescription || "").trim() || "",
          descriptionEn:
            (p.descriptionEn || p.longDescriptionEn || "").trim() || "",
          sortOrder:
            p.sortOrder != null ? String(p.sortOrder) : "0",
          inStock: p.inStock !== false,
          madeToOrder: Boolean(p.madeToOrder),
          season: normalizeProductSeason(p.season),
          isDraft: p.isVisible === false,
          isNew: p.isNew !== false,
          isPopular: Boolean(p.isPopular),
          isSale: Boolean(p.isSale),
          media,
        });
        setEurManual(p.priceEur != null);
        const palette = productPaletteSelection(p);
        setPaletteSelection(
          normalizePaletteSelection({
            ...palette,
            labels: productPaletteLabels(p),
          })
        );
        setLookProductIds(
          Array.isArray(p.lookProductIds) ? p.lookProductIds : []
        );

        const draft = readAdminFormDraft<ProductFormDraft>(draftKey);
        if (draft?.form) {
          setForm(sanitizeFormState(draft.form));
          if (draft.paletteSelection) {
            const merged = normalizePaletteSelection(draft.paletteSelection);
            const legacyColor = (
              draft.form as { colorLabel?: string }
            ).colorLabel?.trim();
            if (legacyColor && merged.primaryId) {
              merged.labels[merged.primaryId] = legacyColor;
            }
            setPaletteSelection(merged);
          }
          // Never let an empty local draft wipe server colour-group links
          // (e.g. after «копія як інший колір» outside this form).
          if (Array.isArray(draft.colorVariantIds)) {
            if (draft.colorVariantIds.length > 0) {
              setColorVariantIds(
                Array.from(
                  new Set([
                    ...serverColorSiblingIds,
                    ...draft.colorVariantIds,
                  ])
                )
              );
            } else if (serverColorSiblingIds.length === 0) {
              setColorVariantIds([]);
            }
          }
          if (Array.isArray(draft.lookProductIds)) {
            setLookProductIds(draft.lookProductIds);
          }
          if (!cancelled) setDraftRestored(true);
        }
      } catch (e) {
        console.error(e);
        if (!cancelled) setError("Не вдалося завантажити товар");
      } finally {
        if (!cancelled) {
          setLoading(false);
          setDraftReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [productId, draftKey]);

  // New product: restore local draft (incl. media) after accidental leave.
  useEffect(() => {
    if (isEdit) return;
    const draft = readAdminFormDraft<ProductFormDraft>(draftKey);
    if (draft?.form) {
      setForm(sanitizeFormState(draft.form));
      if (draft.paletteSelection) {
        const merged = normalizePaletteSelection(draft.paletteSelection);
        const legacyColor = (draft.form as { colorLabel?: string }).colorLabel?.trim();
        if (legacyColor && merged.primaryId) {
          merged.labels[merged.primaryId] = legacyColor;
        }
        setPaletteSelection(merged);
      }
      if (Array.isArray(draft.colorVariantIds)) {
        setColorVariantIds(draft.colorVariantIds);
      }
      if (Array.isArray(draft.lookProductIds)) {
        setLookProductIds(draft.lookProductIds);
      }
      setDraftRestored(true);
    }
    setDraftReady(true);
  }, [draftKey, isEdit]);

  // Autosave local draft (create + edit), including media gallery.
  useEffect(() => {
    if (!draftReady || loading || saving) return;
    writeAdminFormDraft(draftKey, {
      form,
      paletteSelection,
      colorVariantIds,
      lookProductIds,
    } satisfies ProductFormDraft);
  }, [
    draftReady,
    loading,
    saving,
    draftKey,
    form,
    paletteSelection,
    colorVariantIds,
    lookProductIds,
  ]);

  // Auto EUR from UAH unless manually overridden
  useEffect(() => {
    if (eurManual) return;
    const uah = parsePriceInput(form.priceUah);
    if (uah == null || uah <= 0) return;
    setForm((prev) => ({
      ...prev,
      priceEur: String(Math.max(1, Math.round(uah / UAH_PER_EUR))),
    }));
  }, [form.priceUah, eurManual]);

  const categoryOptions = React.useMemo(() => {
    if (
      form.category &&
      !baseCategoryOptions.some((o) => o.value === form.category)
    ) {
      return [
        ...baseCategoryOptions,
        { value: form.category, label: form.category },
      ];
    }
    return baseCategoryOptions;
  }, [form.category, baseCategoryOptions]);

  const runTranslate = async (
    key: string,
    text: string,
    from: "uk" | "en",
    to: "uk" | "en",
    apply: (t: string) => void
  ) => {
    if (!text.trim()) return;
    setTranslating(key);
    try {
      apply(await translateText(text, from, to));
    } catch {
      setError("Не вдалося перекласти — спробуйте ще раз");
    } finally {
      setTranslating(null);
    }
  };

  const toggleOption = (
    key: "sizeOptions" | "lengthOptions" | "materialOptions",
    value: string
  ) =>
    setForm((prev) => {
      if (key === "sizeOptions") {
        if (prev.sizeOptions.includes(value)) {
          return {
            ...prev,
            sizeOptions: prev.sizeOptions.filter((s) => s !== value),
          };
        }
        // Free-form size (bag / shopper) drops clothing presets automatically.
        if (!isBrandGridSize(value)) {
          return {
            ...prev,
            sizeOptions: preferCustomSizes(prev.sizeOptions, [value]),
          };
        }
        return { ...prev, sizeOptions: [...prev.sizeOptions, value] };
      }
      return {
        ...prev,
        [key]: prev[key].includes(value)
          ? prev[key].filter((s) => s !== value)
          : [...prev[key], value],
      };
    });

  const addCustomParts = (
    key: "sizeOptions" | "lengthOptions" | "materialOptions",
    raw: string,
    clear: () => void
  ) => {
    const parts = raw
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) return;
    setForm((prev) => ({
      ...prev,
      [key]: Array.from(new Set([...prev[key], ...parts])),
    }));
    clear();
  };

  async function saveProduct(opts?: { asDraft?: boolean }) {
    setError(null);
    const asDraft = opts?.asDraft ?? form.isDraft;

    if (!form.nameUk.trim()) {
      setError("Вкажіть назву (UK)");
      return;
    }

    const priceNum = parsePriceInput(form.priceUah) ?? NaN;
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      setError("Вкажіть коректну ціну в грн");
      return;
    }

    // Drafts: name is enough. Publish: fabric, composition, color, price, category.
    if (!asDraft) {
      if (!form.fabricName.trim()) {
        setError("Щоб опублікувати, вкажіть основну тканину");
        return;
      }
      if (!form.material.trim()) {
        setError("Щоб опублікувати, вкажіть склад основної тканини");
        return;
      }
      if (priceNum <= 0) {
        setError("Щоб опублікувати, вкажіть ціну більше 0");
        return;
      }
      if (!form.category.trim()) {
        setError("Щоб опублікувати, оберіть категорію");
        return;
      }
      if (!paletteSelection.ids.length || !paletteSelection.primaryId) {
        setError("Щоб опублікувати, оберіть хоча б один колір з палітри");
        return;
      }
    }

    const primaryColor = paletteSelection.primaryId
      ? getPaletteColor(paletteSelection.primaryId)
      : null;
    if (!asDraft && !primaryColor) {
      setError("Оберіть коректний колір з палітри");
      return;
    }

    const priceEurRaw = form.priceEur.trim();
    const priceEur =
      priceEurRaw === "" ? null : parsePriceInput(priceEurRaw);
    if (priceEurRaw && priceEur == null) {
      setError("Некоректна ціна в €");
      return;
    }
    const priceUsdRaw = form.priceUsd.trim();
    const priceUsd =
      priceUsdRaw === "" ? null : parsePriceInput(priceUsdRaw);
    if (priceUsdRaw && priceUsd == null) {
      setError("Некоректна ціна в $");
      return;
    }
    const compareRaw = form.compareAtUah.trim();
    const compareAt =
      compareRaw === "" ? null : parsePriceInput(compareRaw);
    if (compareRaw && compareAt == null) {
      setError("Некоректна стара ціна");
      return;
    }

    setSaving(true);

    // Auto-fill EN if empty
    let nameEn = form.nameEn.trim();
    let descriptionEn = form.descriptionEn.trim();
    try {
      if (!nameEn && form.nameUk.trim()) {
        nameEn = await translateText(form.nameUk, "uk", "en");
      }
      if (!descriptionEn && form.descriptionUk.trim()) {
        descriptionEn = await translateText(form.descriptionUk, "uk", "en");
      }
    } catch {
      /* keep empty EN */
    }

    rememberFabricNames(form.materialOptions);
    if (form.fabricName.trim()) {
      rememberFabricNames([form.fabricName.trim()]);
    }
    if (form.material.trim()) {
      rememberCompositions([form.material.trim()]);
    }

    const descriptionUk = form.descriptionUk.trim();
    const images = form.media
      .filter((m) => m.type === "image")
      .map((m) => m.url);
    const payload: Record<string, unknown> = {
      name: form.nameUk.trim(),
      nameEn,
      priceNum,
      priceEur: priceEur != null && priceEur > 0 ? priceEur : null,
      priceUsd: priceUsd != null && priceUsd > 0 ? priceUsd : null,
      compareAtPriceNum:
        compareAt != null && compareAt > 0 ? compareAt : null,
      category: form.category,
      color: (() => {
        const pid = paletteSelection.primaryId;
        if (!pid) return primaryColor?.label ?? "";
        return (
          paletteSelection.labels[pid]?.trim() || primaryColor?.label || ""
        );
      })(),
      colorHex: primaryColor?.hex ?? "",
      fabricName: form.fabricName.trim(),
      material: form.material.trim(),
      lining: form.lining.trim() || null,
      liningComposition: form.liningComposition.trim() || null,
      insulation: form.insulation.trim() || null,
      photoSize: form.photoSize.trim(),
      modelParams: form.modelParams.trim(),
      garmentMeasures: garmentMeasuresFromAdminForm(form.garmentMeasures),
      careId: form.careId,
      sizeOptions: form.sizeOptions.map(normalizeBrandSize),
      lengthOptions: form.lengthOptions,
      materialOptions: form.fabricName.trim()
        ? Array.from(
            new Set([form.fabricName.trim(), ...form.materialOptions])
          )
        : form.materialOptions,
      description: descriptionUk,
      descriptionEn,
      // Keep legacy long_* columns in sync — one description for the shop.
      longDescription: descriptionUk,
      longDescriptionEn: descriptionEn,
      shortDescription: null,
      sortOrder: (() => {
        const n = Number(form.sortOrder);
        return Number.isFinite(n) ? Math.max(0, Math.round(n)) : undefined;
      })(),
      inStock: form.inStock,
      madeToOrder: form.madeToOrder,
      season: form.season,
      isVisible: !asDraft,
      isNew: form.isNew,
      isPopular: form.isPopular,
      isSale: form.isSale || (compareAt != null && compareAt > priceNum),
      images,
      media: form.media,
      colorVariantIds,
      lookProductIds,
      swatches: swatchesFromPaletteIds(
        paletteSelection.ids,
        images[0] || "",
        paletteSelection.labels
      ),
    };

    try {
      const res = await fetch(
        isEdit
          ? `/api/admin/products/${encodeURIComponent(productId as string)}`
          : "/api/admin/products",
        {
          method: isEdit ? "PUT" : "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          data?.error === "name_required"
            ? "Вкажіть назву товару"
            : `HTTP ${res.status}`
        );
      }
      set("isDraft", asDraft);
      clearAdminFormDraft(draftKey);
      setDraftRestored(false);
      rememberFromProduct({
        fabricName: form.fabricName.trim(),
        material: form.material.trim(),
        materialOptions: form.materialOptions,
        lining: form.lining.trim(),
        liningComposition: form.liningComposition.trim(),
        insulation: form.insulation.trim(),
        photoSize: form.photoSize.trim(),
        modelParams: form.modelParams.trim(),
      });
      reloadSuggestLists();
      clearCachedData(CACHE_KEYS.PRODUCTS);
      try {
        sessionStorage.setItem(
          "admin_products_flash",
          asDraft ? "Чернетку збережено" : "Товар збережено"
        );
      } catch {
        /* ignore */
      }
      router.push(getAdminProductsListHref());
      router.refresh();
    } catch (err) {
      console.error(err);
      setError(
        err instanceof Error && !err.message.startsWith("HTTP")
          ? err.message
          : "Не вдалося зберегти товар"
      );
      setSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await saveProduct();
  }

  async function translateAllUkToEn() {
    setTranslating("all");
    setError(null);
    try {
      const next: Partial<FormState> = {};
      if (form.nameUk.trim()) {
        next.nameEn = await translateText(form.nameUk, "uk", "en");
      }
      if (form.descriptionUk.trim()) {
        next.descriptionEn = await translateText(
          form.descriptionUk,
          "uk",
          "en"
        );
      }
      if (Object.keys(next).length) {
        setForm((prev) => ({ ...prev, ...next }));
      }
    } catch {
      setError("Не вдалося перекласти — спробуйте ще раз");
    } finally {
      setTranslating(null);
    }
  }

  async function handleDuplicate() {
    if (!productId) return;
    const asColorway = window.confirm(
      "Звʼязати копію як інший колір цієї моделі?\n\nOK — так (колір + фото далі). Скасувати — просто копія."
    );
    setDuplicating(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/products/${encodeURIComponent(productId)}/duplicate`,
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
            body: JSON.stringify({ colorVariantIds: [productId] }),
          }
        );
        if (!linkRes.ok) {
          throw new Error(`link HTTP ${linkRes.status}`);
        }
      }
      router.push(
        `/admin/products/${encodeURIComponent(copy.id)}/edit${
          asColorway ? "#section-color" : ""
        }`
      );
      router.refresh();
    } catch (e) {
      console.error(e);
      setError("Не вдалося скопіювати товар");
    } finally {
      setDuplicating(false);
    }
  }

  if (loading) {
    return (
      <div className="admin-panel px-5 py-8 text-sm text-gray-500">
        Завантаження…
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="admin-form-stack admin-product-form"
      data-tour="tour-product-form"
    >
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      {draftRestored ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200/80 bg-amber-50/90 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-100">
          <span>
            Відновлено незавершене редагування (поля й медіа з моменту виходу).
          </span>
          <button
            type="button"
            className="admin-btn-ghost !h-8 !text-xs"
            onClick={() => {
              clearAdminFormDraft(draftKey);
              setDraftRestored(false);
              if (!isEdit) {
                setForm(EMPTY);
                setPaletteSelection({
                  ids: [],
                  primaryId: null,
                  labels: {},
                });
                setColorVariantIds([]);
                setLookProductIds([]);
              } else {
                window.location.reload();
              }
            }}
          >
            Скинути чернетку
          </button>
        </div>
      ) : null}

      <div
        className={`admin-publish-bar ${form.isDraft ? "is-draft" : "is-live"}`}
      >
        <div className="admin-publish-bar-main">
          <div
            className="admin-publish-switch"
            role="group"
            aria-label="Статус публікації"
          >
            <button
              type="button"
              className={`admin-publish-switch-btn ${form.isDraft ? "is-active" : ""}`}
              onClick={() => set("isDraft", true)}
              aria-pressed={form.isDraft}
            >
              Чернетка
            </button>
            <button
              type="button"
              className={`admin-publish-switch-btn ${!form.isDraft ? "is-active is-live" : ""}`}
              onClick={() => set("isDraft", false)}
              aria-pressed={!form.isDraft}
            >
              На сайті
            </button>
          </div>
          <p className="admin-publish-hint">
            {form.isDraft
              ? "Приховано з магазину — зручно, коли фото й ціну заповнюють різні люди."
              : "Товар видно в каталозі після збереження."}
          </p>
        </div>
        {isEdit ? (
          <button
            type="button"
            onClick={() => void handleDuplicate()}
            disabled={duplicating || saving}
            className="admin-btn-ghost shrink-0 !h-9"
          >
            {duplicating ? "Копіювання…" : "Копія"}
          </button>
        ) : null}
      </div>

      <AdminSectionNav sections={[...PRODUCT_FORM_SECTIONS]} />

      <ComponentCard
        title="Назва"
        sectionId="section-name"
        actions={
          <button
            type="button"
            className="admin-btn-mint !h-8 !text-xs"
            disabled={translating === "all" || !form.nameUk.trim()}
            onClick={() => void translateAllUkToEn()}
          >
            {translating === "all" ? "Переклад…" : "Перекласти все UK→EN"}
          </button>
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <Label htmlFor="nameUk">Українською *</Label>
            <Input
              id="nameUk"
              value={form.nameUk}
              onChange={(e) => {
                const value = e.target.value;
                set("nameUk", value);
                // Autofill description from an earlier product with the same name
                applyDescriptionFromNameMatch(value);
              }}
              placeholder="Сукня з сітки"
            />
            <p className="mt-1.5 text-xs text-gray-400">
              URL: /product/
              <code>
                {isEdit && form.id
                  ? form.id
                  : slugifyId(form.nameUk.trim() || "new-product")}
              </code>
            </p>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <Label htmlFor="nameEn">English</Label>
              <TranslateBtn
                busy={translating === "name-en"}
                onClick={() =>
                  void runTranslate(
                    "name-en",
                    form.nameUk,
                    "uk",
                    "en",
                    (t) => set("nameEn", t)
                  )
                }
              />
            </div>
            <Input
              id="nameEn"
              value={form.nameEn}
              onChange={(e) => set("nameEn", e.target.value)}
              placeholder="Mesh dress"
            />
          </div>
        </div>
      </ComponentCard>

      <ComponentCard title="Ціна" sectionId="section-price">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="priceUah">Ціна, ₴ *</Label>
            <Input
              id="priceUah"
              type="number"
              min="0"
              step={1}
              value={form.priceUah}
              onChange={(e) => set("priceUah", e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="compareAt">Стара ціна, ₴ (знижка)</Label>
            <Input
              id="compareAt"
              type="number"
              min="0"
              step={1}
              value={form.compareAtUah}
              onChange={(e) => {
                set("compareAtUah", e.target.value);
                if (e.target.value.trim()) set("isSale", true);
              }}
              placeholder="Необовʼязково"
            />
          </div>
        </div>
        <details className="admin-details">
          <summary>
            Інші валюти
            {form.priceEur || form.priceUsd ? " · задано" : ` · € авто ~${UAH_PER_EUR} ₴`}
          </summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="priceEur">Ціна, €</Label>
              <Input
                id="priceEur"
                type="number"
                min="0"
                step={1}
                value={form.priceEur}
                onChange={(e) => {
                  setEurManual(true);
                  set("priceEur", e.target.value);
                }}
              />
              <p className="mt-1 text-xs text-gray-400">
                {eurManual
                  ? "Вказано вручну"
                  : `Авто з курсу ~${UAH_PER_EUR} ₴/€`}
              </p>
            </div>
            <div>
              <Label htmlFor="priceUsd">Ціна, $</Label>
              <Input
                id="priceUsd"
                type="number"
                min="0"
                step={1}
                value={form.priceUsd}
                onChange={(e) => set("priceUsd", e.target.value)}
                placeholder="Необовʼязково"
              />
            </div>
          </div>
        </details>
      </ComponentCard>

      <ComponentCard title="Категорія та наявність" sectionId="section-category">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-4">
            <div>
              <Label>Категорія</Label>
              <Select
                options={categoryOptions}
                placeholder="Оберіть категорію"
                value={form.category}
                onChange={(v) => {
                  setForm((prev) => ({
                    ...prev,
                    category: v,
                  }));
                }}
              />
            </div>
            <div>
              <Label htmlFor="sortOrder">Пріоритет у каталозі</Label>
              <Input
                id="sortOrder"
                type="number"
                min="0"
                step={1}
                value={form.sortOrder}
                onChange={(e) => set("sortOrder", e.target.value)}
                placeholder={isEdit ? "0" : "Авто (в кінець)"}
              />
            </div>
          </div>
          <div className="flex flex-col gap-3 md:pt-1">
            <div className="admin-toggle-row">
              <ToggleSwitch
                label="В наявності"
                enabled={form.inStock}
                setEnabled={(v) => {
                  if (v) {
                    setForm((prev) => ({
                      ...prev,
                      inStock: true,
                      madeToOrder: false,
                    }));
                  } else {
                    set("inStock", false);
                  }
                }}
              />
              <ToggleSwitch
                label="Зшиємо за 14 днів"
                enabled={form.madeToOrder}
                setEnabled={(v) => {
                  if (v) {
                    setForm((prev) => ({
                      ...prev,
                      madeToOrder: true,
                      inStock: false,
                      sizeOptions:
                        prev.sizeOptions.length > 0
                          ? prev.sizeOptions
                          : [...MADE_TO_ORDER_SIZE_GRID],
                    }));
                  } else {
                    set("madeToOrder", false);
                  }
                }}
              />
            </div>
            <div className="admin-toggle-row">
              <ToggleSwitch
                label="Найновіше"
                enabled={form.isNew}
                setEnabled={(v) => set("isNew", v)}
              />
              <ToggleSwitch
                label="Sale"
                enabled={form.isSale}
                setEnabled={(v) => set("isSale", v)}
              />
              <ToggleSwitch
                label="Популярні"
                enabled={form.isPopular}
                setEnabled={(v) => set("isPopular", v)}
              />
            </div>
            <p className="text-[12px] leading-snug text-gray-500 dark:text-gray-400">
              «Найновіше» увімкнено за замовчуванням — товар потрапляє в
              колекцію «найновіше» в каталозі.
            </p>
            <div className="admin-toggle-row">
              <ToggleSwitch
                label="Літо"
                enabled={form.season === "summer"}
                setEnabled={(v) =>
                  setForm((prev) => ({
                    ...prev,
                    season: v ? "summer" : null,
                  }))
                }
              />
              <ToggleSwitch
                label="Зима"
                enabled={form.season === "winter"}
                setEnabled={(v) =>
                  setForm((prev) => ({
                    ...prev,
                    season: v ? "winter" : null,
                  }))
                }
              />
            </div>
          </div>
        </div>
      </ComponentCard>

      {/* Color */}
      <ComponentCard title="Колір" sectionId="section-color">
        <ColorPalettePicker
          selection={paletteSelection}
          onChange={(next) => setPaletteSelection(prunePaletteSelection(next))}
        />
      </ComponentCard>

      <ComponentCard
        title="Розмірний ряд"
        sectionId="section-sizes"
        desc="Один список для картки та фільтрів. Параметри моделі на фото — у «Модель і заміри»."
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-[#B7E1DF]/50 bg-[#B7E1DF]/8 px-3 py-3 dark:border-[#B7E1DF]/20 dark:bg-[#B7E1DF]/5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-300">
                На картці товару
                {form.sizeOptions.length > 0
                  ? ` · ${form.sizeOptions.length}`
                  : ""}
              </p>
              {form.sizeOptions.length > 0 ? (
                <button
                  type="button"
                  className="admin-btn-ghost !h-7 !px-2 !text-[11px]"
                  onClick={() => set("sizeOptions", [])}
                >
                  Очистити все
                </button>
              ) : null}
            </div>
            {form.sizeOptions.length === 0 ? (
              <p className="mt-2 text-[13px] leading-snug text-gray-600 dark:text-gray-400">
                Поки порожньо. Оберіть кнопки нижче або введіть свій розмір —
                усі з’являться тільки тут, без другого списку.
              </p>
            ) : (
              <ul
                className="mt-2 flex flex-wrap gap-1.5 sm:gap-2"
                aria-label="Обрані розміри для сайту"
              >
                {form.sizeOptions.map((value) => (
                  <li key={value}>
                    <button
                      type="button"
                      onClick={() => toggleOption("sizeOptions", value)}
                      className="admin-chip admin-chip-active inline-flex items-center gap-1 !pr-2"
                      title="Прибрати з картки"
                    >
                      <span>{value}</span>
                      <span aria-hidden className="text-[11px] opacity-60">
                        ×
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">
              Додати зі стандартного списку
            </p>
            <p className="text-[12px] leading-snug text-gray-500 dark:text-gray-400">
              Клік додає або прибирає розмір у блоці «На картці товару» вище.
            </p>
            <button
              type="button"
              className="admin-btn-secondary !h-8 !text-xs"
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  sizeOptions: [...ADMIN_SIZE_PRESETS],
                }))
              }
            >
              Обрати всі стандартні
            </button>
            <div className="flex flex-wrap gap-1.5 sm:gap-2">
              {ADMIN_SIZE_PRESETS.map((value) => {
                const onCard = form.sizeOptions.includes(value);
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => toggleOption("sizeOptions", value)}
                    className={`admin-chip ${onCard ? "opacity-45" : ""}`}
                    aria-pressed={onCard}
                    title={
                      onCard
                        ? "Вже на картці — клік, щоб прибрати"
                        : "Додати на картку"
                    }
                  >
                    {value}
                  </button>
                );
              })}
            </div>
          </div>

          <AdminChipField
            hideRail
            label="Свій розмір (не зі списку)"
            hint="Свій розмір (big, one size…) сам прибере стандартний ряд одягу з картки."
            placeholderChip="напр. big"
            bulkPlaceholder="big, medium"
            suggestions={[]}
            selected={form.sizeOptions}
            typeahead={suggestBrandSizes}
            normalizeValue={normalizeBrandSize}
            onToggle={(value) =>
              toggleOption("sizeOptions", normalizeBrandSize(value))
            }
            onBulkAdd={(values) => {
              setForm((prev) => ({
                ...prev,
                sizeOptions: preferCustomSizes(
                  prev.sizeOptions,
                  values.map(normalizeBrandSize)
                ),
              }));
            }}
          />
        </div>
      </ComponentCard>

      <ComponentCard title="Тканина" sectionId="section-material">
        <div className="space-y-5">
          <div>
            <Label htmlFor="fabricName">Основна тканина *</Label>
            <Input
              id="fabricName"
              value={form.fabricName}
              onChange={(e) => set("fabricName", e.target.value)}
              placeholder="напр. сітка, шовк, креп"
            />
            <AdminSuggestRail
              suggestions={fabricSuggestions}
              value={form.fabricName}
              onSelect={(v) => set("fabricName", v)}
              onRemember={(v) => rememberField("fabricName", v)}
              addPlaceholder="Нова тканина в список"
            />
          </div>
          <div>
            <Label htmlFor="material">Склад *</Label>
            <Input
              id="material"
              value={form.material}
              onChange={(e) => set("material", e.target.value)}
              placeholder="100% поліестер / 95% бавовна, 5% еластан"
            />
            <AdminSuggestRail
              suggestions={compositionSuggestions}
              value={form.material}
              onSelect={(v) => set("material", v)}
              onRemember={(v) => rememberField("composition", v)}
              addPlaceholder="Новий склад у список"
            />
          </div>
          <details className="admin-details">
            <summary>
              Підклад / утеплювач
              {form.lining || form.insulation ? " · заповнено" : ""}
            </summary>
            <div className="mt-4 space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <Label htmlFor="lining">Підклад</Label>
                  <Input
                    id="lining"
                    value={form.lining}
                    onChange={(e) => set("lining", e.target.value)}
                    placeholder="якщо немає — залиште порожнім"
                  />
                  <AdminSuggestRail
                    suggestions={liningSuggestions}
                    value={form.lining}
                    onSelect={(v) => set("lining", v)}
                    onRemember={(v) => rememberField("lining", v)}
                    addPlaceholder="Новий підклад у список"
                  />
                </div>
                <div>
                  <Label htmlFor="liningComposition">Склад підкладки</Label>
                  <Input
                    id="liningComposition"
                    value={form.liningComposition}
                    onChange={(e) => set("liningComposition", e.target.value)}
                    placeholder="напр. 100% віскоза"
                  />
                  <AdminSuggestRail
                    suggestions={liningCompSuggestions}
                    value={form.liningComposition}
                    onSelect={(v) => set("liningComposition", v)}
                    onRemember={(v) => rememberField("liningComposition", v)}
                    addPlaceholder="Новий склад підкладки"
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="insulation">Утеплювач</Label>
                <Input
                  id="insulation"
                  value={form.insulation}
                  onChange={(e) => set("insulation", e.target.value)}
                  placeholder="якщо немає — залиште порожнім"
                />
                <AdminSuggestRail
                  suggestions={insulationSuggestions}
                  value={form.insulation}
                  onSelect={(v) => set("insulation", v)}
                  onRemember={(v) => rememberField("insulation", v)}
                  addPlaceholder="Новий утеплювач у список"
                />
              </div>
            </div>
          </details>
        </div>
      </ComponentCard>

      <ComponentCard title="Опис" sectionId="section-description">
        {descAutofillHint ? (
          <p className="mb-2 text-[12px] text-emerald-700 dark:text-emerald-400">
            {descAutofillHint}
          </p>
        ) : null}
        <div>
          <Label>Українською</Label>
          <TextArea
            rows={5}
            value={form.descriptionUk}
            onChange={(v) => {
              descManualRef.current = true;
              setDescAutofillHint(null);
              set("descriptionUk", v);
            }}
            placeholder="Опис товару — або підтягнеться з товару з такою ж назвою"
          />
        </div>
        <details className="admin-details">
          <summary>
            English {form.descriptionEn.trim() ? "· заповнено" : ""}
          </summary>
          <div className="mt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label>English</Label>
              <TranslateBtn
                busy={translating === "desc-en"}
                onClick={() =>
                  void runTranslate(
                    "desc-en",
                    form.descriptionUk,
                    "uk",
                    "en",
                    (t) => set("descriptionEn", t)
                  )
                }
              />
            </div>
            <TextArea
              rows={5}
              value={form.descriptionEn}
              onChange={(v) => {
                descManualRef.current = true;
                setDescAutofillHint(null);
                set("descriptionEn", v);
              }}
              placeholder="Product description"
            />
          </div>
        </details>
      </ComponentCard>

      <ComponentCard title="Медіа" sectionId="section-media">
        <ProductMediaManager
          media={form.media}
          onChange={(media) => set("media", media)}
        />
      </ComponentCard>

      <ComponentCard title="Довжина" sectionId="section-length">
        <div className="flex flex-wrap gap-2">
          {Array.from(
            new Set([...PRESET_LENGTHS, ...form.lengthOptions])
          ).map((value) => {
            const active = form.lengthOptions.includes(value);
            return (
              <button
                key={value}
                type="button"
                onClick={() => toggleOption("lengthOptions", value)}
                className={`admin-chip ${active ? "admin-chip-active" : ""}`}
              >
                {value === "Midi" ? "Middle" : value}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex max-w-md items-center gap-2">
          <Input
            value={customLength}
            onChange={(e) => setCustomLength(e.target.value)}
            placeholder="Своя довжина, напр. 7/8"
          />
          <button
            type="button"
            onClick={() =>
              addCustomParts("lengthOptions", customLength, () =>
                setCustomLength("")
              )
            }
            className="admin-btn-secondary shrink-0"
          >
            Додати
          </button>
        </div>
      </ComponentCard>

      <ComponentCard
        title="Модель і заміри"
        sectionId="section-model"
        desc="Що на фото + пресети для себе в адмінці"
      >
        <ModelPresetPicker
          photoSize={form.photoSize}
          modelParams={form.modelParams}
          onChange={({ photoSize, modelParams }) =>
            setForm((prev) => ({ ...prev, photoSize, modelParams }))
          }
        />
        <details className="admin-details">
          <summary>Фактичні заміри виробу</summary>
          <div className="mt-3 space-y-3">
            <p className="text-[12px] text-gray-500">
              Порожні поля на сайті не показуються. Для обʼєму грудей, талії
              та стегон вводьте половинний замір — на сайті автоматично
              показується подвоєне значення (60 → 120).
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {GARMENT_MEASURE_FIELDS.map((field) => (
                <div key={field.key}>
                  <Label htmlFor={`gm-${field.key}`}>
                    {field.label}
                    {(GARMENT_DOUBLE_KEYS as readonly string[]).includes(
                      field.key
                    )
                      ? " (÷2 у полі, ×2 на сайті)"
                      : ""}
                  </Label>
                  <Input
                    id={`gm-${field.key}`}
                    value={form.garmentMeasures[field.key]}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        garmentMeasures: {
                          ...prev.garmentMeasures,
                          [field.key]: e.target.value,
                        },
                      }))
                    }
                    placeholder="см"
                  />
                </div>
              ))}
            </div>
          </div>
        </details>
      </ComponentCard>

      <ComponentCard
        title="Догляд"
        sectionId="section-care"
        desc="Оберіть один з чотирьох варіантів — на картці товару розгорнеться відповідний текст. Фото й тексти редагуються в Сайт → Догляд."
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {careCatalog.map((care) => {
            const active = form.careId === care.id;
            return (
              <button
                key={care.id}
                type="button"
                className={`overflow-hidden border text-left transition${
                  active
                    ? " border-gray-900 ring-1 ring-gray-900"
                    : " border-gray-200 hover:border-gray-400"
                }`}
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    careId: prev.careId === care.id ? null : care.id,
                  }))
                }
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={care.image}
                  alt=""
                  className="aspect-[3/4] w-full object-cover bg-gray-50"
                />
                <span className="block px-2 py-2 text-[12px] lowercase text-gray-700">
                  {care.label.uk}
                </span>
              </button>
            );
          })}
        </div>
      </ComponentCard>

      <ComponentCard
        title="Інші кольори моделі"
        sectionId="section-links"
        desc="Окремі товари-копії цієї моделі"
      >
        <ProductRelationPicker
          kind="color-siblings"
          label="Звʼязані кольори"
          catalog={catalog}
          excludeId={productId}
          currentProductName={form.nameUk}
          selectedIds={colorVariantIds}
          onChange={setColorVariantIds}
          emptyHint="Пошуком додайте копії цієї моделі"
          onRefreshCatalog={reloadCatalog}
        />
      </ComponentCard>

      <ComponentCard
        title="Лук"
        sectionId="section-look"
        desc="Товари «також у цьому луці» на сторінці"
      >
        {!isEdit ? (
          <p className="rounded-lg border border-amber-200/80 bg-amber-50/90 px-3 py-2.5 text-[12px] leading-snug text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            Спочатку збережіть товар — тоді можна додати лук.
          </p>
        ) : null}
        <ProductRelationPicker
          kind="look"
          label="Товари в луці"
          catalog={catalog}
          excludeId={productId}
          currentProductName={form.nameUk}
          selectedIds={lookProductIds}
          onChange={setLookProductIds}
          emptyHint="Додайте 2–4 товари з каталогу"
          onRefreshCatalog={reloadCatalog}
        />
      </ComponentCard>

      <div className="admin-sticky-clearance" aria-hidden="true" />

      <div className="admin-sticky-bar admin-sticky-bar--form">
        <div
          className={`admin-sticky-status ${form.isDraft ? "is-draft" : "is-live"}`}
        >
          <span className="admin-sticky-status-dot" aria-hidden />
          <span>{form.isDraft ? "Чернетка" : "На сайті"}</span>
        </div>
        <div className="admin-sticky-actions">
          <Link
            href={getAdminProductsListHref()}
            className="admin-btn-secondary admin-sticky-cancel"
          >
            Скасувати
          </Link>
          {form.isDraft ? (
            <button
              type="button"
              disabled={saving}
              className="admin-btn-mint admin-sticky-publish"
              onClick={() => void saveProduct({ asDraft: false })}
            >
              {saving ? "…" : "Опублікувати"}
            </button>
          ) : null}
          <button
            type="submit"
            disabled={saving}
            className="admin-btn-primary admin-sticky-save"
          >
            {saving
              ? "Збереження…"
              : form.isDraft
                ? isEdit
                  ? "Зберегти"
                  : "Створити чернетку"
                : isEdit
                  ? "Зберегти"
                  : "Створити"}
          </button>
        </div>
      </div>
    </form>
  );
}
