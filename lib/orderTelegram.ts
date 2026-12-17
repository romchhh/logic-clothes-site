import type { CheckoutPayload, DeliveryMethod, PaymentType } from "@/lib/types";
import { getSiteUrl } from "@/lib/i18n/seo";
import { variantLines } from "@/lib/orderVariant";
import { resolveSetting } from "@/lib/settings";
import { SITE_NAME } from "@/lib/siteContact";
import { PREPAY_AMOUNT_UAH } from "@/lib/wayforpay";

const DELIVERY_LABELS: Record<DeliveryMethod, string> = {
  nova_poshta_branch: "Нова Пошта · відділення",
  nova_poshta_locker: "Нова Пошта · поштомат",
  nova_poshta_courier: "Нова Пошта · кур’єр",
  pickup: "Самовивіз · Софіївська, 5",
  international: "Міжнародна доставка",
};

const PAYMENT_LABELS: Record<PaymentType, string> = {
  full: "Повна оплата (WayForPay)",
  prepay: `Передоплата ${PREPAY_AMOUNT_UAH} ₴ (WayForPay)`,
  pay_after: "Післяплата",
};

const TG_CAPTION_MAX = 1024;
const TG_TEXT_MAX = 3900;
const TG_MEDIA_GROUP_MAX = 10;
const VIDEO_URL_RE =
  /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp|3g2|wmv)(\?|#|$)/i;

function formatMoney(amount: number): string {
  return `${Math.round(amount).toLocaleString("uk-UA")} ₴`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clipCaption(text: string, max = TG_CAPTION_MAX): string {
  if (text.length <= max) return text;
  const marker = "\n…";
  return `${text.slice(0, max - marker.length)}${marker}`;
}

async function resolveTelegramCreds(): Promise<{
  token: string;
  chatId: string;
} | null> {
  const token = await resolveSetting("telegram_bot_token", [
    process.env.BOT_TOKEN,
  ]);
  const chatId = await resolveSetting("telegram_chat_id", [
    process.env.CHAT_ID,
  ]);
  if (!token || !chatId) return null;
  return { token, chatId };
}

async function siteBase(): Promise<string> {
  const fromSettings = await resolveSetting("site_url", [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.PUBLIC_URL,
  ]);
  return (fromSettings || getSiteUrl()).replace(/\/$/, "");
}

function absoluteMediaUrl(base: string, path: string): string | null {
  const raw = String(path || "").trim();
  if (!raw || VIDEO_URL_RE.test(raw)) return null;
  if (raw.startsWith("https://") || raw.startsWith("http://")) return raw;
  if (raw.startsWith("//")) return `https:${raw}`;
  return `${base}${raw.startsWith("/") ? raw : `/${raw}`}`;
}

function collectPhotoUrls(payload: CheckoutPayload, base: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of payload.items) {
    const abs = absoluteMediaUrl(base, item.image || "");
    if (!abs || seen.has(abs)) continue;
    seen.add(abs);
    out.push(abs);
    if (out.length >= TG_MEDIA_GROUP_MAX) break;
  }
  return out;
}

/** Split buyer comment vs «Отримувач: …» / «Recipient: …» lines. */
function splitComment(comment: string | undefined): {
  recipient: string | null;
  note: string | null;
} {
  const raw = (comment || "").trim();
  if (!raw) return { recipient: null, note: null };

  const lines = raw.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  let recipient: string | null = null;
  const noteParts: string[] = [];
  for (const line of lines) {
    const m = line.match(/^(?:Отримувач|Recipient)\s*:\s*(.+)$/i);
    if (m) {
      recipient = m[1].trim() || null;
    } else {
      noteParts.push(line);
    }
  }
  return {
    recipient,
    note: noteParts.length ? noteParts.join("\n") : null,
  };
}

function formatOrderItemsCompact(payload: CheckoutPayload): string {
  return payload.items
    .map((item, i) => {
      const name = escapeHtml(item.name);
      const variants = variantLines(item)
        .map((l) => escapeHtml(l.value))
        .filter(Boolean)
        .join(" · ");
      const lineTotal = formatMoney(item.priceNum * item.quantity);
      const mid = variants ? ` · ${variants}` : "";
      return `${i + 1}. <b>${name}</b>${mid}\n   ×${item.quantity} · ${lineTotal}`;
    })
    .join("\n");
}

function buildOrderCaption(
  payload: CheckoutPayload,
  orderId: string,
  opts?: { amountToPay?: number; paymentPaid?: boolean }
): string {
  const total = payload.items.reduce(
    (sum, item) => sum + item.priceNum * item.quantity,
    0
  );
  const paymentType = payload.paymentType || "pay_after";
  const { recipient, note } = splitComment(payload.comment);
  const isPickup = payload.deliveryMethod === "pickup";

  const payLine =
    opts?.amountToPay != null && opts.amountToPay > 0
      ? `\n💳 <b>${opts.paymentPaid ? "Оплачено" : "До оплати"}:</b> ${formatMoney(opts.amountToPay)}${
          opts.paymentPaid ? " ✅" : ""
        }`
      : "";

  const locationParts: string[] = [];
  if (payload.country) locationParts.push(escapeHtml(payload.country));
  if (payload.postalCode) locationParts.push(escapeHtml(payload.postalCode));
  if (!isPickup) {
    locationParts.push(escapeHtml(payload.city));
    locationParts.push(escapeHtml(payload.address));
  }

  const lines = [
    `🛒 <b>Замовлення · ${escapeHtml(SITE_NAME)}</b>`,
    `🆔 <code>${escapeHtml(orderId)}</code>`,
    `👤 ${escapeHtml(payload.customerName)} · ${escapeHtml(payload.phone)}`,
    payload.email ? `📧 ${escapeHtml(payload.email)}` : null,
    recipient ? `👥 ${escapeHtml(recipient)}` : null,
    `🚚 ${
      DELIVERY_LABELS[payload.deliveryMethod] ||
      escapeHtml(payload.deliveryMethod)
    }`,
    `💰 ${PAYMENT_LABELS[paymentType] || escapeHtml(paymentType)}${payLine}`,
    locationParts.length ? `📍 ${locationParts.join(" · ")}` : null,
    note ? `📝 ${escapeHtml(note)}` : null,
    "",
    `📦 <b>Товари (${payload.items.length}):</b>`,
    formatOrderItemsCompact(payload),
    "",
    `🧾 <b>Разом:</b> ${formatMoney(total)}`,
  ].filter((x): x is string => x != null);

  return clipCaption(lines.join("\n"));
}

async function sendTelegramText(
  creds: { token: string; chatId: string },
  text: string
): Promise<boolean> {
  const body =
    text.length > TG_TEXT_MAX
      ? `${text.slice(0, TG_TEXT_MAX)}\n\n…`
      : text;
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${creds.token}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: creds.chatId,
          text: body,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
      }
    );
    if (!res.ok) {
      console.error(
        "[telegram] sendMessage failed",
        res.status,
        await res.text().catch(() => "")
      );
      return false;
    }
    return true;
  } catch (err) {
    console.error("[telegram] sendMessage network error", err);
    return false;
  }
}

/** One album: photos + order details as caption on the first photo. */
async function sendOrderMediaGroup(
  creds: { token: string; chatId: string },
  photos: string[],
  caption: string
): Promise<boolean> {
  if (!photos.length) return false;

  // Telegram sendMediaGroup requires 2–10 items; single photo → sendPhoto.
  if (photos.length === 1) {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${creds.token}/sendPhoto`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: creds.chatId,
            photo: photos[0],
            caption,
            parse_mode: "HTML",
          }),
        }
      );
      if (!res.ok) {
        console.error(
          "[telegram] sendPhoto failed",
          res.status,
          await res.text().catch(() => "")
        );
        return false;
      }
      return true;
    } catch (err) {
      console.error("[telegram] sendPhoto network error", err);
      return false;
    }
  }

  const media = photos.slice(0, TG_MEDIA_GROUP_MAX).map((url, idx) => ({
    type: "photo" as const,
    media: url,
    ...(idx === 0
      ? { caption, parse_mode: "HTML" as const }
      : {}),
  }));

  try {
    const res = await fetch(
      `https://api.telegram.org/bot${creds.token}/sendMediaGroup`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: creds.chatId,
          media,
        }),
      }
    );
    if (!res.ok) {
      console.error(
        "[telegram] sendMediaGroup failed",
        res.status,
        await res.text().catch(() => "")
      );
      return false;
    }
    return true;
  } catch (err) {
    console.error("[telegram] sendMediaGroup network error", err);
    return false;
  }
}

export async function sendOrderTelegramNotification(
  payload: CheckoutPayload,
  orderId: string,
  opts?: { amountToPay?: number; paymentPaid?: boolean }
): Promise<boolean> {
  const creds = await resolveTelegramCreds();
  if (!creds) {
    console.warn("[telegram] BOT_TOKEN or CHAT_ID missing — order not sent");
    return false;
  }

  const caption = buildOrderCaption(payload, orderId, opts);

  try {
    const base = await siteBase();
    const photos = collectPhotoUrls(payload, base);
    if (photos.length) {
      const ok = await sendOrderMediaGroup(creds, photos, caption);
      if (ok) return true;
      // Photo URL rejected → still deliver the order as text.
    }
  } catch (err) {
    console.error("[telegram] media group", err);
  }

  return sendTelegramText(creds, caption);
}
