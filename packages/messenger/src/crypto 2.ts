/**
 * The MLS cipher suite for HUMANITY (HIP-0004 Section 4.3): MLS_256_XWING_CHACHA20POLY1305_SHA256_MLDSA65, code point
 * 0xF018 as ts-mls assigns it until the IETF MLS working group assigns a final one. X-Wing (ML-KEM-768 + X25519)
 * protects recorded conversations against later decryption, and ML-DSA-65 signatures protect members against
 * impersonation.
 *
 * It runs where WebCrypto is missing (Hermes in React Native) without inventing anything: ts-mls's noble provider
 * supplies hashing, ML-DSA-65 and ChaCha20-Poly1305; HPKE comes from hpke-js with its X-Wing KEM
 * (@hpke/hybridkem-x-wing); and the HMAC, HKDF and random bytes that hpke-js would ask WebCrypto for are computed by
 * @noble/hashes, through an object handed only to those instances. The global `crypto` object is never changed.
 *
 * Suite 3 (MLS_128_DHKEMX25519_CHACHA20POLY1305_SHA256_Ed25519) stays available for the interoperability test with
 * OpenMLS, which has no ML-DSA suite yet.
 */
import { Chacha20Poly1305 } from "@hpke/chacha20poly1305";
import { CipherSuite, HkdfSha256 } from "@hpke/core";
import { DhkemX25519HkdfSha256 } from "@hpke/dhkem-x25519";
import { XWing } from "@hpke/hybridkem-x-wing";
import { randomBytes } from "@noble/hashes/utils.js";
import { hkdf, extract as hkdfExtract, expand as hkdfExpand } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import * as cipher from "@noble/ciphers/chacha.js";
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import { getCiphersuiteImpl, nobleCryptoProvider, type CiphersuiteImpl, type Hpke, type Kdf, type PrivateKey, type PublicKey } from "ts-mls";

export const MLS_CIPHER_SUITE = 0xf018 as const;
export const MLS_CIPHER_SUITE_NAME = "MLS_256_XWING_CHACHA20POLY1305_SHA256_MLDSA65" as const;
/** The classical suite 3, used only to test interoperability with OpenMLS. */
export const CLASSICAL_CIPHER_SUITE_NAME = "MLS_128_DHKEMX25519_CHACHA20POLY1305_SHA256_Ed25519" as const;

type Bytes = Uint8Array;
const u8 = (b: ArrayBuffer | ArrayBufferView): Bytes => (b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
const ab = (b: Bytes): ArrayBuffer => b.slice().buffer as ArrayBuffer;
const HASHES = { "SHA-256": sha256, "SHA-384": sha384, "SHA-512": sha512 } as const;

/**
 * The part of WebCrypto that hpke-js's HKDF uses (HMAC sign, HKDF deriveBits), computed with @noble/hashes. Anything
 * else is refused, so a missing piece fails loudly instead of silently.
 */
const hmacAndHkdf = {
  getRandomValues<T extends ArrayBufferView>(array: T): T {
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(randomBytes(array.byteLength));
    return array;
  },
  async importKey(format: string, key: ArrayBuffer, alg: string | { name: string; hash?: string | { name: string } }) {
    if (format !== "raw") throw new Error(`unsupported key format ${format}`);
    const name = typeof alg === "string" ? alg : alg.name;
    const hash = typeof alg === "string" ? undefined : typeof alg.hash === "string" ? alg.hash : alg.hash?.name;
    if (name !== "HMAC" && name !== "HKDF") throw new Error(`unsupported algorithm ${name}`);
    return { name, hash, raw: u8(key).slice() };
  },
  async sign(alg: string | { name: string }, key: { name: string; hash?: string; raw: Bytes }, data: ArrayBuffer) {
    const name = typeof alg === "string" ? alg : alg.name;
    if (name !== "HMAC" || key.name !== "HMAC") throw new Error("only HMAC signing is supported");
    const h = HASHES[key.hash as keyof typeof HASHES];
    if (!h) throw new Error(`unsupported hash ${key.hash}`);
    return ab(hmac(h, key.raw, u8(data)));
  },
  async deriveBits(alg: { name: string; hash: string | { name: string }; salt: ArrayBuffer; info: ArrayBuffer }, key: { name: string; raw: Bytes }, bits: number) {
    if (alg.name !== "HKDF" || key.name !== "HKDF") throw new Error("only HKDF derivation is supported");
    const h = HASHES[(typeof alg.hash === "string" ? alg.hash : alg.hash.name) as keyof typeof HASHES];
    if (!h) throw new Error("unsupported hash");
    return ab(hkdf(h, key.raw, u8(alg.salt), u8(alg.info), bits / 8));
  },
};

/** hpke-js algorithms look up WebCrypto lazily in `_api`; setting it first keeps them away from the global object. */
function useNoble<T extends object>(alg: T): T {
  (alg as { _api?: unknown })._api = hmacAndHkdf;
  return alg;
}

function makeHpke(postQuantum: boolean): Hpke {
  const kem = postQuantum ? useNoble(new XWing()) : new DhkemX25519HkdfSha256();
  if (!postQuantum) useNoble((kem as unknown as { _kdf: object })._kdf);
  const aead = new Chacha20Poly1305();
  const cs = new CipherSuite({ kem, kdf: useNoble(new HkdfSha256()), aead });
  const { chacha20poly1305 } = cipher;
  // Adapted from ts-mls src/crypto/implementation/hpke.ts (MIT), which wraps an hpke-js CipherSuite the same way.
  return {
    async open(privateKey, kemOutput, ciphertext, info, aad) {
      return u8(await cs.open({ recipientKey: privateKey as never, enc: ab(kemOutput), info: ab(info) }, ab(ciphertext), aad ? ab(aad) : new ArrayBuffer(0)));
    },
    async seal(publicKey, plaintext, info, aad) {
      const r = await cs.seal({ recipientPublicKey: publicKey as never, info: ab(info) }, ab(plaintext), aad ? ab(aad) : new ArrayBuffer(0));
      return { ct: u8(r.ct), enc: u8(r.enc) };
    },
    async exportSecret(publicKey, exporterContext, length, info) {
      const ctx = await cs.createSenderContext({ recipientPublicKey: publicKey as never, info: ab(info) });
      return { enc: u8(ctx.enc), secret: u8(await ctx.export(ab(exporterContext), length)) };
    },
    async importSecret(privateKey, exporterContext, kemOutput, length, info) {
      const ctx = await cs.createRecipientContext({ recipientKey: privateKey as never, info: ab(info), enc: ab(kemOutput) });
      return u8(await ctx.export(ab(exporterContext), length));
    },
    async importPrivateKey(k) {
      return (await cs.kem.deserializePrivateKey(ab(k))) as PrivateKey;
    },
    async importPublicKey(k) {
      return (await cs.kem.deserializePublicKey(ab(k))) as PublicKey;
    },
    async exportPublicKey(k) {
      return u8(await cs.kem.serializePublicKey(k as never));
    },
    async exportPrivateKey(k) {
      return u8(await cs.kem.serializePrivateKey(k as never));
    },
    async encryptAead(key, nonce, aad, plaintext) {
      return chacha20poly1305(key, nonce, aad ?? new Uint8Array()).encrypt(plaintext);
    },
    async decryptAead(key, nonce, aad, ciphertext) {
      return chacha20poly1305(key, nonce, aad ?? new Uint8Array()).decrypt(ciphertext);
    },
    async deriveKeyPair(ikm) {
      const kp = await cs.kem.deriveKeyPair(ab(ikm));
      return { privateKey: kp.privateKey as PrivateKey, publicKey: kp.publicKey as PublicKey };
    },
    async generateKeyPair() {
      const kp = await cs.kem.generateKeyPair();
      return { privateKey: kp.privateKey as PrivateKey, publicKey: kp.publicKey as PublicKey };
    },
    keyLength: aead.keySize,
    nonceLength: aead.nonceSize,
  };
}

/** The key schedule's KDF (RFC 9420 Section 8), HKDF-SHA256 from @noble/hashes. */
const kdf: Kdf = {
  async extract(salt, ikm) {
    return hkdfExtract(sha256, ikm, salt);
  },
  async expand(prk, info, len) {
    return hkdfExpand(sha256, prk, info, len);
  },
  size: 32,
};

let cached: Promise<CiphersuiteImpl> | null = null;
let cachedClassical: Promise<CiphersuiteImpl> | null = null;

/** The cipher suite implementation, created once. */
export function mlsSuite(): Promise<CiphersuiteImpl> {
  cached ??= getCiphersuiteImpl(MLS_CIPHER_SUITE_NAME, nobleCryptoProvider).then((impl) => ({ ...impl, kdf, hpke: makeHpke(true) }));
  return cached;
}

/** Suite 3, with the same pure implementations, for the OpenMLS interoperability test only. */
export function classicalMlsSuite(): Promise<CiphersuiteImpl> {
  cachedClassical ??= getCiphersuiteImpl(CLASSICAL_CIPHER_SUITE_NAME, nobleCryptoProvider).then((impl) => ({ ...impl, kdf, hpke: makeHpke(false) }));
  return cachedClassical;
}
