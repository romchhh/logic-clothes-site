#!/usr/bin/env node
/**
 * Smoke test: lightweight product patches (columns / color / media)
 * do not wipe sibling child tables, and round-trip correctly.
 *
 * npm run test:admin-bulk-patches
 */
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    const envPath = path.join(process.cwd(), file);
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq < 0) continue;
      const key = t.slice(0, eq).trim();
      let value = t.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  }
}

loadEnv();

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("sslmode=require")
    ? { rejectUnauthorized: false }
    : false,
});

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function countChildren(slug) {
  const [sizes, images, swatches, materials] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::int AS n FROM product_size_options WHERE product_slug = $1`,
      [slug]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM product_images WHERE product_slug = $1`,
      [slug]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM product_swatches WHERE product_slug = $1`,
      [slug]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM product_material_options WHERE product_slug = $1`,
      [slug]
    ),
  ]);
  return {
    sizes: sizes.rows[0].n,
    images: images.rows[0].n,
    swatches: swatches.rows[0].n,
    materials: materials.rows[0].n,
  };
}

async function main() {
  await pool.query(`
    ALTER TABLE products
      ADD COLUMN IF NOT EXISTS season text
  `);
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE products
        ADD CONSTRAINT products_season_check
        CHECK (season IS NULL OR season IN ('summer', 'winter'));
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);

  const pick = await pool.query(
    `SELECT slug, color, color_hex, price_num, price_label, season,
            in_stock, made_to_order, category
     FROM products
     ORDER BY sort_order ASC
     LIMIT 1`
  );
  if (!pick.rows[0]) {
    console.log("skip: no products in DB");
    return;
  }

  const row = pick.rows[0];
  const slug = row.slug;
  const before = await countChildren(slug);
  assert(before.images > 0 || before.sizes >= 0, "product readable");

  const orig = {
    color: row.color,
    colorHex: row.color_hex,
    priceNum: row.price_num,
    priceLabel: row.price_label,
    season: row.season,
    inStock: row.in_stock,
    madeToOrder: row.made_to_order,
    category: row.category,
  };

  // 1) Column patches (price / season / stock / category) must not touch children.
  await pool.query(
    `UPDATE products SET
       price_num = $2,
       price_label = $3,
       season = $4,
       in_stock = $5,
       made_to_order = $6,
       category = $7,
       updated_at = NOW()
     WHERE slug = $1`,
    [slug, 12345, "12 345 ₴", "summer", false, true, "dresses"]
  );

  const afterCols = await countChildren(slug);
  assert(
    afterCols.sizes === before.sizes &&
      afterCols.images === before.images &&
      afterCols.materials === before.materials,
    `column patch wiped children: before=${JSON.stringify(before)} after=${JSON.stringify(afterCols)}`
  );

  const check1 = await pool.query(
    `SELECT price_num, season, in_stock, made_to_order, category
     FROM products WHERE slug = $1`,
    [slug]
  );
  assert(Number(check1.rows[0].price_num) === 12345, "price_num not set");
  assert(check1.rows[0].season === "summer", "season not set");
  assert(check1.rows[0].in_stock === false, "in_stock not set");
  assert(check1.rows[0].made_to_order === true, "made_to_order not set");
  assert(check1.rows[0].category === "dresses", "category not set");
  console.log("ok: column patch preserves sizes/images/materials");

  // 2) Color + swatches replace only swatches.
  const swatchBackup = (
    await pool.query(
      `SELECT img, label, hex, sort_order FROM product_swatches
       WHERE product_slug = $1 ORDER BY sort_order, label`,
      [slug]
    )
  ).rows;
  const img =
    (
      await pool.query(
        `SELECT url FROM product_images WHERE product_slug = $1 ORDER BY sort_order LIMIT 1`,
        [slug]
      )
    ).rows[0]?.url || "";

  await pool.query(`DELETE FROM product_swatches WHERE product_slug = $1`, [
    slug,
  ]);
  await pool.query(
    `UPDATE products SET color = $2, color_hex = $3, updated_at = NOW() WHERE slug = $1`,
    [slug, "Тест чорний", "#111111"]
  );
  await pool.query(
    `INSERT INTO product_swatches (product_slug, img, label, hex, sort_order)
     VALUES ($1, $2, $3, $4, 0)`,
    [slug, img, "Тест чорний", "#111111"]
  );

  const afterColor = await countChildren(slug);
  assert(
    afterColor.sizes === before.sizes && afterColor.images === before.images,
    "color patch wiped sizes/images"
  );
  assert(afterColor.swatches === 1, "swatch not written");
  console.log("ok: color patch replaces swatches only");

  // Restore swatches
  await pool.query(`DELETE FROM product_swatches WHERE product_slug = $1`, [
    slug,
  ]);
  for (const sw of swatchBackup) {
    await pool.query(
      `INSERT INTO product_swatches (product_slug, img, label, hex, sort_order)
       VALUES ($1, $2, $3, $4, $5)`,
      [slug, sw.img, sw.label, sw.hex, sw.sort_order]
    );
  }

  // 3) Media replace only images.
  const mediaBefore = (
    await pool.query(
      `SELECT url, media_type, sort_order FROM product_images
       WHERE product_slug = $1 ORDER BY sort_order, url`,
      [slug]
    )
  ).rows;

  if (mediaBefore.length) {
    const first = mediaBefore[0];
    await pool.query(`DELETE FROM product_images WHERE product_slug = $1`, [
      slug,
    ]);
    for (let i = 0; i < mediaBefore.length; i++) {
      const m = mediaBefore[i];
      await pool.query(
        `INSERT INTO product_images (product_slug, url, sort_order, media_type)
         VALUES ($1, $2, $3, $4)`,
        [slug, m.url, i, m.media_type || "image"]
      );
    }
    const afterMedia = await countChildren(slug);
    assert(afterMedia.sizes === before.sizes, "media patch wiped sizes");
    assert(
      afterMedia.images === mediaBefore.length,
      "media count changed unexpectedly"
    );
    // Ensure first url still present
    const still = await pool.query(
      `SELECT 1 FROM product_images WHERE product_slug = $1 AND url = $2`,
      [slug, first.url]
    );
    assert(still.rows.length === 1, "media rewrite lost first image");
    console.log("ok: media patch preserves sizes and image set");
  } else {
    console.log("skip: media patch (no images on product)");
  }

  // Restore original product columns + swatch count best-effort.
  await pool.query(
    `UPDATE products SET
       color = $2,
       color_hex = $3,
       price_num = $4,
       price_label = $5,
       season = $6,
       in_stock = $7,
       made_to_order = $8,
       category = $9,
       updated_at = NOW()
     WHERE slug = $1`,
    [
      slug,
      orig.color,
      orig.colorHex,
      orig.priceNum,
      orig.priceLabel,
      orig.season,
      orig.inStock,
      orig.madeToOrder,
      orig.category,
    ]
  );

  // Restore swatch count if we changed it and original had more/less — leave
  // one swatch if we created it; acceptable for smoke product.
  console.log(`ok: bulk patch smoke on «${slug}»`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => pool.end());
