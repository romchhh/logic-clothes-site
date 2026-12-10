"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  AnalyticsRange,
  AnalyticsSummary,
} from "@/lib/siteAnalytics";

const RANGES: Array<{ id: AnalyticsRange; label: string }> = [
  { id: "7d", label: "7 днів" },
  { id: "30d", label: "30 днів" },
  { id: "90d", label: "90 днів" },
];

const DEVICE_LABEL: Record<string, string> = {
  mobile: "Мобільні",
  desktop: "Комп’ютер",
  tablet: "Планшет",
  unknown: "Невідомо",
};

function formatDay(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("uk-UA", { day: "numeric", month: "short" });
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("uk-UA", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Delta({ value }: { value: number | null | undefined }) {
  if (value == null) {
    return <span className="text-[12px] text-gray-400">немає бази</span>;
  }
  const up = value > 0;
  const flat = value === 0;
  return (
    <span
      className={`text-[12px] font-semibold ${
        flat
          ? "text-gray-400"
          : up
            ? "text-emerald-700 dark:text-emerald-300"
            : "text-rose-700 dark:text-rose-300"
      }`}
    >
      {flat ? "0%" : `${up ? "+" : ""}${value}%`}
      <span className="ml-1 font-normal text-gray-400">до попер.</span>
    </span>
  );
}

export default function AnalyticsDashboard() {
  const [range, setRange] = useState<AnalyticsRange>("30d");
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async (nextRange: AnalyticsRange, soft = false) => {
    if (!soft) setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/analytics?range=${encodeURIComponent(nextRange)}`,
        { credentials: "include", cache: "no-store" }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(body.message || `HTTP ${res.status}`);
      }
      const json = (await res.json()) as AnalyticsSummary;
      setData(json);
      setUpdatedAt(new Date());
    } catch (e) {
      console.error(e);
      setError(
        e instanceof Error ? e.message : "Не вдалося завантажити аналітику"
      );
      if (!soft) setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(range);
  }, [range, load]);

  useEffect(() => {
    const id = window.setInterval(() => void load(range, true), 45_000);
    return () => window.clearInterval(id);
  }, [range, load]);

  const maxDayViews = Math.max(
    1,
    ...(data?.byDay.map((d) => d.pageviews) || [1])
  );
  const hasTraffic = (data?.pageviews || 0) > 0 || (data?.recent.length || 0) > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              className={
                range === r.id
                  ? "admin-btn-mint !h-9"
                  : "admin-btn-secondary !h-9"
              }
              onClick={() => setRange(r.id)}
              disabled={loading && range === r.id}
            >
              {r.label}
            </button>
          ))}
          <button
            type="button"
            className="admin-btn-ghost !h-9"
            onClick={() => void load(range)}
            disabled={loading}
          >
            Оновити
          </button>
        </div>
        <p className="text-[12px] text-gray-400">
          {updatedAt
            ? `Оновлено ${updatedAt.toLocaleTimeString("uk-UA", {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })} · автокожні 45 с`
            : "—"}
          {data?.lastVisitAt
            ? ` · останній візит ${formatWhen(data.lastVisitAt)}`
            : ""}
        </p>
      </div>

      {error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </p>
      ) : null}

      {!loading && !hasTraffic ? (
        <div className="rounded-2xl border border-[#B7E1DF]/60 bg-[#B7E1DF]/15 px-4 py-4 text-sm text-gray-800 dark:border-[#B7E1DF]/25 dark:bg-[#B7E1DF]/10 dark:text-gray-100">
          <p className="font-semibold">Поки немає трафіку в базі</p>
          <p className="mt-1 text-[13px] leading-snug text-gray-600 dark:text-gray-300">
            Відкрийте вітрину в новій вкладці (наприклад головну або товар),
            поверніться сюди й натисніть «Оновити». Після перших переглядів
            з’являться відвідування, аудиторія й джерела.
          </p>
          <a
            href="/uk"
            target="_blank"
            rel="noreferrer"
            className="admin-btn-secondary mt-3 inline-flex !h-9"
          >
            Відкрити сайт
          </a>
        </div>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Сьогодні · відвідувачі"
          value={data?.todayVisitors}
          hint={`перегляди сторінок: ${(data?.todayPageviews ?? 0).toLocaleString("uk-UA")}`}
          loading={loading}
        />
        <Metric
          label="Відвідувачі"
          value={data?.visitors}
          hint="унікальні за період"
          loading={loading}
          delta={data?.visitorsDeltaPct}
        />
        <Metric
          label="Перегляди"
          value={data?.pageviews}
          hint="відкриття сторінок"
          loading={loading}
          delta={data?.pageviewsDeltaPct}
        />
        <Metric
          label="Сесії"
          value={data?.sessions}
          hint={`${data?.pagesPerSession ?? "—"} стор. / сесія`}
          loading={loading}
        />
      </section>

      <section className="admin-panel space-y-4 p-4 sm:p-5">
        <div>
          <h2 className="text-[15px] font-semibold text-gray-900 dark:text-white">
            По днях
          </h2>
          <p className="mt-1 text-[13px] text-gray-500 dark:text-gray-400">
            Стовпчик — перегляди · справа перегляди / унікальні відвідувачі.
          </p>
        </div>
        {loading && !data ? (
          <p className="text-sm text-gray-400">Завантаження…</p>
        ) : (
          <ul className="space-y-2">
            {(data?.byDay || []).map((row) => (
              <li
                key={row.day}
                className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3"
              >
                <span className="text-[12px] text-gray-500">
                  {formatDay(row.day)}
                </span>
                <div className="h-2.5 overflow-hidden rounded-full bg-gray-100 dark:bg-white/10">
                  <div
                    className="h-full rounded-full bg-[#7ec9c4]"
                    style={{
                      width: `${Math.max(
                        row.pageviews > 0 ? 3 : 0,
                        (row.pageviews / maxDayViews) * 100
                      )}%`,
                    }}
                  />
                </div>
                <span className="min-w-[4.75rem] text-right text-[12px] font-medium tabular-nums text-gray-800 dark:text-gray-200">
                  {row.pageviews}
                  <span className="font-normal text-gray-400">
                    {" "}
                    / {row.visitors}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="admin-panel space-y-4 p-4 sm:p-5">
          <Header
            title="Звідки прийшли"
            desc="Джерела першого заходу в сесії: Google, Instagram, прямі тощо."
          />
          {!data?.sources.length ? (
            <Empty />
          ) : (
            <ShareTable
              rows={data.sources.map((r) => ({
                key: r.source,
                name: r.label,
                primary: r.visitors,
                secondary: r.pageviews,
                share: r.share,
              }))}
              primaryLabel="Відвідувачі"
            />
          )}
        </section>

        <section className="admin-panel space-y-4 p-4 sm:p-5">
          <Header
            title="Аудиторія · пристрої"
            desc="З яких пристроїв заходять на сайт."
          />
          {!data?.devices.length ? (
            <Empty />
          ) : (
            <ShareTable
              rows={data.devices.map((r) => ({
                key: r.device,
                name: DEVICE_LABEL[r.device] || r.device,
                primary: r.visitors,
                secondary: r.pageviews,
                share: r.share,
              }))}
              primaryLabel="Відвідувачі"
            />
          )}
        </section>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="admin-panel space-y-4 p-4 sm:p-5">
          <Header title="Мова вітрини" desc="uk / en за URL." />
          {!data?.langs.length ? (
            <Empty />
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-[11px] uppercase tracking-wide text-gray-400 dark:border-white/10">
                  <th className="pb-2 font-medium">Мова</th>
                  <th className="pb-2 text-right font-medium">Відвідувачі</th>
                  <th className="pb-2 text-right font-medium">Перегляди</th>
                </tr>
              </thead>
              <tbody>
                {data.langs.map((row) => (
                  <tr
                    key={row.lang}
                    className="border-b border-gray-50 dark:border-white/[0.04]"
                  >
                    <td className="py-2.5 font-medium text-gray-900 dark:text-white">
                      {row.lang}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">
                      {row.visitors}
                    </td>
                    <td className="py-2.5 text-right tabular-nums text-gray-500">
                      {row.pageviews}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="admin-panel space-y-4 p-4 sm:p-5">
          <Header
            title="Популярні сторінки"
            desc="Які URL відкривали найчастіше."
          />
          {!data?.topPaths.length ? (
            <Empty />
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-[11px] uppercase tracking-wide text-gray-400 dark:border-white/10">
                  <th className="pb-2 font-medium">Шлях</th>
                  <th className="pb-2 text-right font-medium">Перегляди</th>
                  <th className="pb-2 text-right font-medium">Люди</th>
                </tr>
              </thead>
              <tbody>
                {data.topPaths.map((row) => (
                  <tr
                    key={row.path}
                    className="border-b border-gray-50 dark:border-white/[0.04]"
                  >
                    <td className="max-w-[14rem] truncate py-2.5 font-mono text-[12.5px] text-gray-800 dark:text-gray-200 sm:max-w-none">
                      {row.path}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">
                      {row.pageviews}
                    </td>
                    <td className="py-2.5 text-right tabular-nums text-gray-500">
                      {row.visitors}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className="admin-panel space-y-4 p-4 sm:p-5">
        <Header
          title="Останні візити"
          desc="Жива стрічка — щоб одразу бачити, що збір працює."
        />
        {!data?.recent.length ? (
          <Empty />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-[11px] uppercase tracking-wide text-gray-400 dark:border-white/10">
                  <th className="pb-2 font-medium">Час</th>
                  <th className="pb-2 font-medium">Сторінка</th>
                  <th className="pb-2 font-medium">Джерело</th>
                  <th className="pb-2 font-medium">Пристрій</th>
                  <th className="pb-2 font-medium">Мова</th>
                </tr>
              </thead>
              <tbody>
                {data.recent.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-gray-50 dark:border-white/[0.04]"
                  >
                    <td className="whitespace-nowrap py-2.5 text-[12.5px] text-gray-500">
                      {formatWhen(row.visitedAt)}
                    </td>
                    <td className="max-w-[18rem] truncate py-2.5 font-mono text-[12.5px] text-gray-800 dark:text-gray-200">
                      {row.path}
                    </td>
                    <td className="py-2.5">{row.sourceLabel}</td>
                    <td className="py-2.5 text-gray-600 dark:text-gray-300">
                      {DEVICE_LABEL[row.device] || row.device}
                    </td>
                    <td className="py-2.5 text-gray-500">{row.lang || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Header({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <h2 className="text-[15px] font-semibold text-gray-900 dark:text-white">
        {title}
      </h2>
      <p className="mt-1 text-[13px] text-gray-500 dark:text-gray-400">{desc}</p>
    </div>
  );
}

function Metric({
  label,
  value,
  hint,
  loading,
  delta,
}: {
  label: string;
  value?: number;
  hint: string;
  loading: boolean;
  delta?: number | null;
}) {
  return (
    <div className="admin-panel rounded-2xl p-4 sm:p-5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-gray-400">
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white">
        {loading && value == null
          ? "…"
          : typeof value === "number"
            ? value.toLocaleString("uk-UA")
            : "—"}
      </p>
      <p className="mt-1 text-[12px] text-gray-500">{hint}</p>
      {delta !== undefined ? (
        <div className="mt-2">
          <Delta value={delta} />
        </div>
      ) : null}
    </div>
  );
}

function ShareTable({
  rows,
  primaryLabel,
}: {
  rows: Array<{
    key: string;
    name: string;
    primary: number;
    secondary: number;
    share: number;
  }>;
  primaryLabel: string;
}) {
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium text-gray-900 dark:text-white">
              {row.name}
            </span>
            <span className="text-[12px] tabular-nums text-gray-500">
              {row.primary} {primaryLabel.toLowerCase()} · {row.share}%
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-white/10">
            <div
              className="h-full rounded-full bg-[#B7E1DF]"
              style={{ width: `${Math.max(row.share > 0 ? 4 : 0, row.share)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Empty() {
  return (
    <p className="rounded-xl border border-dashed border-gray-200 px-3 py-5 text-center text-sm text-gray-500 dark:border-white/10 dark:text-gray-400">
      Немає даних за цей період
    </p>
  );
}
