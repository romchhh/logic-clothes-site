"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { Locale } from "@/lib/i18n/config";

const VISITOR_KEY = "lc_vid";
const SESSION_KEY = "lc_sid";
const SESSION_TS_KEY = "lc_sid_ts";
const LANDING_REF_KEY = "lc_land_ref";
const LANDING_UTM_KEY = "lc_land_utm";
const SESSION_MS = 30 * 60 * 1000;

function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function getVisitorId(): string {
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (existing) return existing;
    const id = uuid();
    localStorage.setItem(VISITOR_KEY, id);
    return id;
  } catch {
    return uuid();
  }
}

function touchSession(): string {
  try {
    const now = Date.now();
    const prev = sessionStorage.getItem(SESSION_KEY);
    const ts = Number(sessionStorage.getItem(SESSION_TS_KEY) || 0);
    if (prev && now - ts < SESSION_MS) {
      sessionStorage.setItem(SESSION_TS_KEY, String(now));
      return prev;
    }
    const id = uuid();
    sessionStorage.setItem(SESSION_KEY, id);
    sessionStorage.setItem(SESSION_TS_KEY, String(now));
    // New session → reset landing attribution.
    sessionStorage.removeItem(LANDING_REF_KEY);
    sessionStorage.removeItem(LANDING_UTM_KEY);
    return id;
  } catch {
    return uuid();
  }
}

function detectDevice(): string {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent || "";
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return "mobile";
  return "desktop";
}

function captureLanding(searchParams: URLSearchParams | null) {
  try {
    if (!sessionStorage.getItem(LANDING_REF_KEY)) {
      sessionStorage.setItem(LANDING_REF_KEY, document.referrer || "");
    }
    if (!sessionStorage.getItem(LANDING_UTM_KEY)) {
      sessionStorage.setItem(
        LANDING_UTM_KEY,
        JSON.stringify({
          utmSource: searchParams?.get("utm_source") || "",
          utmMedium: searchParams?.get("utm_medium") || "",
          utmCampaign: searchParams?.get("utm_campaign") || "",
        })
      );
    }
  } catch {
    /* private mode */
  }
}

function readLanding(): {
  referrer: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
} {
  try {
    const referrer =
      sessionStorage.getItem(LANDING_REF_KEY) ?? document.referrer ?? "";
    const raw = sessionStorage.getItem(LANDING_UTM_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        utmSource?: string;
        utmMedium?: string;
        utmCampaign?: string;
      };
      return {
        referrer,
        utmSource: parsed.utmSource || "",
        utmMedium: parsed.utmMedium || "",
        utmCampaign: parsed.utmCampaign || "",
      };
    }
  } catch {
    /* ignore */
  }
  return {
    referrer: typeof document !== "undefined" ? document.referrer || "" : "",
    utmSource: "",
    utmMedium: "",
    utmCampaign: "",
  };
}

export default function SiteAnalyticsBeacon({ lang }: { lang: Locale }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastKey = useRef("");

  useEffect(() => {
    if (!pathname || pathname.startsWith("/admin")) return;

    const qs = searchParams?.toString() || "";
    const key = `${pathname}?${qs}`;
    if (lastKey.current === key) return;
    lastKey.current = key;

    // Survive React Strict Mode remount (ref resets, storage does not).
    try {
      const stampKey = `lc_pv:${key}`;
      const prev = Number(sessionStorage.getItem(stampKey) || 0);
      if (Date.now() - prev < 2500) return;
      sessionStorage.setItem(stampKey, String(Date.now()));
    } catch {
      /* ignore */
    }

    const sessionId = touchSession();
    captureLanding(searchParams);
    const landing = readLanding();

    const payload = {
      path: pathname,
      referrer: landing.referrer,
      visitorId: getVisitorId(),
      sessionId,
      lang,
      device: detectDevice(),
      utmSource: landing.utmSource || searchParams?.get("utm_source") || "",
      utmMedium: landing.utmMedium || searchParams?.get("utm_medium") || "",
      utmCampaign:
        landing.utmCampaign || searchParams?.get("utm_campaign") || "",
    };

    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 8000);

    void fetch("/api/analytics/collect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
      signal: ctrl.signal,
    })
      .catch(() => undefined)
      .finally(() => window.clearTimeout(timer));
  }, [pathname, searchParams, lang]);

  return null;
}
