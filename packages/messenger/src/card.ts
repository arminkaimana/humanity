/**
 * Contact cards (HIP-0003 Section 5): `humanity://contact/{base64url(JCS({ v: 2, id, relays }))}`, shown as a QR
 * code or shared as a link. `id` is the key_id of the person's messaging key: the key itself (a composite
 * post-quantum key of 1984 bytes, HIP-0004) is fetched from the relay with the key packages and checked against it.
 * A card carries no name: whoever saves a contact names it on their own device.
 */
import { canonicalize, fromBase64url, toBase64url, utf8, fromUtf8, v2 } from "@humanity/protocol";

export interface ContactCard {
  /** The person's or bot's identifier: the key_id of their messaging key, 64 lowercase hex characters. */
  key: string;
  /** Relays where they read messages, 1..5. */
  relays: string[];
}

const PREFIX = "humanity://contact/";

export function contactLink(card: ContactCard): string {
  return PREFIX + toBase64url(utf8(canonicalize({ v: 2, id: card.key, relays: card.relays })));
}

/** Reads a card from a link or from text containing one. Returns null when it is not a valid card. */
export function parseContactLink(text: string): ContactCard | null {
  const m = /humanity:\/\/contact\/([A-Za-z0-9_-]{20,2000})/.exec(text);
  if (!m) return null;
  try {
    const value = v2.parseStrictJson(fromUtf8(fromBase64url(m[1]!))) as Record<string, unknown>;
    if (value === null || typeof value !== "object" || Object.keys(value).sort().join(",") !== "id,relays,v" || value.v !== 2) return null;
    if (typeof value.id !== "string" || !/^[0-9a-f]{64}$/.test(value.id)) return null;
    const relays = value.relays;
    if (!Array.isArray(relays) || relays.length < 1 || relays.length > 5 || new Set(relays).size !== relays.length) return null;
    if (!relays.every((u) => typeof u === "string" && /^https?:\/\/[^\s?#]{1,290}$/.test(u))) return null;
    return { key: value.id, relays: relays as string[] };
  } catch {
    return null;
  }
}
