import { ensureDbReady, isDbUnavailableError, query } from "@/lib/db";

export type AnalyticsRange = "7d" | "30d" | "90d";

export type AnalyticsSummary = {
  range: AnalyticsRange;
  pageviews: number;
  visitors: number;
  sessions: number;
  pagesPerSession: number;
  todayPageviews: number;
  todayVisitors: number;
  prevPageviews: number;
  prevVisitors: number;
  pageviewsDeltaPct: number | null;
  visitorsDeltaPct: number | null;
  byDay: Array<{ day: string; pageviews: number; visitors: number }>;
  devices: Array<{
    device: string;
    visitors: number;
    pageviews: number;
    share: number;
  }>;
  sources: Array<{
    source: string;
    label: string;
    visitors: number;
    pageviews: number;
    share: number;
  }>;
  langs: Array<{ lang: string; visitors: number; pageviews: number }>;
  topPaths: Array<{ path: string; pageviews: number; visitors: number }>;
  recent: Array<{
    id: string;
    visitedAt: string;
    path: string;
    source: string;
    sourceLabel: string;
    device: string;
    lang: string | null;
  }>;
  lastVisitAt: string | null;
};

const SOURCE_LABELS: Record<string, string> = {
  direct: "Прямі / закладки",
  google: "Google",
  search: "Інший пошук",
  instagram: "Instagram",
  facebook: "Facebook",
  telegram: "Telegram",
  tiktok: "TikTok",
  social: "Соцмережі",
  other: "Інше",
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] || source;
}

function rangeDays(range: AnalyticsRange): number {
  if (range === "90d") return 90;
  if (range === "30d") return 30;
  return 7;
}

/** null when no baseline — avoid fake "+100%" vs empty previous period. */
function deltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function kyivDayString(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Kyiv",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** Calendar-day arithmetic on YYYY-MM-DD (timezone-agnostic). */
function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function fillDays(
  days: number,
  rows: Array<{ day: string; pageviews: number; visitors: number }>
): Array<{ day: string; pageviews: number; visitors: number }> {
  const map = new Map(rows.map((r) => [r.day, r]));
  const out: Array<{ day: string; pageviews: number; visitors: number }> = [];
  const today = kyivDayString();
  for (let i = days - 1; i >= 0; i--) {
    const key = shiftYmd(today, -i);
    out.push(map.get(key) || { day: key, pageviews: 0, visitors: 0 });
  }
  return out;
}

export function classifyTrafficSource(input: {
  referrerHost?: string | null;
  utmSource?: string | null;
  siteHost?: string | null;
}): string {
  const utm = (input.utmSource || "").trim().toLowerCase();
  if (utm) {
    if (utm.includes("google")) return "google";
    if (utm.includes("instagram") || utm === "ig") return "instagram";
    if (utm.includes("facebook") || utm === "fb" || utm === "meta")
      return "facebook";
    if (utm.includes("telegram") || utm === "tg") return "telegram";
    if (utm.includes("tiktok") || utm === "tt") return "tiktok";
    if (
      utm.includes("social") ||
      utm.includes("pinterest") ||
      utm.includes("twitter") ||
      utm.includes("x.com")
    ) {
      return "social";
    }
    return utm.slice(0, 40);
  }

  const host = (input.referrerHost || "").trim().toLowerCase();
  if (!host) return "direct";
  const site = (input.siteHost || "").trim().toLowerCase();
  if (site && (host === site || host.endsWith(`.${site}`))) return "direct";

  if (host.includes("google.")) return "google";
  if (
    host.includes("bing.") ||
    host.includes("yahoo.") ||
    host.includes("duckduckgo.") ||
    host.includes("yandex.")
  ) {
    return "search";
  }
  if (host.includes("instagram.") || host === "l.instagram.com")
    return "instagram";
  if (
    host.includes("facebook.") ||
    host.includes("fb.com") ||
    host.includes("meta.com")
  ) {
    return "facebook";
  }
  if (host.includes("t.me") || host.includes("telegram.")) return "telegram";
  if (host.includes("tiktok.")) return "tiktok";
  if (
    host.includes("pinterest.") ||
    host.includes("twitter.") ||
    host.includes("x.com") ||
    host.includes("linkedin.")
  ) {
    return "social";
  }
  return "other";
}

export function isAnalyticsBotUserAgent(ua: string | null | undefined): boolean {
  if (!ua) return false;
  return /bot|crawler|spider|crawling|curl|wget|python-requests|scrapy|headless|phantom|selenium|httpclient|preview|facebookexternalhit|slackbot|twitterbot|linkedinbot|whatsapp|telegram|discord|embedly|quora|pingdom|uptimerobot|statuscake|monitoring|lighthouse|pagespeed|gtmetrix|semrush|ahrefs|mj12bot|dotbot|petalbot|bytespider|gptbot|claudebot|anthropic|bingpreview/i.test(
    ua
  );
}

export async function ensureAnalyticsTable(): Promise<void> {
  const pool = await ensureDbReady();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_pageviews (
      id BIGSERIAL PRIMARY KEY,
      visited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      path TEXT NOT NULL,
      referrer TEXT,
      referrer_host TEXT,
      source TEXT NOT NULL DEFAULT 'direct',
      visitor_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      lang TEXT,
      device TEXT,
      utm_source TEXT,
      utm_medium TEXT,
      utm_campaign TEXT
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS site_pageviews_visited_at_idx
      ON site_pageviews (visited_at DESC)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS site_pageviews_visitor_visited_idx
      ON site_pageviews (visitor_id, visited_at DESC)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS site_pageviews_source_visited_idx
      ON site_pageviews (source, visited_at DESC)
  `);
}

export async function recordPageview(input: {
  path: string;
  referrer?: string | null;
  referrerHost?: string | null;
  source: string;
  visitorId: string;
  sessionId: string;
  lang?: string | null;
  device?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
}): Promise<void> {
  await ensureAnalyticsTable();
  await query(
    `INSERT INTO site_pageviews (
      path, referrer, referrer_host, source,
      visitor_id, session_id, lang, device,
      utm_source, utm_medium, utm_campaign
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      input.path.slice(0, 500),
      input.referrer?.slice(0, 500) || null,
      input.referrerHost?.slice(0, 200) || null,
      input.source.slice(0, 40) || "direct",
      input.visitorId.slice(0, 64),
      input.sessionId.slice(0, 64),
      input.lang?.slice(0, 8) || null,
      input.device?.slice(0, 16) || null,
      input.utmSource?.slice(0, 80) || null,
      input.utmMedium?.slice(0, 80) || null,
      input.utmCampaign?.slice(0, 120) || null,
    ]
  );
}

/**
 * Kyiv calendar window:
 * offsetDays=0 → last `days` days including today
 * offsetDays=days → the previous equal-length calendar block
 */
async function windowTotals(days: number, offsetDays: number) {
  const [row] = await query<{
    pageviews: string;
    visitors: string;
    sessions: string;
  }>(
    `SELECT
       COUNT(*)::text AS pageviews,
       COUNT(DISTINCT visitor_id)::text AS visitors,
       COUNT(DISTINCT session_id)::text AS sessions
     FROM site_pageviews
     WHERE (visited_at AT TIME ZONE 'Europe/Kyiv')::date >
           (NOW() AT TIME ZONE 'Europe/Kyiv')::date - ($1::int + $2::int)
       AND (visited_at AT TIME ZONE 'Europe/Kyiv')::date <=
           (NOW() AT TIME ZONE 'Europe/Kyiv')::date - $2::int`,
    [days, offsetDays]
  );
  return {
    pageviews: Number(row?.pageviews || 0),
    visitors: Number(row?.visitors || 0),
    sessions: Number(row?.sessions || 0),
  };
}

export async function getAnalyticsSummary(
  range: AnalyticsRange = "30d"
): Promise<AnalyticsSummary> {
  try {
    await ensureAnalyticsTable();
  } catch (err) {
    if (isDbUnavailableError(err)) return emptySummary(range);
    throw err;
  }

  const days = rangeDays(range);

  try {
    const current = await windowTotals(days, 0);
    const previous = await windowTotals(days, days);

    const [todayRow] = await query<{
      pageviews: string;
      visitors: string;
    }>(
      `SELECT
         COUNT(*)::text AS pageviews,
         COUNT(DISTINCT visitor_id)::text AS visitors
       FROM site_pageviews
       WHERE (visited_at AT TIME ZONE 'Europe/Kyiv')::date =
             (NOW() AT TIME ZONE 'Europe/Kyiv')::date`
    );

    const byDayRaw = await query<{
      day: string;
      pageviews: string;
      visitors: string;
    }>(
      `SELECT
         to_char(date_trunc('day', visited_at AT TIME ZONE 'Europe/Kyiv'), 'YYYY-MM-DD') AS day,
         COUNT(*)::text AS pageviews,
         COUNT(DISTINCT visitor_id)::text AS visitors
       FROM site_pageviews
       WHERE (visited_at AT TIME ZONE 'Europe/Kyiv')::date >
             (NOW() AT TIME ZONE 'Europe/Kyiv')::date - $1::int
       GROUP BY 1
       ORDER BY 1 ASC`,
      [days]
    );

    // First-touch attribution in the period → visitor shares sum ≈ 100%.
    const devicesRaw = await query<{
      device: string;
      visitors: string;
      pageviews: string;
    }>(
      `WITH period AS (
         SELECT *
         FROM site_pageviews
         WHERE (visited_at AT TIME ZONE 'Europe/Kyiv')::date >
               (NOW() AT TIME ZONE 'Europe/Kyiv')::date - $1::int
       ),
       first_touch AS (
         SELECT DISTINCT ON (visitor_id)
           visitor_id,
           COALESCE(NULLIF(device, ''), 'unknown') AS device
         FROM period
         ORDER BY visitor_id, visited_at ASC
       )
       SELECT
         f.device,
         COUNT(*)::text AS visitors,
         (
           SELECT COUNT(*)::text FROM period p WHERE COALESCE(NULLIF(p.device, ''), 'unknown') = f.device
         ) AS pageviews
       FROM first_touch f
       GROUP BY f.device
       ORDER BY COUNT(*) DESC`,
      [days]
    );

    const sourcesRaw = await query<{
      source: string;
      visitors: string;
      pageviews: string;
    }>(
      `WITH period AS (
         SELECT *
         FROM site_pageviews
         WHERE (visited_at AT TIME ZONE 'Europe/Kyiv')::date >
               (NOW() AT TIME ZONE 'Europe/Kyiv')::date - $1::int
       ),
       first_touch AS (
         SELECT DISTINCT ON (visitor_id)
           visitor_id,
           COALESCE(NULLIF(source, ''), 'direct') AS source
         FROM period
         ORDER BY visitor_id, visited_at ASC
       )
       SELECT
         f.source,
         COUNT(*)::text AS visitors,
         (
           SELECT COUNT(*)::text FROM period p
           WHERE COALESCE(NULLIF(p.source, ''), 'direct') = f.source
         ) AS pageviews
       FROM first_touch f
       GROUP BY f.source
       ORDER BY COUNT(*) DESC
       LIMIT 20`,
      [days]
    );

    const langs = await query<{
      lang: string;
      visitors: string;
      pageviews: string;
    }>(
      `WITH period AS (
         SELECT *
         FROM site_pageviews
         WHERE (visited_at AT TIME ZONE 'Europe/Kyiv')::date >
               (NOW() AT TIME ZONE 'Europe/Kyiv')::date - $1::int
       ),
       first_touch AS (
         SELECT DISTINCT ON (visitor_id)
           visitor_id,
           COALESCE(NULLIF(lang, ''), '—') AS lang
         FROM period
         ORDER BY visitor_id, visited_at ASC
       )
       SELECT
         f.lang,
         COUNT(*)::text AS visitors,
         (
           SELECT COUNT(*)::text FROM period p
           WHERE COALESCE(NULLIF(p.lang, ''), '—') = f.lang
         ) AS pageviews
       FROM first_touch f
       GROUP BY f.lang
       ORDER BY COUNT(*) DESC`,
      [days]
    );

    const topPaths = await query<{
      path: string;
      pageviews: string;
      visitors: string;
    }>(
      `SELECT
         path,
         COUNT(*)::text AS pageviews,
         COUNT(DISTINCT visitor_id)::text AS visitors
       FROM site_pageviews
       WHERE (visited_at AT TIME ZONE 'Europe/Kyiv')::date >
             (NOW() AT TIME ZONE 'Europe/Kyiv')::date - $1::int
       GROUP BY 1
       ORDER BY COUNT(*) DESC
       LIMIT 15`,
      [days]
    );

    const recent = await query<{
      id: string;
      visited_at: Date;
      path: string;
      source: string;
      device: string | null;
      lang: string | null;
    }>(
      `SELECT
         id::text AS id,
         visited_at,
         path,
         COALESCE(NULLIF(source, ''), 'direct') AS source,
         device,
         lang
       FROM site_pageviews
       ORDER BY visited_at DESC
       LIMIT 25`
    );

    const [last] = await query<{ visited_at: Date }>(
      `SELECT visited_at FROM site_pageviews ORDER BY visited_at DESC LIMIT 1`
    );

    const visitorTotal = Math.max(1, current.visitors);

    return {
      range,
      pageviews: current.pageviews,
      visitors: current.visitors,
      sessions: current.sessions,
      pagesPerSession:
        current.sessions > 0
          ? Math.round((current.pageviews / current.sessions) * 10) / 10
          : 0,
      todayPageviews: Number(todayRow?.pageviews || 0),
      todayVisitors: Number(todayRow?.visitors || 0),
      prevPageviews: previous.pageviews,
      prevVisitors: previous.visitors,
      pageviewsDeltaPct: deltaPct(current.pageviews, previous.pageviews),
      visitorsDeltaPct: deltaPct(current.visitors, previous.visitors),
      byDay: fillDays(
        days,
        byDayRaw.map((r) => ({
          day: r.day,
          pageviews: Number(r.pageviews),
          visitors: Number(r.visitors),
        }))
      ),
      devices: devicesRaw.map((r) => {
        const visitors = Number(r.visitors);
        return {
          device: r.device,
          visitors,
          pageviews: Number(r.pageviews),
          share: Math.round((visitors / visitorTotal) * 1000) / 10,
        };
      }),
      sources: sourcesRaw.map((r) => {
        const visitors = Number(r.visitors);
        return {
          source: r.source,
          label: sourceLabel(r.source),
          visitors,
          pageviews: Number(r.pageviews),
          share: Math.round((visitors / visitorTotal) * 1000) / 10,
        };
      }),
      langs: langs.map((r) => ({
        lang: r.lang,
        visitors: Number(r.visitors),
        pageviews: Number(r.pageviews),
      })),
      topPaths: topPaths.map((r) => ({
        path: r.path,
        pageviews: Number(r.pageviews),
        visitors: Number(r.visitors),
      })),
      recent: recent.map((r) => ({
        id: r.id,
        visitedAt:
          r.visited_at instanceof Date
            ? r.visited_at.toISOString()
            : String(r.visited_at),
        path: r.path,
        source: r.source,
        sourceLabel: sourceLabel(r.source),
        device: r.device || "unknown",
        lang: r.lang,
      })),
      lastVisitAt:
        last?.visited_at instanceof Date
          ? last.visited_at.toISOString()
          : last?.visited_at
            ? String(last.visited_at)
            : null,
    };
  } catch (err) {
    if (isDbUnavailableError(err)) return emptySummary(range);
    throw err;
  }
}

function emptySummary(range: AnalyticsRange): AnalyticsSummary {
  return {
    range,
    pageviews: 0,
    visitors: 0,
    sessions: 0,
    pagesPerSession: 0,
    todayPageviews: 0,
    todayVisitors: 0,
    prevPageviews: 0,
    prevVisitors: 0,
    pageviewsDeltaPct: null,
    visitorsDeltaPct: null,
    byDay: fillDays(rangeDays(range), []),
    devices: [],
    sources: [],
    langs: [],
    topPaths: [],
    recent: [],
    lastVisitAt: null,
  };
}
