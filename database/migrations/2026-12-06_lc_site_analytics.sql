-- First-party pageview analytics for admin «Аналітика».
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
);

CREATE INDEX IF NOT EXISTS site_pageviews_visited_at_idx
  ON site_pageviews (visited_at DESC);

CREATE INDEX IF NOT EXISTS site_pageviews_visitor_visited_idx
  ON site_pageviews (visitor_id, visited_at DESC);

CREATE INDEX IF NOT EXISTS site_pageviews_source_visited_idx
  ON site_pageviews (source, visited_at DESC);
