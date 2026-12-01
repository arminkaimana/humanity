/**
 * Contact cards (HIP-0003 Section 5): `humanity://contact/{base64url(JCS({ v: 1, key, relays }))}`, shown as a QR
 * code or shared as a link. A card carries no name: whoever saves a contact names it on their own device.
 */
import { canonicalize, fromBase64url, toBase64url, utf8, fromUtf8, v2 } from "@humanity/protocol";

export interface ContactCard {
  /** The person's or bot's messaging key (Ed25519, base64url). */
  key: string;
  /** Relays where they read messages, 1..5. */
  relays: string[];
}

const PREFIX = "humanity://contact/";

export function contactLink(card: ContactCard): string {
  return PREFIX + toBase64url(utf8(canonicalize({ v: 1, key: card.key, relays: card.relays })));
}

/** Reads a card from a link or from text containing one. Returns null when it is not a valid card. */
export function parseContactLink(text: string): ContactCard | null {
  const m = /humanity:\/\/contact\/([A-Za-z0-9_-]{20,2000})/.exec(text);
  if (!m) return null;
  try {
    const value = v2.parseStrictJson(fromUtf8(fromBase64url(m[1]!))) as Record<string, unknown>;
    if (value === null || typeof value !== "object" || Object.keys(value).sort().join(",") !== "key,relays,v" || value.v !== 1) return null;
    if (!v2.isPublicKey(value.key)) return null;
    const relays = value.relays;
    if (!Array.isArray(relays) || relays.length < 1 || relays.length > 5 || new Set(relays).size !== relays.length) return null;
    if (!relays.every((u) => typeof u === "string" && /^https?:\/\/[^\s?#]{1,290}$/.test(u))) return null;
    return { key: value.key, relays: relays as string[] };
  } catch {
    return null;
  }
}
