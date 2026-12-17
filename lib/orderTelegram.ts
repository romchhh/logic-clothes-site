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

const TG_MAX_LEN = 3900;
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

async function sendTelegramHtml(
  creds: { token: string; chatId: string },
  text: string
): Promise<boolean> {
  const body =
    text.length > TG_MAX_LEN
      ? `${text.slice(0, TG_MAX_LEN)}\n\n… <i>(повідомлення обрізано)</i>`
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
      const errBody = await res.text().catch(() => "");
      console.error("[telegram] send failed", res.status, errBody);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[telegram] network error", err);
    return false;
  }
}

type OrderPhoto = { url: string; caption: string };

function collectOrderPhotos(
  payload: CheckoutPayload,
  base: string
): OrderPhoto[] {
  const out: OrderPhoto[] = [];
  const seen = new Set<string>();

  payload.items.forEach((item, i) => {
    const abs = absoluteMediaUrl(base, item.image || "");
    if (!abs || seen.has(abs)) return;
    seen.add(abs);
    const variants = variantLines(item)
      .map((l) => l.value)
      .filter(Boolean)
      .join(" · ");
    const caption = [
      `${i + 1}. ${escapeHtml(item.name)}`,
      escapeHtml(variants),
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, 900);
    out.push({ url: abs, caption });
  });

  return out;
}

async function sendOrderPhotos(
  creds: { token: string; chatId: string },
  photos: OrderPhoto[]
): Promise<void> {
  if (!photos.length) return;

  // One photo → sendPhoto with caption under the image.
  if (photos.length === 1) {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${creds.token}/sendPhoto`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: creds.chatId,
            photo: photos[0].url,
            caption: photos[0].caption,
            parse_mode: "HTML",
          }),
        }
      );
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        console.error("[telegram] sendPhoto failed", res.status, errBody);
      }
    } catch (err) {
      console.error("[telegram] sendPhoto network error", err);
    }
    return;
  }

  // Album: Telegram allows up to 10; only first may carry a caption.
  for (let offset = 0; offset < photos.length; offset += TG_MEDIA_GROUP_MAX) {
    const chunk = photos.slice(offset, offset + TG_MEDIA_GROUP_MAX);
    const media = chunk.map((p, idx) => ({
      type: "photo" as const,
      media: p.url,
      ...(idx === 0
        ? {
            caption:
              chunk.length === 1
                ? p.caption
                : chunk.map((x) => x.caption).join("\n").slice(0, 1024),
            parse_mode: "HTML" as const,
          }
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
        const errBody = await res.text().catch(() => "");
        console.error("[telegram] sendMediaGroup failed", res.status, errBody);
        // Fallback: try each photo alone so one bad URL doesn't hide the rest.
        for (const p of chunk) {
          try {
            await fetch(`https://api.telegram.org/bot${creds.token}/sendPhoto`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chat_id: creds.chatId,
                photo: p.url,
                caption: p.caption,
                parse_mode: "HTML",
              }),
            });
          } catch {
            /* ignore single */
          }
        }
      }
    } catch (err) {
      console.error("[telegram] sendMediaGroup network error", err);
    }
  }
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

function formatOrderItems(payload: CheckoutPayload): string {
  return payload.items
    .map((item, i) => {
      const name = escapeHtml(item.name);
      const id = escapeHtml(item.productId);
      const variants = variantLines(item)
        .map((l) => `${escapeHtml(l.label)}: ${escapeHtml(l.value)}`)
        .join(" · ");
      const unit = formatMoney(item.priceNum);
      const lineTotal = formatMoney(item.priceNum * item.quantity);
      const bits = [
        `<b>${i + 1}. ${name}</b>`,
        `   <code>${id}</code>`,
      ];
      if (variants) bits.push(`   ${variants}`);
      bits.push(`   ×${item.quantity} · ${unit} = <b>${lineTotal}</b>`);
      return bits.join("\n");
    })
    .join("\n\n");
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

  const locationLines: string[] = [];
  if (payload.country) {
    locationLines.push(`🌍 <b>Країна:</b> ${escapeHtml(payload.country)}`);
  }
  if (payload.postalCode) {
    locationLines.push(`📮 <b>Індекс:</b> ${escapeHtml(payload.postalCode)}`);
  }
  if (!isPickup) {
    locationLines.push(`🏙️ <b>Місто:</b> ${escapeHtml(payload.city)}`);
    locationLines.push(`🏤 <b>Адреса:</b> ${escapeHtml(payload.address)}`);
  } else if (payload.city?.trim() || payload.address?.trim()) {
    const city = payload.city.trim();
    const addr = payload.address.trim();
    if (city && !/софіївськ/i.test(city)) {
      locationLines.push(`🏙️ <b>Місто:</b> ${escapeHtml(city)}`);
    }
    if (addr && !/софіївськ/i.test(addr)) {
      locationLines.push(`🏤 <b>Адреса:</b> ${escapeHtml(addr)}`);
    }
  }

  const text = `
🛒 <b>Нове замовлення · ${escapeHtml(SITE_NAME)}</b>

🆔 <b>ID:</b> <code>${escapeHtml(orderId)}</code>
🌐 <b>Мова:</b> ${(payload.locale || "uk").toUpperCase()}

👤 <b>Покупець:</b> ${escapeHtml(payload.customerName)}
📱 <b>Тел:</b> ${escapeHtml(payload.phone)}
📧 <b>Email:</b> ${escapeHtml(payload.email || "—")}${
    recipient
      ? `\n👥 <b>Отримувач:</b> ${escapeHtml(recipient)}`
      : ""
  }
🚚 <b>Доставка:</b> ${
    DELIVERY_LABELS[payload.deliveryMethod] ||
    escapeHtml(payload.deliveryMethod)
  }
💰 <b>Оплата:</b> ${PAYMENT_LABELS[paymentType] || escapeHtml(paymentType)}${payLine}
${locationLines.length ? `${locationLines.join("\n")}\n` : ""}📝 <b>Коментар:</b> ${escapeHtml(note || "—")}

📦 <b>Товари (${payload.items.length}):</b>
${formatOrderItems(payload)}

🧾 <b>Разом:</b> ${formatMoney(total)}
`.trim();

  const ok = await sendTelegramHtml(creds, text);
  if (!ok) return false;

  // Photos are best-effort — text already delivered.
  try {
    const base = await siteBase();
    const photos = collectOrderPhotos(payload, base);
    await sendOrderPhotos(creds, photos);
  } catch (err) {
    console.error("[telegram] photos", err);
  }

  return true;
}
