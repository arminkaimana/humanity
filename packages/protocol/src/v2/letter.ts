/**
 * Sealed letters (HIP-0002, HMP-2 Section 4.8): end-to-end encrypted events that open after a date, and only
 * for their recipients.
 *
 *   K_t      = 32 random bytes, time-locked to a drand quicknet round (tlock, age format)
 *   K_r      = 32 random bytes, wrapped for each recipient slot (X-Wing key slot or letter-code slot)
 *   K        = HKDF-SHA256(K_r || K_t, salt = none, info = "HMP:LETTER_KEY:2", 32)
 *   payload  = nonce || XChaCha20-Poly1305(K, nonce, pad(JCS(content)), aad = domain_input("HMP:LETTER:2", network 0x00 open_after))
 *
 * No primitive is defined here: X-Wing, XChaCha20-Poly1305, HKDF and SHA-256 come from the noble libraries, and the
 * time lock is supplied by the caller (the drand tlock library), so that this package stays free of network access.
 */

import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import { SEP_V2 } from "../constants.js";
import { concatBytes, fromBase64url, fromUtf8, randomBytes, toBase64url, utf8 } from "../encoding.js";
import { canonicalBytes, parseStrictJson } from "../jcs.js";
import { Issues, checkText, formatTimestamp, isRfc3339Utc, type ValidationIssue } from "../text.js";

export const LETTER_SCHEME = "hmp-letter-1" as const;

/** drand quicknet: the time-lock beacon of hmp-letter-1 (https://drand.love). */
export const DRAND_QUICKNET = {
  beacon: "drand-quicknet",
  chainHash: "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971",
  publicKey:
    "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a",
  genesisTime: 1692803367,
  period: 3,
} as const;

export const LETTER_LIMITS = {
  maxEventBytes: 65536,
  minSlots: 1,
  maxSlots: 8,
  /** Padded plaintext sizes; the payload is nonce (24) + one of these + tag (16). */
  sizeClasses: [1024, 2048, 4096, 8192, 16384, 32768] as readonly number[],
  maxTimelockBytes: 1024,
  /** age body of the time lock: 16-byte nonce, the 32-byte K_t, 16-byte tag. */
  timelockPayloadBytes: 64,
  xwingCiphertextBytes: 1120,
  xwingPublicKeyBytes: 1216,
  xwingSecretKeyBytes: 32,
  wrappedBytes: 72,
  saltBytes: 16,
  codeLength: 30,
  maxToCodePoints: 120,
  maxFromCodePoints: 120,
  maxBodyCodePoints: 10000,
  maxBodyBytes: 30000,
} as const;

export interface LetterKeySlot {
  type: "key";
  kem: "x-wing";
  enc: string;
  wrapped: string;
}
export interface LetterCodeSlot {
  type: "code";
  kdf: "hkdf-sha256";
  salt: string;
  wrapped: string;
}
export type LetterSlot = LetterKeySlot | LetterCodeSlot;

export interface LetterBody {
  scheme: typeof LETTER_SCHEME;
  open_after: string;
  timelock: { beacon: typeof DRAND_QUICKNET.beacon; chain_hash: string; round: number; ciphertext: string };
  slots: LetterSlot[];
  payload: string;
}

/** The private content inside the payload. Never part of any public object. */
export interface LetterContent {
  to: string;
  from: string | null;
  body: string;
  language: string;
  written_at: string;
}

/** Locks 32 bytes to a drand round and unlocks them once the round is public. Supplied by the caller. */
export interface TimeLock {
  /** Returns the binary (unarmored) age file. */
  lock(round: number, key: Uint8Array): Promise<Uint8Array>;
  /** Fails before the round is public. */
  unlock(round: number, ciphertext: Uint8Array): Promise<Uint8Array>;
}

export class LetterError extends Error {
  constructor(
    readonly code: "invalid_content" | "too_long" | "bad_code" | "not_recipient" | "time_locked" | "damaged",
    message: string,
  ) {
    super(message);
    this.name = "LetterError";
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Rounds and time

/** Start time of a quicknet round as RFC 3339 UTC. */
export function timeOfRound(round: number): string {
  return formatTimestamp(new Date((DRAND_QUICKNET.genesisTime + (round - 1) * DRAND_QUICKNET.period) * 1000));
}

/** The first round whose start time is at or after the given moment (whole seconds). */
export function roundAtOrAfter(date: Date): number {
  const seconds = Math.ceil(date.getTime() / 1000);
  if (seconds <= DRAND_QUICKNET.genesisTime) return 1;
  return Math.ceil((seconds - DRAND_QUICKNET.genesisTime) / DRAND_QUICKNET.period) + 1;
}

// ---------------------------------------------------------------------------------------------------------------
// Letter codes: 30 Crockford base32 characters (150 bits), written in six groups of five.

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function newLetterCode(random: (n: number) => Uint8Array = randomBytes): string {
  const bytes = random(LETTER_LIMITS.codeLength);
  let out = "";
  // Rejection-free: 32 divides 256, so taking each byte mod 32 is uniform.
  for (const b of bytes) out += CROCKFORD[b % 32];
  return out;
}

/** Normalizes typed input (case, spaces, hyphens, I/L→1, O→0). Returns null when it is not a letter code. */
export function normalizeLetterCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  if (s.length !== LETTER_LIMITS.codeLength) return null;
  for (const ch of s) if (!CROCKFORD.includes(ch)) return null;
  return s;
}

export function formatLetterCode(code: string): string {
  return code.match(/.{1,5}/g)!.join("-");
}

// ---------------------------------------------------------------------------------------------------------------
// Keys

export interface LetterKeyPair {
  /** base64url X-Wing public key (1216 bytes). */
  publicKey: string;
  /** base64url X-Wing secret key seed (32 bytes). */
  secretKey: string;
}

export function letterKeyPair(seed?: Uint8Array): LetterKeyPair {
  const kp = ml_kem768_x25519.keygen(seed);
  return { publicKey: toBase64url(kp.publicKey), secretKey: toBase64url(kp.secretKey) };
}

/** K = HKDF-SHA256(K_r || K_t, no salt, info "HMP:LETTER_KEY:2"). */
export function deriveLetterKey(kr: Uint8Array, kt: Uint8Array): Uint8Array {
  return hkdf(sha256, concatBytes(kr, kt), undefined, utf8(SEP_V2.LETTER_KEY), 32);
}

/** Wrapping key of a code slot: HKDF-SHA256(code, salt, info "HMP:LETTER_CODE:2"). */
export function deriveCodeKey(code: string, salt: Uint8Array): Uint8Array {
  return hkdf(sha256, utf8(code), salt, utf8(SEP_V2.LETTER_CODE), 32);
}

const domainInput = (sep: string, data: Uint8Array) => concatBytes(utf8(sep), new Uint8Array([0]), data);
const payloadAad = (network: string, openAfter: string) => domainInput(SEP_V2.LETTER, concatBytes(utf8(network), new Uint8Array([0]), utf8(openAfter)));
const slotAad = (bound: Uint8Array) => domainInput(SEP_V2.LETTER_SLOT, bound);

// ---------------------------------------------------------------------------------------------------------------
// Padding

export function padLetter(data: Uint8Array): Uint8Array {
  const size = LETTER_LIMITS.sizeClasses.find((c) => c >= data.length + 1);
  if (size === undefined) throw new LetterError("too_long", "The letter is too long");
  const out = new Uint8Array(size);
  out.set(data);
  out[data.length] = 0x80;
  return out;
}

export function unpadLetter(padded: Uint8Array): Uint8Array {
  let i = padded.length - 1;
  while (i >= 0 && padded[i] === 0) i--;
  if (i < 0 || padded[i] !== 0x80) throw new LetterError("damaged", "Invalid padding");
  return padded.slice(0, i);
}

// ---------------------------------------------------------------------------------------------------------------
// Content

const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;

export function validateLetterContent(value: unknown): ValidationIssue[] {
  const issues = new Issues();
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    issues.add("$", "type", "Expected object");
    return issues.list;
  }
  const c = value as Record<string, unknown>;
  issues.exactKeys("$", c, ["to", "from", "body", "language", "written_at"]);
  checkText(issues, "$.to", c.to, { min: 1, max: LETTER_LIMITS.maxToCodePoints, multiline: false });
  if (c.from !== null) checkText(issues, "$.from", c.from, { min: 1, max: LETTER_LIMITS.maxFromCodePoints, multiline: false });
  checkText(issues, "$.body", c.body, { min: 1, max: LETTER_LIMITS.maxBodyCodePoints, maxBytes: LETTER_LIMITS.maxBodyBytes, multiline: true });
  if (typeof c.language !== "string" || c.language.length > 35 || !LANGUAGE_PATTERN.test(c.language)) issues.add("$.language", "format", "Expected BCP 47 language tag");
  if (!isRfc3339Utc(c.written_at)) issues.add("$.written_at", "format", "Expected RFC 3339 UTC timestamp");
  return issues.list;
}

// ---------------------------------------------------------------------------------------------------------------
// Validity of the event body (HMP-2 Section 4.8). Context-free, like every validity rule.

const B64 = /^[A-Za-z0-9_-]*$/;

/** Checks a canonical base64url value and the length of what it decodes to. */
export function b64Length(issues: Issues, path: string, value: unknown, allowed: (n: number) => boolean, what: string): Uint8Array | null {
  if (typeof value !== "string" || !B64.test(value)) {
    issues.add(path, "format", "Expected base64url");
    return null;
  }
  let bytes: Uint8Array;
  try {
    bytes = fromBase64url(value);
  } catch {
    issues.add(path, "format", "Expected canonical base64url");
    return null;
  }
  if (!allowed(bytes.length)) {
    issues.add(path, "length", `Unexpected length for ${what}`);
    return null;
  }
  return bytes;
}

const AGE_LINE = /^[A-Za-z0-9+/]{1,64}$/;
const AGE_MAC = /^[A-Za-z0-9+/]{43}$/;

/**
 * The time-lock ciphertext is a binary age file with exactly one stanza, "tlock {round} {chain_hash}", whose body is
 * one 32-byte key (64 bytes of encrypted payload). Only the structure is checked; nobody can decrypt it before the round.
 */
export function checkTimelockCiphertext(bytes: Uint8Array, round: number, chainHash: string): string | null {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  const head = `age-encryption.org/v1\n-> tlock ${round} ${chainHash}\n`;
  if (!text.startsWith(head)) return "Expected an age header with one tlock stanza for this round";
  const macAt = text.indexOf("\n--- ", head.length - 1);
  if (macAt < 0) return "Missing age header MAC";
  const bodyLines = text.slice(head.length, macAt).split("\n");
  if (bodyLines.length === 0 || !bodyLines.every((l) => AGE_LINE.test(l)) || bodyLines[bodyLines.length - 1]!.length === 64) return "Invalid stanza body";
  const afterMac = text.slice(macAt + 5);
  const nl = afterMac.indexOf("\n");
  if (nl < 0 || !AGE_MAC.test(afterMac.slice(0, nl))) return "Invalid age header MAC";
  if (afterMac.length - nl - 1 !== LETTER_LIMITS.timelockPayloadBytes) return "The time lock must hold exactly one 32-byte key";
  return null;
}

export function checkLetterBody(issues: Issues, b: Record<string, unknown>, createdAt: unknown): void {
  issues.exactKeys("$.body", b, ["scheme", "open_after", "timelock", "slots", "payload"]);
  if (b.scheme !== LETTER_SCHEME) issues.add("$.body.scheme", "value", "Unsupported letter scheme");

  const tl = b.timelock;
  let round: number | null = null;
  if (typeof tl !== "object" || tl === null || Array.isArray(tl)) issues.add("$.body.timelock", "type", "Expected object");
  else {
    const t = tl as Record<string, unknown>;
    issues.exactKeys("$.body.timelock", t, ["beacon", "chain_hash", "round", "ciphertext"]);
    if (t.beacon !== DRAND_QUICKNET.beacon) issues.add("$.body.timelock.beacon", "value", "Unsupported beacon");
    if (t.chain_hash !== DRAND_QUICKNET.chainHash) issues.add("$.body.timelock.chain_hash", "value", "Unknown beacon chain");
    if (typeof t.round !== "number" || !Number.isSafeInteger(t.round) || t.round < 1) issues.add("$.body.timelock.round", "value", "Expected a positive integer");
    else round = t.round;
    const ct = b64Length(issues, "$.body.timelock.ciphertext", t.ciphertext, (n) => n > 0 && n <= LETTER_LIMITS.maxTimelockBytes, "the time lock");
    if (ct && round !== null && t.chain_hash === DRAND_QUICKNET.chainHash) {
      const problem = checkTimelockCiphertext(ct, round, DRAND_QUICKNET.chainHash);
      if (problem) issues.add("$.body.timelock.ciphertext", "timelock", problem);
    }
  }

  if (!isRfc3339Utc(b.open_after)) issues.add("$.body.open_after", "format", "Expected RFC 3339 UTC timestamp");
  else {
    if (round !== null && b.open_after !== timeOfRound(round)) issues.add("$.body.open_after", "value", "Must equal the start time of the time-lock round");
    if (isRfc3339Utc(createdAt) && !(b.open_after > createdAt)) issues.add("$.body.open_after", "value", "Must be later than created_at");
  }

  const slots = b.slots;
  if (!Array.isArray(slots) || slots.length < LETTER_LIMITS.minSlots || slots.length > LETTER_LIMITS.maxSlots) {
    issues.add("$.body.slots", "type", `Expected ${LETTER_LIMITS.minSlots}..${LETTER_LIMITS.maxSlots} slots`);
  } else {
    slots.forEach((s, i) => {
      const p = `$.body.slots[${i}]`;
      if (typeof s !== "object" || s === null || Array.isArray(s)) return issues.add(p, "type", "Expected object");
      const slot = s as Record<string, unknown>;
      if (slot.type === "key") {
        issues.exactKeys(p, slot, ["type", "kem", "enc", "wrapped"]);
        if (slot.kem !== "x-wing") issues.add(`${p}.kem`, "value", "Unsupported KEM");
        b64Length(issues, `${p}.enc`, slot.enc, (n) => n === LETTER_LIMITS.xwingCiphertextBytes, "an X-Wing ciphertext");
      } else if (slot.type === "code") {
        issues.exactKeys(p, slot, ["type", "kdf", "salt", "wrapped"]);
        if (slot.kdf !== "hkdf-sha256") issues.add(`${p}.kdf`, "value", "Unsupported KDF");
        b64Length(issues, `${p}.salt`, slot.salt, (n) => n === LETTER_LIMITS.saltBytes, "a salt");
      } else {
        return issues.add(`${p}.type`, "value", "Unknown slot type");
      }
      b64Length(issues, `${p}.wrapped`, slot.wrapped, (n) => n === LETTER_LIMITS.wrappedBytes, "a wrapped key");
    });
  }

  b64Length(issues, "$.body.payload", b.payload, (n) => LETTER_LIMITS.sizeClasses.includes(n - 40), "a padded payload");
}

// ---------------------------------------------------------------------------------------------------------------
// Sealing and opening

export interface SealOptions {
  network: string;
  content: LetterContent;
  openAfter: Date;
  /** base64url X-Wing public keys: the writer's own key and the recipients' keys. */
  recipientKeys: string[];
  /** Number of letter codes to create for people without a key. */
  codes: number;
  timeLock: TimeLock;
  /** Source of randomness; tests inject a deterministic one. */
  random?: (n: number) => Uint8Array;
}

export interface SealedLetter {
  body: LetterBody;
  /** Normalized letter codes, one per code slot. */
  codes: string[];
  /** K_t, base64url: the writer keeps it to open early or release the letter if the beacon stops. */
  timeKey: string;
}

export async function sealLetter(opts: SealOptions): Promise<SealedLetter> {
  const random = opts.random ?? randomBytes;
  const problems = validateLetterContent(opts.content);
  if (problems.length) throw new LetterError("invalid_content", problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  const slotCount = opts.recipientKeys.length + opts.codes;
  if (slotCount < LETTER_LIMITS.minSlots || slotCount > LETTER_LIMITS.maxSlots) throw new LetterError("invalid_content", `A letter has 1..${LETTER_LIMITS.maxSlots} recipients and codes`);

  const round = roundAtOrAfter(opts.openAfter);
  const openAfter = timeOfRound(round);
  const kt = random(32);
  const kr = random(32);
  const key = deriveLetterKey(kr, kt);

  const slots: LetterSlot[] = [];
  for (const pk of opts.recipientKeys) {
    const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(fromBase64url(pk, LETTER_LIMITS.xwingPublicKeyBytes), random(64));
    const nonce = random(24);
    const wrapped = concatBytes(nonce, xchacha20poly1305(sharedSecret, nonce, slotAad(cipherText)).encrypt(kr));
    slots.push({ type: "key", kem: "x-wing", enc: toBase64url(cipherText), wrapped: toBase64url(wrapped) });
  }
  const codes: string[] = [];
  for (let i = 0; i < opts.codes; i++) {
    const code = newLetterCode(random);
    const salt = random(LETTER_LIMITS.saltBytes);
    const nonce = random(24);
    const wrapped = concatBytes(nonce, xchacha20poly1305(deriveCodeKey(code, salt), nonce, slotAad(salt)).encrypt(kr));
    slots.push({ type: "code", kdf: "hkdf-sha256", salt: toBase64url(salt), wrapped: toBase64url(wrapped) });
    codes.push(code);
  }
  // Random order, so that the position of a slot says nothing about who it is for.
  const order = random(slots.length);
  const shuffled = slots.map((s, i) => ({ s, k: order[i]! * 16 + i })).sort((a, b) => a.k - b.k).map((x) => x.s);

  const nonce = random(24);
  const padded = padLetter(canonicalBytes(opts.content));
  const payload = concatBytes(nonce, xchacha20poly1305(key, nonce, payloadAad(opts.network, openAfter)).encrypt(padded));
  const timelockCiphertext = await opts.timeLock.lock(round, kt);

  return {
    body: {
      scheme: LETTER_SCHEME,
      open_after: openAfter,
      timelock: { beacon: DRAND_QUICKNET.beacon, chain_hash: DRAND_QUICKNET.chainHash, round, ciphertext: toBase64url(timelockCiphertext) },
      slots: shuffled,
      payload: toBase64url(payload),
    },
    codes,
    timeKey: toBase64url(kt),
  };
}

/** Recovers K_r from the first slot the opener can unwrap. */
export function unwrapLetterSlot(body: LetterBody, opener: { secretKey: string } | { code: string }): Uint8Array {
  if ("code" in opener) {
    const code = normalizeLetterCode(opener.code);
    if (!code) throw new LetterError("bad_code", "Not a letter code");
    for (const s of body.slots) {
      if (s.type !== "code") continue;
      const salt = fromBase64url(s.salt);
      const w = fromBase64url(s.wrapped);
      try {
        return xchacha20poly1305(deriveCodeKey(code, salt), w.subarray(0, 24), slotAad(salt)).decrypt(w.subarray(24));
      } catch {
        /* not this slot */
      }
    }
  } else {
    const sk = fromBase64url(opener.secretKey, LETTER_LIMITS.xwingSecretKeyBytes);
    for (const s of body.slots) {
      if (s.type !== "key") continue;
      const enc = fromBase64url(s.enc);
      const w = fromBase64url(s.wrapped);
      try {
        const ss = ml_kem768_x25519.decapsulate(enc, sk);
        return xchacha20poly1305(ss, w.subarray(0, 24), slotAad(enc)).decrypt(w.subarray(24));
      } catch {
        /* not this slot */
      }
    }
  }
  throw new LetterError("not_recipient", "This letter is not addressed to this key or code");
}

/**
 * Opens a letter. `time` is either K_t (base64url or bytes), which the writer keeps, or a TimeLock that unlocks the
 * beacon round once it is public.
 */
export async function openLetter(body: LetterBody, network: string, opener: { secretKey: string } | { code: string }, time: TimeLock | Uint8Array | string): Promise<LetterContent> {
  const kr = unwrapLetterSlot(body, opener);
  let kt: Uint8Array;
  if (typeof time === "string") kt = fromBase64url(time, 32);
  else if (time instanceof Uint8Array) kt = time;
  else {
    try {
      kt = await time.unlock(body.timelock.round, fromBase64url(body.timelock.ciphertext));
    } catch (e) {
      throw new LetterError("time_locked", `The letter cannot be opened yet: ${(e as Error).message}`);
    }
  }
  if (kt.length !== 32) throw new LetterError("damaged", "Invalid time key");
  const p = fromBase64url(body.payload);
  let padded: Uint8Array;
  try {
    padded = xchacha20poly1305(deriveLetterKey(kr, kt), p.subarray(0, 24), payloadAad(network, body.open_after)).decrypt(p.subarray(24));
  } catch {
    throw new LetterError("damaged", "The letter cannot be decrypted with this time key");
  }
  let content: unknown;
  try {
    content = parseStrictJson(fromUtf8(unpadLetter(padded)));
  } catch {
    throw new LetterError("damaged", "The letter content is not valid");
  }
  if (validateLetterContent(content).length) throw new LetterError("damaged", "The letter content is not valid");
  return content as LetterContent;
}
