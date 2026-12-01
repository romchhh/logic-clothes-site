import type { Category } from "@/lib/categories";
import {
  categoryLooksLikeNewest,
  categoryLooksLikeSale,
} from "@/lib/catalogCollections";
import type { Locale } from "@/lib/i18n/config";

export type CatalogNavEntry =
  | { type: "category"; category: Category }
  | { type: "spacer"; key: string };

const ALL_LABEL: Record<Locale, string> = {
  uk: "дивитись усе",
  en: "view all",
};

const NEWEST_LABEL: Record<Locale, string> = {
  uk: "дивитись найновіше",
  en: "view newest",
};

function localeCollator(lang: Locale) {
  return new Intl.Collator(lang === "uk" ? "uk" : "en", {
    sensitivity: "base",
    numeric: true,
  });
}

function blob(cat: Category): string {
  return `${cat.id} ${cat.label.uk} ${cat.label.en}`.toLowerCase();
}

function ensureAllCategory(categories: Category[]): Category {
  const fromDb = categories.find((c) => c.id === "all");
  if (fromDb) {
    return {
      ...fromDb,
      label: { uk: ALL_LABEL.uk, en: fromDb.label.en || ALL_LABEL.en },
    };
  }
  return {
    id: "all",
    image: "/assets/products/meshdress-2_255_1.jpg",
    label: { ...ALL_LABEL },
    cta: { uk: "Дивитись", en: "View" },
    kind: "collection",
    sortOrder: 0,
    isVisible: true,
    isSystem: true,
  };
}

function withSaleLabel(cat: Category): Category {
  return {
    ...cat,
    label: { uk: "SALE", en: "SALE" },
  };
}

function withNewestLabel(cat: Category): Category {
  return {
    ...cat,
    label: { ...NEWEST_LABEL },
  };
}

/** Prefer system `new`, then first «найновіше» row — never both. */
export function pickNewestCategory(
  categories: Category[]
): Category | undefined {
  const newest = categories.filter((c) => categoryLooksLikeNewest(c));
  if (!newest.length) return undefined;
  return (
    newest.find((c) => c.id === "new") ??
    newest.find((c) => c.id === "new-ideas") ??
    newest[0]
  );
}

/**
 * Flat storefront order:
 * дивитись усе → дивитись найновіше → A–Z (без найновіше) → SALE
 */
export function orderCatalogCategories(
  categories: Category[],
  lang: Locale
): Category[] {
  const seen = new Set<string>();
  const visible = categories.filter((c) => {
    if (!c.isVisible || seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });

  const all = ensureAllCategory(visible);
  const newestRaw = pickNewestCategory(visible);
  const saleRaw =
    visible.find((c) => c.id === "sale") ??
    visible.find((c) => categoryLooksLikeSale(c));

  const middle = visible
    .filter(
      (c) =>
        c.id !== "all" &&
        c.id !== "sale" &&
        !categoryLooksLikeNewest(c) &&
        !categoryLooksLikeSale(c)
    )
    .slice()
    .sort((a, b) =>
      localeCollator(lang).compare(
        a.label[lang] || a.label.uk,
        b.label[lang] || b.label.uk
      )
    );

  return [
    all,
    ...(newestRaw ? [withNewestLabel(newestRaw)] : []),
    ...middle,
    ...(saleRaw ? [withSaleLabel(saleRaw)] : []),
  ];
}

/**
 * Lead collage photos (heads-friendly cover shots), then the rest.
 * Order: головні убори → сукні → тренчі → сумки та шопери.
 */
const COLLAGE_LEAD_MATCHERS: Array<(cat: Category) => boolean> = [
  (c) => /головн|headwear|\bhats?\b/.test(blob(c)),
  (c) => /сукн|\bdress/.test(blob(c)) && !/тренч|trench/.test(blob(c)),
  (c) => {
    const uk = c.label.uk.trim().toLowerCase();
    if (uk === "тренчі" || uk === "тренч") return true;
    if (c.id === "trenches" || c.id === "trench") return true;
    return /^тренчі$|^trenches?$/i.test(uk);
  },
  (c) => /сумк|шопер|\bbags?\b|shopper/.test(blob(c)),
];

export function orderCollageCategories(
  categories: Category[],
  lang: Locale
): Category[] {
  const ordered = orderCatalogCategories(categories, lang);
  const apparel = ordered.filter(
    (c) =>
      c.id !== "all" &&
      !categoryLooksLikeNewest(c) &&
      !categoryLooksLikeSale(c) &&
      c.id !== "sale"
  );

  const used = new Set<string>();
  const lead: Category[] = [];
  for (const match of COLLAGE_LEAD_MATCHERS) {
    const found = apparel.find((c) => !used.has(c.id) && match(c));
    if (found) {
      lead.push(found);
      used.add(found.id);
    }
  }

  const rest = apparel.filter((c) => !used.has(c.id));
  return [...lead, ...rest];
}

/** Same order with blank spacer rows after «усе», after «найновіше», before SALE. */
export function catalogNavEntries(
  categories: Category[],
  lang: Locale
): CatalogNavEntry[] {
  const ordered = orderCatalogCategories(categories, lang);
  const all = ordered.find((c) => c.id === "all");
  const newest = ordered.find((c) => categoryLooksLikeNewest(c));
  const sale = ordered.find((c) => c.id === "sale" || categoryLooksLikeSale(c));
  const middle = ordered.filter(
    (c) =>
      c.id !== "all" &&
      !categoryLooksLikeNewest(c) &&
      c.id !== "sale" &&
      !categoryLooksLikeSale(c)
  );

  const out: CatalogNavEntry[] = [];
  if (all) out.push({ type: "category", category: all });
  if (newest) {
    out.push({ type: "spacer", key: "after-all" });
    out.push({ type: "category", category: newest });
  }
  if (middle.length) {
    out.push({ type: "spacer", key: "after-newest" });
    const seenLabels = new Set<string>();
    for (const category of middle) {
      const key = catalogCategoryDisplayLabel(category, lang)
        .trim()
        .toLowerCase();
      if (seenLabels.has(key)) continue;
      seenLabels.add(key);
      out.push({ type: "category", category });
    }
  }
  if (sale) {
    out.push({ type: "spacer", key: "before-sale" });
    out.push({ type: "category", category: sale });
  }
  return out;
}

export function catalogCategoryDisplayLabel(
  cat: Category,
  lang: Locale
): string {
  if (cat.id === "sale" || categoryLooksLikeSale(cat)) return "SALE";
  if (cat.id === "all") return ALL_LABEL[lang] || ALL_LABEL.uk;
  if (categoryLooksLikeNewest(cat)) {
    return NEWEST_LABEL[lang] || NEWEST_LABEL.uk;
  }
  return cat.label[lang] || cat.label.uk;
}
