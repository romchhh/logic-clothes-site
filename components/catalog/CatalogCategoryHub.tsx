"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import SidebarFilter from "@/components/layout/SidebarFilter";
import type { Category } from "@/lib/categories";
import {
  catalogCategoryDisplayLabel,
  catalogNavEntries,
  orderCatalogCategories,
  orderCollageCategories,
} from "@/lib/catalogCategoryOrder";
import { saveCatalogState } from "@/lib/catalogState";
import { useScrollLock } from "@/hooks/useScrollLock";
import type { Locale } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/I18nProvider";
import type { SeasonFilter } from "@/lib/productSeason";
import { catalogCategoryHref } from "@/lib/catalogCollections";

type CollageSlot = {
  l: number;
  t: number;
  w: number;
  h: number;
  focus: string;
  z?: number;
};

/** Phone-tall collage frame (mobile). */
const COLLAGE_FRAME_MOBILE = 189;

/** Shorter frame on desktop — fits ~2–3 photos across without huge tiles. */
const COLLAGE_FRAME_DESKTOP = 102;

/**
 * Hero stays on the right so the category list has a clear left column.
 * The card that used to sit under the list is a tall frame in the lower block.
 */
const COLLAGE_SLOTS: CollageSlot[] = [
  { l: 43.5, t: 0, w: 55, h: 40, focus: "center 18%", z: 1 },
  { l: 6.8, t: 58, w: 42, h: 41.5, focus: "center 30%", z: 1 },
  { l: 6.8, t: 41.6, w: 86.4, h: 15, focus: "center 42%", z: 1 },
  { l: 50.6, t: 58, w: 42.6, h: 20, focus: "center 26%", z: 1 },
  { l: 50.6, t: 79.5, w: 42.6, h: 20, focus: "center 16%", z: 1 },
];

/** Later screens (mobile): no list, so cards can use the full frame. */
const COLLAGE_SLOTS_MORE: CollageSlot[] = [
  { l: 6.8, t: 2, w: 42, h: 46, focus: "center 22%", z: 1 },
  { l: 51, t: 2, w: 42.2, h: 46, focus: "center 20%", z: 1 },
  { l: 6.8, t: 50, w: 86.4, h: 18, focus: "center 40%", z: 1 },
  { l: 6.8, t: 70, w: 42, h: 28, focus: "center 26%", z: 1 },
  { l: 51, t: 70, w: 42.2, h: 28, focus: "center 18%", z: 1 },
];

/**
 * Desktop mosaic: uneven 3-column chaos (2–3 photos per visual row).
 */
const COLLAGE_SLOTS_DESKTOP_MORE: CollageSlot[] = [
  { l: 1.2, t: 1.5, w: 31.8, h: 54, focus: "center 20%", z: 1 },
  { l: 34.1, t: 1.5, w: 31.8, h: 40, focus: "center 24%", z: 1 },
  { l: 67, t: 1.5, w: 31.8, h: 60, focus: "center 18%", z: 1 },
  { l: 1.2, t: 57.5, w: 31.8, h: 40.5, focus: "center 28%", z: 1 },
  { l: 34.1, t: 43.5, w: 31.8, h: 54.5, focus: "center 22%", z: 1 },
  { l: 67, t: 63.5, w: 31.8, h: 34.5, focus: "center 16%", z: 1 },
];

function HubCard({
  cat,
  lang,
  variant,
  className = "",
}: {
  cat: Category;
  lang: Locale;
  variant: "hero" | "natural" | "fit";
  className?: string;
}) {
  return (
    <Link
      href={catalogCategoryHref(lang, cat)}
      className={`catalog-hub-card catalog-hub-card--${variant}${className ? ` ${className}` : ""}${cat.id === "all" ? " catalog-hub-card--all" : ""}`}
    >
      {variant === "natural" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={cat.image || "/assets/hero.png"}
          alt={catalogCategoryDisplayLabel(cat, lang)}
        />
      ) : (
        <Image
          src={cat.image || "/assets/hero.png"}
          alt={catalogCategoryDisplayLabel(cat, lang)}
          fill
          sizes={
            variant === "hero"
              ? "(min-width: 900px) 28vw, 58vw"
              : "(min-width: 900px) 28vw, 50vw"
          }
          quality={85}
          style={{ objectFit: "cover", objectPosition: "center 22%" }}
        />
      )}
      <span className="catalog-hub-label">
        {catalogCategoryDisplayLabel(cat, lang)}
      </span>
    </Link>
  );
}

function chunkCollage(
  list: Category[],
  heroSlots: CollageSlot[],
  moreSlots: CollageSlot[]
): { group: Category[]; slots: CollageSlot[]; frame: number }[] {
  if (!list.length) return [];
  const out: { group: Category[]; slots: CollageSlot[]; frame: number }[] =
    [];
  let i = 0;
  const first = list.slice(0, heroSlots.length);
  if (first.length) {
    out.push({
      group: first,
      slots: heroSlots,
      frame: COLLAGE_FRAME_MOBILE,
    });
    i = first.length;
  }
  while (i < list.length) {
    const slice = list.slice(i, i + moreSlots.length);
    out.push({
      group: slice,
      slots: moreSlots,
      frame:
        moreSlots === COLLAGE_SLOTS_DESKTOP_MORE
          ? COLLAGE_FRAME_DESKTOP
          : COLLAGE_FRAME_MOBILE,
    });
    i += slice.length;
  }
  return out;
}

export default function CatalogCategoryHub({
  lang,
  categories,
  sizes = [],
  colors = [],
  priceHint = { min: 0, max: 0 },
  productCount = 0,
}: {
  lang: Locale;
  categories: Category[];
  sizes?: string[];
  colors?: string[];
  priceHint?: { min: number; max: number };
  productCount?: number;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [openAccordion, setOpenAccordion] = useState<number | null>(0);
  const [selectedSizes, setSelectedSizes] = useState<string[]>([]);
  const [selectedColors, setSelectedColors] = useState<string[]>([]);
  const [season, setSeason] = useState<SeasonFilter>("all");
  const [minPrice, setMinPrice] = useState<number | null>(null);
  const [maxPrice, setMaxPrice] = useState<number | null>(null);
  const [desktopCollage, setDesktopCollage] = useState(false);

  useScrollLock(isFilterOpen);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 900px)");
    const apply = () => setDesktopCollage(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const items = useMemo(
    () => orderCatalogCategories(categories, lang),
    [categories, lang]
  );

  const navEntries = useMemo(
    () => catalogNavEntries(categories, lang),
    [categories, lang]
  );

  /** Collage: heads-first lead (hats → dresses → trenches → bags), no collections. */
  const collageItems = useMemo(
    () => orderCollageCategories(categories, lang),
    [categories, lang]
  );

  const activeFilters =
    selectedSizes.length +
    selectedColors.length +
    (season !== "all" ? 1 : 0) +
    (minPrice != null ? 1 : 0) +
    (maxPrice != null ? 1 : 0);

  function resetFilters() {
    setSelectedSizes([]);
    setSelectedColors([]);
    setSeason("all");
    setMinPrice(null);
    setMaxPrice(null);
  }

  function applyFiltersAndBrowse() {
    saveCatalogState(lang, "all", {
      sortOrder: "newest",
      selectedSizes,
      selectedColors,
      season,
      minPrice,
      maxPrice,
      visibleCount: 16,
      scrollY: 0,
      lastProductId: null,
    });
    setIsFilterOpen(false);
    router.push(`/${lang}/catalog?category=all`);
  }

  if (!items.length) return null;

  const moreSlots = desktopCollage
    ? COLLAGE_SLOTS_DESKTOP_MORE
    : COLLAGE_SLOTS_MORE;
  const groups = chunkCollage(collageItems, COLLAGE_SLOTS, moreSlots);

  const navMarkup = (
    <>
      {navEntries.map((entry) =>
        entry.type === "spacer" ? (
          <span
            key={`nav-spacer-${entry.key}`}
            className="catalog-hub-nav-spacer"
            aria-hidden="true"
          />
        ) : (
          <Link
            key={`nav-${entry.category.id}`}
            href={catalogCategoryHref(lang, entry.category)}
            className={`catalog-hub-nav-link${
              entry.category.id === "sale" ? " catalog-hub-nav-link--sale" : ""
            }`}
          >
            {catalogCategoryDisplayLabel(entry.category, lang)}
          </Link>
        )
      )}
    </>
  );

  return (
    <div className="cat-shell catalog-hub-shell">
      <div className="cat-toolbar catalog-hub-toolbar">
        <h1 className="cat-title">{t.catalog.title}</h1>
        <div className="cat-toolbar-actions">
          <button
            type="button"
            className={`cat-filter-btn${activeFilters > 0 ? " has-active" : ""}`}
            onClick={() => setIsFilterOpen(true)}
          >
            {t.catalog.filters}
            {activeFilters > 0 ? (
              <span className="cat-filter-badge">{activeFilters}</span>
            ) : null}
          </button>
        </div>
      </div>

      <div className="catalog-hub">
          {groups.map(({ group, slots, frame }, gi) => {
            if (gi === 0) {
              const [hero, under, beside, ...rest] = group;
              return (
                <div key="lead" className="catalog-hub-lead-wrap">
                  <nav
                    className="catalog-hub-nav catalog-hub-nav--stack"
                    aria-label={t.catalog.category}
                  >
                    {navMarkup}
                  </nav>
                  {hero ? (
                    <HubCard cat={hero} lang={lang} variant="hero" />
                  ) : null}
                  {under ? (
                    <HubCard cat={under} lang={lang} variant="natural" />
                  ) : null}
                  {beside || rest.length ? (
                    <div className="catalog-hub-rest">
                      {beside ? (
                        <HubCard
                          cat={beside}
                          lang={lang}
                          variant="fit"
                          className="catalog-hub-card--beside"
                        />
                      ) : null}
                      {rest.map((cat, i) => (
                        <HubCard
                          key={cat.id}
                          cat={cat}
                          lang={lang}
                          variant="fit"
                          className={`catalog-hub-card--rest-${(i % 3) + 1}`}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            }
            return (
              <div
                key={gi}
                className="catalog-hub-canvas"
                style={{ aspectRatio: `100 / ${frame}` }}
                aria-label={t.catalog.title}
              >
                {group.map((cat, i) => {
                  const slot = slots[i] ?? slots[slots.length - 1];
                  return (
                    <Link
                      key={cat.id}
                      href={catalogCategoryHref(lang, cat)}
                      className={`catalog-hub-card${cat.id === "all" ? " catalog-hub-card--all" : ""}`}
                      style={{
                        left: `${slot.l}%`,
                        top: `${slot.t}%`,
                        width: `${slot.w}%`,
                        height: `${slot.h}%`,
                        zIndex: slot.z ?? 1,
                      }}
                    >
                      <Image
                        src={cat.image || "/assets/hero.png"}
                        alt={catalogCategoryDisplayLabel(cat, lang)}
                        fill
                        sizes={
                          desktopCollage
                            ? "(min-width: 900px) 33vw, 50vw"
                            : "100vw"
                        }
                        quality={85}
                        style={{
                          objectFit: "cover",
                          objectPosition: slot.focus,
                        }}
                      />
                      <span className="catalog-hub-label">
                        {catalogCategoryDisplayLabel(cat, lang)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
      </div>

      <SidebarFilter
        isOpen={isFilterOpen}
        onClose={() => {
          if (activeFilters > 0) {
            applyFiltersAndBrowse();
            return;
          }
          setIsFilterOpen(false);
        }}
        openAccordion={openAccordion}
        setOpenAccordion={setOpenAccordion}
        selectedSizes={selectedSizes}
        setSelectedSizes={setSelectedSizes}
        selectedColors={selectedColors}
        setSelectedColors={setSelectedColors}
        season={season}
        setSeason={setSeason}
        minPrice={minPrice}
        maxPrice={maxPrice}
        setMinPrice={setMinPrice}
        setMaxPrice={setMaxPrice}
        sizes={sizes}
        colors={colors}
        priceHint={priceHint}
        category="all"
        categories={items}
        lang={lang}
        onReset={resetFilters}
        resultCount={productCount}
      />
    </div>
  );
}
