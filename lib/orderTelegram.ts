import type { CheckoutPayload, DeliveryMethod, PaymentType } from "@/lib/types";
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

async function sendTelegramHtml(text: string): Promise<boolean> {
  const creds = await resolveTelegramCreds();
  if (!creds) {
    console.warn("[telegram] BOT_TOKEN or CHAT_ID missing — message not sent");
    return false;
  }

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
    // Pickup form may still send placeholders — only show if meaningful.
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

  return sendTelegramHtml(text);
}
