import { fromBase64url, randomBytes, sha256, toBase64url, toHex, utf8 } from "@humanity/protocol";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export class ManualClock implements Clock {
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current);
  }
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
  set(date: Date): void {
    this.current = new Date(date);
  }
}

export function iso(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function randomId(bytes = 16): string {
  return toHex(randomBytes(bytes));
}

export function randomSecret(): string {
  return toBase64url(randomBytes(32));
}

export function hashSecret(secret: string): string {
  return toHex(sha256(utf8(`humanity-receipt-secret:${secret}`)));
}

export function hmacHex(key: string, message: string): string {
  return toHex(hmac(nobleSha256, utf8(key), utf8(message)));
}

/** Constant-time comparison of two hex strings of equal length. */
export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function isBase64url(value: string, bytes: number): boolean {
  try {
    fromBase64url(value, bytes);
    return true;
  } catch {
    return false;
  }
}

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function parseJsonColumn<T>(value: unknown): T {
  return JSON.parse(String(value)) as T;
}
