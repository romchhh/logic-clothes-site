import { unstable_cache } from "next/cache";
import { readProducts } from "@/lib/adminStore";
import { isCatalogProduct } from "@/lib/catalogProduct";
import {
  isNewestCategoryParam,
  isSaleCategoryParam,
} from "@/lib/catalogCollections";
import { getCategoryById } from "@/lib/categories";
import { resolvePaletteId } from "@/lib/colorPalette";
import { isDbUnavailableError } from "@/lib/db";
import { getProductsEpoch } from "@/lib/productCache";
import {
  productInNewSection,
  productOnSale,
  productsForNewestSection,
  sortByNewestFirst,
} from "@/lib/productCatalogSections";
import type { Product, ProductColorVariant } from "@/lib/types";

/** Strip copy suffixes so colourways of one model share a key. */
export function normalizeModelName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKC")
    .replace(/\s*\(копія\)\s*/gi, " ")
    .replace(/\s*-\s*copy\b/gi, " ")
    .replace(/\scopy\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isSpecificModelName(key: string): boolean {
  const words = key.split(" ").filter(Boolean);
  // Short identical names («шопер», «сумка») still count when shared by peers.
  return words.length >= 1 && (words.length >= 2 || key.length >= 4);
}

function toColorVariant(p: Product): ProductColorVariant {
  const hex = p.colorHex || p.swatches[0]?.hex || undefined;
  const paletteId = resolvePaletteId({
    color: p.color,
    colorHex: hex,
  });
  return {
    id: p.id,
    name: p.name,
    color: p.color || p.name,
    image: p.images[0] || "",
    isVisible: p.isVisible !== false,
    ...(hex ? { hex } : {}),
    ...(paletteId ? { paletteId } : {}),
  };
}

function enrichColorVariants(products: Product[]): Product[] {
  const byGroup = new Map<string, Product[]>();
  const byName = new Map<string, Product[]>();

  for (const p of products) {
    if (p.colorGroup) {
      const list = byGroup.get(p.colorGroup) ?? [];
      list.push(p);
      byGroup.set(p.colorGroup, list);
    }
    const key = normalizeModelName(p.name || "");
    if (key && isSpecificModelName(key)) {
      const list = byName.get(key) ?? [];
      list.push(p);
      byName.set(key, list);
    }
  }

  return products.map((p) => {
    const merged = new Map<string, Product>();
    merged.set(p.id, p);

    if (p.colorGroup) {
      for (const s of byGroup.get(p.colorGroup) ?? []) merged.set(s.id, s);
    }

    const nameKey = normalizeModelName(p.name || "");
    if (nameKey && isSpecificModelName(nameKey)) {
      const peers = byName.get(nameKey) ?? [];
      // Exact same model title → colourways. Cap avoids linking a huge generic name dump.
      if (peers.length >= 2 && peers.length <= 12) {
        for (const s of peers) {
          // Name fallback: only published colourways (drafts stay out of the switcher)
          if (s.id === p.id || isCatalogProduct(s)) merged.set(s.id, s);
        }
      }
    }

    const colorVariants: ProductColorVariant[] = [...merged.values()].map(
      toColorVariant
    );
    return { ...p, colorVariants };
  });
}

const loadProductsCached = unstable_cache(
  async (_epoch: number): Promise<Product[]> => {
    void _epoch;
    try {
      const products = await readProducts();
      return enrichColorVariants(products);
    } catch (err) {
      if (isDbUnavailableError(err)) {
        console.warn(
          "[products] database not ready (run npm run db:setup):",
          err instanceof Error ? err.message : err
        );
        return [];
      }
      throw err;
    }
  },
  ["logic-clothes-products"],
  { revalidate: 60, tags: ["products"] }
);

/** Server product cache — epoch-busted on admin writes + tag revalidation. */
export async function getProducts(): Promise<Product[]> {
  return loadProductsCached(getProductsEpoch());
}

export async function getProductById(id: string): Promise<Product | null> {
  const products = await getProducts();
  return products.find((p) => p.id === id) ?? null;
}

function sortCatalog(products: Product[]): Product[] {
  return [...products].sort((a, b) => {
    const sa = a.sortOrder ?? Number.MAX_SAFE_INTEGER;
    const sb = b.sortOrder ?? Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    return a.id.localeCompare(b.id);
  });
}

export async function getFeaturedProducts(limit = 8): Promise<Product[]> {
  const products = (await getProducts()).filter(isCatalogProduct);
  const popular = products.filter((p) => p.isPopular);
  const neu = products.filter((p) => p.isNew);
  const pool = popular.length
    ? popular
    : neu.length
      ? neu
      : products.filter((p) => p.inStock !== false);
  return sortCatalog(pool.length ? pool : products).slice(0, limit);
}

/** Home page rails: Popular / New / Sale. */
export async function getHomeProductRails(limit = 14): Promise<{
  popular: Product[];
  newcomers: Product[];
  sale: Product[];
}> {
  const products = sortCatalog(
    (await getProducts()).filter(isCatalogProduct)
  );
  const popular = products.filter((p) => p.isPopular).slice(0, limit);
  const newcomers = productsForNewestSection(products, { limit });
  const sale = products
    .filter(
      (p) =>
        p.isSale ||
        (p.compareAtPriceNum != null && p.compareAtPriceNum > p.priceNum)
    )
    .slice(0, limit);

  return {
    popular: popular.length ? popular : products.slice(0, limit),
    newcomers,
    sale,
  };
}

export type RelatedRail = {
  products: Product[];
  /** Look links when set; otherwise «новинки» fallback. */
  kind: "look" | "newcomers";
};

/** Curated look first; if empty — novelties (not random catalog). */
export async function getRelatedProducts(
  id: string,
  limit = 4
): Promise<RelatedRail> {
  const products = (await getProducts()).filter(isCatalogProduct);
  const current = products.find((p) => p.id === id);
  if (current?.lookProductIds?.length) {
    const map = new Map(products.map((p) => [p.id, p]));
    const look = current.lookProductIds
      .map((rid) => map.get(rid))
      .filter((p): p is Product => !!p && p.id !== id)
      .slice(0, limit);
    if (look.length) return { products: look, kind: "look" };
  }
  const newcomers = productsForNewestSection(
    products.filter((p) => p.id !== id),
    { limit }
  );
  if (newcomers.length) return { products: newcomers, kind: "newcomers" };
  return {
    products: sortByNewestFirst(products.filter((p) => p.id !== id)).slice(
      0,
      limit
    ),
    kind: "newcomers",
  };
}

export async function getAllProductIds(): Promise<string[]> {
  const products = (await getProducts()).filter(isCatalogProduct);
  return products.map((p) => p.id);
}

export async function getProductsByCategory(
  category?: string | null
): Promise<Product[]> {
  const products = (await getProducts()).filter(isCatalogProduct);
  if (!category || category === "all") return products;

  // Fast path — legacy slug on production before admin uses system id `new`.
  if (category === "new" || category === "new-ideas") {
    return productsForNewestSection(products);
  }

  const cat = await getCategoryById(category);

  if (isNewestCategoryParam(category, cat)) {
    return productsForNewestSection(products);
  }
  if (isSaleCategoryParam(category, cat)) {
    return products.filter(productOnSale);
  }

  return products.filter((p) => p.category === category);
}
