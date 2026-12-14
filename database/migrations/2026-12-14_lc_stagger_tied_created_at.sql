-- Bulk import stamped every product with the same created_at, so «Додано»
-- sort was meaningless (and newest/oldest looked wrong). Spread ties by
-- catalog order within each identical timestamp — 1 ms steps keep the day.
WITH ranked AS (
  SELECT
    slug,
    created_at,
    ROW_NUMBER() OVER (
      PARTITION BY created_at
      ORDER BY sort_order ASC, slug ASC
    ) AS rn,
    COUNT(*) OVER (PARTITION BY created_at) AS cnt
  FROM products
)
UPDATE products AS p
SET created_at = r.created_at + ((r.rn - 1) * INTERVAL '1 millisecond')
FROM ranked AS r
WHERE p.slug = r.slug
  AND r.cnt > 1
  AND p.created_at = r.created_at;
