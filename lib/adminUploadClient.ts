/** Browser upload helper with progress + timeout (admin media). */

export const ADMIN_UPLOAD_MAX_BYTES = 95 * 1024 * 1024; // keep under ~100mb proxies
export const ADMIN_UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;

export function formatUploadBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export class AdminUploadError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "AdminUploadError";
    this.status = status;
  }
}

type UploadJson = {
  items?: Array<{
    url: string;
    type?: string;
    width?: number;
    height?: number;
  }>;
  urls?: string[];
  message?: string;
  error?: string;
};

/**
 * POST multipart to /api/admin/upload with upload progress.
 * Prefer XHR: fetch() has no upload progress and can hang silently on big videos.
 */
export function uploadAdminFormData(
  fd: FormData,
  opts?: {
    onProgress?: (pct: number) => void;
    timeoutMs?: number;
  }
): Promise<UploadJson> {
  const timeoutMs = opts?.timeoutMs ?? ADMIN_UPLOAD_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const fail = (message: string, status?: number) => {
      if (settled) return;
      settled = true;
      reject(new AdminUploadError(message, status));
    };

    const timer = window.setTimeout(() => {
      xhr.abort();
      fail(
        `Час очікування вийшов (${Math.round(timeoutMs / 60000)} хв). Стисніть відео або спробуйте менший файл.`
      );
    }, timeoutMs);

    xhr.open("POST", "/api/admin/upload");
    xhr.withCredentials = true;
    xhr.responseType = "text";

    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable || !opts?.onProgress) return;
      const pct = Math.max(0, Math.min(99, Math.round((e.loaded / e.total) * 100)));
      opts.onProgress(pct);
    };

    xhr.onerror = () => {
      window.clearTimeout(timer);
      fail("Мережа обірвалась під час завантаження. Спробуйте ще раз.");
    };

    xhr.onabort = () => {
      window.clearTimeout(timer);
      if (!settled) {
        fail("Завантаження скасовано.");
      }
    };

    xhr.onload = () => {
      window.clearTimeout(timer);
      if (settled) return;
      settled = true;
      opts?.onProgress?.(100);

      const status = xhr.status;
      let data: UploadJson = {};
      try {
        data = JSON.parse(xhr.responseText || "{}") as UploadJson;
      } catch {
        /* non-json body */
      }

      if (status === 413) {
        reject(
          new AdminUploadError(
            `Файл завеликий для сервера. Максимум ~${formatUploadBytes(ADMIN_UPLOAD_MAX_BYTES)}.`,
            status
          )
        );
        return;
      }
      if (status < 200 || status >= 300) {
        reject(
          new AdminUploadError(
            data.message ||
              data.error ||
              (status === 415
                ? "Формат не підтримано. Збережіть як MP4."
                : `Помилка завантаження (HTTP ${status})`),
            status
          )
        );
        return;
      }
      resolve(data);
    };

    xhr.send(fd);
  });
}
