/**
 * Moving everything personal to another device (SPECIFICATION Section 9: device-to-device transfer), without any
 * server. The app writes one encrypted file that the person sends with the system share sheet (AirDrop, Nearby Share,
 * a cable, a USB stick); the other device opens it with a one-time transfer code shown on the first device.
 *
 * Contents: notes, private letters, sealed and received letters with the letter key, memories still held or already
 * published from this device, settings, and, only if the person chooses, the author key kept in secure storage. Guardian copies are public and are not included: the
 * new device fetches them again.
 *
 * Encryption uses published, reviewed constructions from maintained libraries and nothing new: scrypt (RFC 7914,
 * @noble/hashes) derives a key from a random 100-bit code, and XChaCha20-Poly1305 (@noble/ciphers) encrypts and
 * authenticates the content. The file format and the code are bound together as associated data.
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { scrypt } from "@noble/hashes/scrypt.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { fromBase64url, toBase64url } from "@humanity/protocol";
import type { SqlDatabase } from "@humanity/database";
import type { Letter } from "./letters";
import type { Note } from "./notes";

export const TRANSFER_FORMAT = "humanity-transfer-1";
const PAYLOAD_FORMAT = "humanity-personal-1";
/**
 * scrypt cost. The code already carries 100 random bits, which no guessing can exhaust, so the key derivation only adds
 * margin; this cost keeps it to about a second on a phone (the JavaScript engine runs it without native help).
 */
const KDF = { N: 2 ** 13, r: 8, p: 1 } as const;
/** Crockford base32: no I, L, O or U, so the code survives being read aloud or typed by hand. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_CHARS = 20;

export interface PersonalData {
  format: typeof PAYLOAD_FORMAT;
  created_at: string;
  notes: Note[];
  letters: Letter[];
  held: HeldRow[];
  settings: Record<string, string>;
  device_key: string | null;
  /** Letters sealed into the network from this device, and letters received (HIP-0002). Absent in older files. */
  sealed_letters?: Record<string, unknown>[];
  received_letters?: Record<string, unknown>[];
  /** The letter key, so letters sealed with it can be read again on the new device. */
  letter_key?: string | null;
  /** The messaging key, so the new device is the same person in chats (HIP-0003). Chats themselves are not moved. */
  messaging_key?: string | null;
}

interface HeldRow {
  id: string;
  network: string;
  signed_json: string;
  created_at: string;
  hold_until: string;
  state: string;
  relay: string | null;
  result_json: string | null;
}

export interface TransferFile {
  format: typeof TRANSFER_FORMAT;
  kdf: { name: "scrypt"; N: number; r: number; p: number; salt: string };
  cipher: "xchacha20poly1305";
  nonce: string;
  ciphertext: string;
}

/** A new one-time transfer code, for example "7KQ2-M9XD-3TBR-W0HC-PZ4N". 100 random bits. */
export function newTransferCode(random: (n: number) => Uint8Array = randomBytes): string {
  // 20 characters of 5 bits each, from 13 random bytes (104 bits; the last 4 are unused).
  const bytes = random(13);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5 && out.length < CODE_CHARS) {
      bits -= 5;
      out += ALPHABET[(value >> bits) & 31];
    }
  }
  return out.match(/.{4}/g)!.join("-");
}

/** Reads a code as typed: case, spaces and dashes do not matter, and O, I and L are read as 0, 1 and 1. */
export function normalizeTransferCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (s.length !== CODE_CHARS || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return s.match(/.{4}/g)!.join("-");
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function key(code: string, salt: Uint8Array, kdf: { N: number; r: number; p: number }): Uint8Array {
  return scrypt(encoder.encode(code), salt, { N: kdf.N, r: kdf.r, p: kdf.p, dkLen: 32 });
}

export function sealTransfer(data: PersonalData, code: string, random: (n: number) => Uint8Array = randomBytes): string {
  const normalized = normalizeTransferCode(code);
  if (!normalized) throw new Error("invalid transfer code");
  const salt = random(16);
  const nonce = random(24);
  const cipher = xchacha20poly1305(key(normalized, salt, KDF), nonce, encoder.encode(TRANSFER_FORMAT));
  const file: TransferFile = {
    format: TRANSFER_FORMAT,
    kdf: { name: "scrypt", ...KDF, salt: toBase64url(salt) },
    cipher: "xchacha20poly1305",
    nonce: toBase64url(nonce),
    ciphertext: toBase64url(cipher.encrypt(encoder.encode(JSON.stringify(data)))),
  };
  return JSON.stringify(file) + "\n";
}

export class TransferError extends Error {
  constructor(readonly code: "not_transfer" | "bad_code" | "wrong_code" | "damaged") {
    super(code);
  }
}

export function openTransfer(text: string, code: string): PersonalData {
  let file: TransferFile;
  try {
    file = JSON.parse(text) as TransferFile;
  } catch {
    throw new TransferError("not_transfer");
  }
  if (file?.format !== TRANSFER_FORMAT || file.cipher !== "xchacha20poly1305" || file.kdf?.name !== "scrypt") throw new TransferError("not_transfer");
  const normalized = normalizeTransferCode(code);
  if (!normalized) throw new TransferError("bad_code");
  const { N, r, p } = file.kdf;
  // Refuse costs that would hang the phone or that are weaker than this app writes.
  if (N !== KDF.N || r !== KDF.r || p !== KDF.p) throw new TransferError("damaged");
  let plain: Uint8Array;
  try {
    const cipher = xchacha20poly1305(key(normalized, fromBase64url(file.kdf.salt, 16), file.kdf), fromBase64url(file.nonce, 24), encoder.encode(TRANSFER_FORMAT));
    plain = cipher.decrypt(fromBase64url(file.ciphertext));
  } catch {
    // Authentication failure: a wrong code, or a changed file. Both look the same, on purpose.
    throw new TransferError("wrong_code");
  }
  const data = JSON.parse(decoder.decode(plain)) as PersonalData;
  if (data?.format !== PAYLOAD_FORMAT) throw new TransferError("damaged");
  return data;
}

/** Everything personal in the database, plus the device key if the person chose to include it. */
export async function collectPersonal(db: SqlDatabase, deviceKey: string | null, now: Date, letterKey: string | null = null): Promise<PersonalData> {
  return {
    format: PAYLOAD_FORMAT,
    created_at: now.toISOString(),
    notes: await db.all<Note>("SELECT id, title, body, created_at, updated_at FROM notes ORDER BY created_at, id"),
    letters: await db.all<Letter>("SELECT id, recipient, body, created_at, open_at, opened_at FROM letters ORDER BY created_at, id"),
    held: await db.all<HeldRow>("SELECT id, network, signed_json, created_at, hold_until, state, relay, result_json FROM held_memories ORDER BY created_at, id"),
    settings: Object.fromEntries((await db.all<{ key: string; value: string }>("SELECT key, value FROM settings ORDER BY key")).map((s) => [s.key, s.value])),
    device_key: deviceKey,
    sealed_letters: await db.all<Record<string, unknown>>(`SELECT ${SEALED_COLUMNS.join(", ")} FROM sealed_letters ORDER BY created_at, id`),
    received_letters: await db.all<Record<string, unknown>>(`SELECT ${RECEIVED_COLUMNS.join(", ")} FROM received_letters ORDER BY added_at, id`),
    letter_key: letterKey,
    messaging_key: (await db.first<{ value: string }>("SELECT value FROM messenger_kv WHERE key = 'identity'"))?.value ?? null,
  };
}

const SEALED_COLUMNS = ["id", "network", "signed_json", "recipient", "body", "open_at", "codes_json", "time_key", "author_secret", "created_at", "hold_until", "state", "relay", "result_json", "opened_at"] as const;
const RECEIVED_COLUMNS = ["id", "network", "signed_json", "code", "open_at", "content_json", "added_at"] as const;

export interface ApplySummary {
  notes: number;
  letters: number;
  held: number;
  settings: number;
}

/**
 * Adds transferred data. Nothing already on this device is overwritten: items with the same identifier are kept,
 * and settings are taken only where this device has none. The device key is handled by the caller, which asks first.
 */
export async function applyPersonal(db: SqlDatabase, data: PersonalData): Promise<ApplySummary> {
  const summary: ApplySummary = { notes: 0, letters: 0, held: 0, settings: 0 };
  const lower = (title: string, body: string) => `${title}\n${body}`.normalize("NFC").toLocaleLowerCase();
  for (const n of data.notes ?? []) {
    const r = await db.run("INSERT OR IGNORE INTO notes (id, title, body, search_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", [n.id, n.title, n.body, lower(n.title, n.body), n.created_at, n.updated_at]);
    summary.notes += r.changes;
  }
  for (const l of data.letters ?? []) {
    const r = await db.run("INSERT OR IGNORE INTO letters (id, recipient, body, created_at, open_at, opened_at) VALUES (?, ?, ?, ?, ?, ?)", [l.id, l.recipient, l.body, l.created_at, l.open_at, l.opened_at]);
    summary.letters += r.changes;
  }
  for (const [table, columns, rows] of [["sealed_letters", SEALED_COLUMNS, data.sealed_letters], ["received_letters", RECEIVED_COLUMNS, data.received_letters]] as const) {
    for (const row of rows ?? []) {
      const r = await db.run(`INSERT OR IGNORE INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, columns.map((c) => (row[c] ?? null) as string | null));
      summary.letters += r.changes;
    }
  }
  for (const h of data.held ?? []) {
    const r = await db.run("INSERT OR IGNORE INTO held_memories (id, network, signed_json, created_at, hold_until, state, relay, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [h.id, h.network, h.signed_json, h.created_at, h.hold_until, h.state, h.relay, h.result_json]);
    summary.held += r.changes;
  }
  for (const [k, v] of Object.entries(data.settings ?? {})) {
    const r = await db.run("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", [k, v]);
    summary.settings += r.changes;
  }
  return summary;
}
