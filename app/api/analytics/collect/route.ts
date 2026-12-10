import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/adminAuth";
import {
  classifyTrafficSource,
  isAnalyticsBotUserAgent,
  recordPageview,
} from "@/lib/siteAnalytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VISITOR_COOKIE = "lc_vid";
const recent = new Map<string, number>();

function tooFrequent(key: string): boolean {
  const now = Date.now();
  const prev = recent.get(key) || 0;
  if (now - prev < 1200) return true;
  recent.set(key, now);
  if (recent.size > 5000) {
    for (const [k, t] of recent) {
      if (now - t > 60_000) recent.delete(k);
    }
  }
  return false;
}

function jsonOk(
  body: Record<string, unknown>,
  visitorId?: string
): NextResponse {
  const res = NextResponse.json(body);
  if (visitorId) {
    res.cookies.set({
      name: VISITOR_COOKIE,
      value: visitorId.slice(0, 64),
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
    });
  }
  return res;
}

export async function POST(request: NextRequest) {
  try {
    // Own admin browsing should not inflate audience numbers.
    if (isAdminAuthenticated(request)) {
      return NextResponse.json({ ok: true, skipped: "admin" });
    }

    const ua = request.headers.get("user-agent");
    if (isAnalyticsBotUserAgent(ua)) {
      return NextResponse.json({ ok: true, skipped: "bot" });
    }

    let body: Record<string, unknown> = {};
    const raw = await request.text();
    if (raw) {
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return NextResponse.json({ error: "invalid_json" }, { status: 400 });
      }
    }
    const path = String(body.path || "").trim();
    const cookieVisitor = request.cookies.get(VISITOR_COOKIE)?.value?.trim() || "";
    const bodyVisitor = String(body.visitorId || "").trim();
    const visitorId = (cookieVisitor || bodyVisitor).slice(0, 64);
    const sessionId = String(body.sessionId || "").trim().slice(0, 64);
    if (!path.startsWith("/") || !visitorId || !sessionId) {
      return NextResponse.json({ error: "invalid" }, { status: 400 });
    }
    if (path.startsWith("/admin") || path.startsWith("/api")) {
      return NextResponse.json({ ok: true, skipped: true });
    }
    if (tooFrequent(`${visitorId}:${path}`)) {
      return jsonOk({ ok: true, deduped: true }, visitorId);
    }

    const referrer = String(body.referrer || "").trim() || null;
    let referrerHost: string | null = null;
    if (referrer) {
      try {
        referrerHost = new URL(referrer).hostname;
      } catch {
        referrerHost = null;
      }
    }

    const siteHost = request.nextUrl.hostname;
    const utmSource = String(body.utmSource || "").trim() || null;
    const source = classifyTrafficSource({
      referrerHost,
      utmSource,
      siteHost,
    });

    await recordPageview({
      path: path.slice(0, 500),
      referrer,
      referrerHost,
      source,
      visitorId,
      sessionId,
      lang: String(body.lang || "").trim() || null,
      device: String(body.device || "").trim() || null,
      utmSource,
      utmMedium: String(body.utmMedium || "").trim() || null,
      utmCampaign: String(body.utmCampaign || "").trim() || null,
    });

    return jsonOk({ ok: true }, visitorId);
  } catch (error) {
    console.error("[POST /api/analytics/collect]", error);
    return NextResponse.json({ error: "collect_failed" }, { status: 500 });
  }
}
