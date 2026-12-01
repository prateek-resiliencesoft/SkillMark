/**
 * Client-safe phone helpers (no server-only imports).
 * WhatsApp delivery requires E.164 with a leading +.
 */

const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Normalises a phone to `+<country><number>` (WhatsApp needs a country code).
 * Returns null when it isn't a plausible phone number.
 */
export function normalisePhone(
  raw: string,
  defaultCountryCode?: string,
): { phone: string | null; assumedCountry: boolean } {
  const hasPlus = raw.trim().startsWith("+") || raw.trim().startsWith("00");
  let d = digits(raw);
  if (raw.trim().startsWith("00")) d = d.slice(2);
  if (d.length < 8 || d.length > 15) return { phone: null, assumedCountry: false };
  if (hasPlus) return { phone: `+${d}`, assumedCountry: false };

  const cc = digits(defaultCountryCode ?? "");
  if (cc && d.startsWith(cc) && d.length > cc.length + 7) return { phone: `+${d}`, assumedCountry: false };
  if (cc) return { phone: `+${cc}${d.replace(/^0+/, "")}`, assumedCountry: true };
  return { phone: d, assumedCountry: false };
}
