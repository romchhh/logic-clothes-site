"use client";

type Props = {
  open: boolean;
  label?: string;
  /** 0–100 when known */
  progress?: number | null;
  /** When true, sits above media editor (z-index). */
  elevated?: boolean;
};

export default function AdminUploadPreloader({
  open,
  label = "Завантаження…",
  progress = null,
  elevated = false,
}: Props) {
  if (!open) return null;
  const pct =
    typeof progress === "number" && Number.isFinite(progress)
      ? Math.max(0, Math.min(100, Math.round(progress)))
      : null;

  return (
    <div
      className={`admin-upload-preloader${elevated ? " is-elevated" : ""}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="admin-upload-preloader-card">
        <span className="admin-upload-spinner" aria-hidden="true" />
        <p className="admin-upload-preloader-label">{label}</p>
        {pct != null ? (
          <div className="admin-upload-progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div
              className="admin-upload-progress-bar"
              style={{ width: `${pct}%` }}
            />
            <span className="admin-upload-progress-pct">{pct}%</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
