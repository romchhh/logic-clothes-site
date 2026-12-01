/** UA phone helpers — display + collect as E.164 (+380…). */

const UA_CC = "380";

/** National mobile part (9 digits after 380). */
function nationalDigits(raw: string): string {
  let digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";

  if (digits.startsWith(UA_CC)) {
    digits = digits.slice(3);
  } else if (digits.startsWith("80")) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  return digits.slice(0, 9);
}

/** Controlled input: always shows `+380 …` while typing. */
export function formatUaPhoneInput(raw: string): string {
  const national = nationalDigits(raw);
  if (!national) {
    const trimmed = String(raw || "").trim();
    // Keep the prefix visible once the user started typing / focused the field.
    if (
      !trimmed ||
      trimmed === "+" ||
      trimmed === "+3" ||
      trimmed === "+38" ||
      trimmed === "+380" ||
      trimmed === "+380 "
    ) {
      return trimmed ? "+380 " : "";
    }
    return "+380 ";
  }

  let out = `+${UA_CC}`;
  out += ` ${national.slice(0, 2)}`;
  if (national.length > 2) out += ` ${national.slice(2, 5)}`;
  if (national.length > 5) out += ` ${national.slice(5, 7)}`;
  if (national.length > 7) out += ` ${national.slice(7, 9)}`;
  return out;
}

/** Ensure empty / cleared fields start with the UA prefix. */
export function ensureUaPhonePrefix(raw: string): string {
  const formatted = formatUaPhoneInput(raw);
  return formatted || "+380 ";
}

/** True when only the country code / empty prefix is present. */
export function isUaPhonePrefixOnly(raw: string): boolean {
  return nationalDigits(raw).length === 0;
}

/** Digits only, with country code: `380XXXXXXXXX`. */
export function normalizeUaPhoneDigits(raw: string): string {
  const national = nationalDigits(raw);
  if (!national) return "";
  return `${UA_CC}${national}`;
}

/** E.164 for storage / CRM / ads: `+380XXXXXXXXX`. */
export function toInternationalUaPhone(raw: string): string {
  const digits = normalizeUaPhoneDigits(raw);
  return digits ? `+${digits}` : "";
}

/** Full UA mobile: 380 + 9 digits. */
export function isValidUaPhone(raw: string): boolean {
  const digits = normalizeUaPhoneDigits(raw);
  return digits.length === 12 && digits.startsWith(UA_CC);
}
