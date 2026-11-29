/**
 * Canonical JSON for HMP version 1.
 *
 * HMP uses the JSON Canonicalization Scheme (RFC 8785) restricted to a profile
 * that is trivially reproducible in any language:
 *
 * - Numbers MUST be integers within the IEEE 754 safe range (|n| <= 2^53 - 1).
 *   Fractions, exponents and negative zero are rejected. For such integers the
 *   RFC 8785 number serialization is the plain decimal representation.
 * - Strings MUST consist of Unicode scalar values (no unpaired surrogates).
 * - Object keys are sorted by their UTF-16 code units, as RFC 8785 requires.
 * - Duplicate keys are rejected when parsing.
 */

import { ProtocolError, isWellFormed, utf8 } from "./encoding.js";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const MAX_DEPTH = 64;

export function canonicalize(value: unknown): string {
  return serialize(value, 0);
}

export function canonicalBytes(value: unknown): Uint8Array {
  return utf8(canonicalize(value));
}

function serialize(value: unknown, depth: number): string {
  if (depth > MAX_DEPTH) throw new ProtocolError("json_too_deep", "JSON nesting exceeds limit");
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || Object.is(value, -0)) {
      throw new ProtocolError("json_number", `Unsupported number: ${value}`);
    }
    return String(value);
  }
  if (typeof value === "string") {
    if (!isWellFormed(value)) throw new ProtocolError("invalid_unicode", "String contains unpaired surrogates");
    // For well-formed strings JSON.stringify produces exactly the RFC 8785 string serialization.
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((v) => serialize(v, depth + 1)).join(",") + "]";
  }
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new ProtocolError("json_type", "Only plain objects can be canonicalized");
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort(); // Default sort compares UTF-16 code units (RFC 8785 Section 3.2.3).
    const parts: string[] = [];
    for (const key of keys) {
      const v = obj[key];
      if (v === undefined) throw new ProtocolError("json_type", `Undefined value for key ${key}`);
      if (!isWellFormed(key)) throw new ProtocolError("invalid_unicode", "Key contains unpaired surrogates");
      parts.push(JSON.stringify(key) + ":" + serialize(v, depth + 1));
    }
    return "{" + parts.join(",") + "}";
  }
  throw new ProtocolError("json_type", `Unsupported JSON type: ${typeof value}`);
}

/**
 * Strict JSON parser for untrusted protocol objects.
 * Rejects duplicate keys, non-integer numbers, unpaired surrogates, excessive depth and trailing data.
 */
export function parseStrictJson(text: string): JsonValue {
  const parser = new StrictParser(text);
  const value = parser.parseValue(0);
  parser.skipWhitespace();
  if (parser.pos !== text.length) parser.fail("Unexpected trailing data");
  return value;
}

class StrictParser {
  pos = 0;
  constructor(private readonly text: string) {}

  fail(message: string): never {
    throw new ProtocolError("json_parse", `${message} at position ${this.pos}`);
  }

  skipWhitespace(): void {
    while (this.pos < this.text.length) {
      const c = this.text[this.pos];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") this.pos++;
      else break;
    }
  }

  parseValue(depth: number): JsonValue {
    if (depth > MAX_DEPTH) this.fail("JSON nesting exceeds limit");
    this.skipWhitespace();
    const c = this.text[this.pos];
    if (c === "{") return this.parseObject(depth);
    if (c === "[") return this.parseArray(depth);
    if (c === '"') return this.parseString();
    if (c === "-" || (c !== undefined && c >= "0" && c <= "9")) return this.parseNumber();
    if (this.text.startsWith("true", this.pos)) {
      this.pos += 4;
      return true;
    }
    if (this.text.startsWith("false", this.pos)) {
      this.pos += 5;
      return false;
    }
    if (this.text.startsWith("null", this.pos)) {
      this.pos += 4;
      return null;
    }
    return this.fail("Unexpected token");
  }

  parseObject(depth: number): JsonValue {
    this.pos++;
    const out: Record<string, JsonValue> = Object.create(null);
    const seen = new Set<string>();
    this.skipWhitespace();
    if (this.text[this.pos] === "}") {
      this.pos++;
      return { ...out };
    }
    for (;;) {
      this.skipWhitespace();
      if (this.text[this.pos] !== '"') this.fail("Expected object key");
      const key = this.parseString();
      if (seen.has(key)) this.fail(`Duplicate key "${key}"`);
      seen.add(key);
      this.skipWhitespace();
      if (this.text[this.pos] !== ":") this.fail("Expected ':'");
      this.pos++;
      out[key] = this.parseValue(depth + 1);
      this.skipWhitespace();
      const c = this.text[this.pos];
      if (c === ",") {
        this.pos++;
        continue;
      }
      if (c === "}") {
        this.pos++;
        break;
      }
      this.fail("Expected ',' or '}'");
    }
    const result: Record<string, JsonValue> = {};
    for (const k of Object.keys(out)) {
      Object.defineProperty(result, k, { value: out[k], enumerable: true, writable: true, configurable: true });
    }
    return result;
  }

  parseArray(depth: number): JsonValue {
    this.pos++;
    const out: JsonValue[] = [];
    this.skipWhitespace();
    if (this.text[this.pos] === "]") {
      this.pos++;
      return out;
    }
    for (;;) {
      out.push(this.parseValue(depth + 1));
      this.skipWhitespace();
      const c = this.text[this.pos];
      if (c === ",") {
        this.pos++;
        continue;
      }
      if (c === "]") {
        this.pos++;
        return out;
      }
      this.fail("Expected ',' or ']'");
    }
  }

  parseString(): string {
    this.pos++;
    let out = "";
    for (;;) {
      if (this.pos >= this.text.length) this.fail("Unterminated string");
      const c = this.text[this.pos]!;
      const code = c.charCodeAt(0);
      if (c === '"') {
        this.pos++;
        break;
      }
      if (code < 0x20) this.fail("Unescaped control character in string");
      if (c === "\\") {
        const e = this.text[this.pos + 1];
        this.pos += 2;
        switch (e) {
          case '"':
            out += '"';
            break;
          case "\\":
            out += "\\";
            break;
          case "/":
            out += "/";
            break;
          case "b":
            out += "\b";
            break;
          case "f":
            out += "\f";
            break;
          case "n":
            out += "\n";
            break;
          case "r":
            out += "\r";
            break;
          case "t":
            out += "\t";
            break;
          case "u": {
            const hex = this.text.slice(this.pos, this.pos + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail("Invalid unicode escape");
            out += String.fromCharCode(parseInt(hex, 16));
            this.pos += 4;
            break;
          }
          default:
            this.fail("Invalid escape sequence");
        }
        continue;
      }
      out += c;
      this.pos++;
    }
    if (!isWellFormed(out)) this.fail("String contains unpaired surrogates");
    return out;
  }

  parseNumber(): number {
    const match = /^-?(?:0|[1-9][0-9]*)/.exec(this.text.slice(this.pos));
    if (!match) this.fail("Invalid number");
    const next = this.text[this.pos + match[0].length];
    if (next === "." || next === "e" || next === "E") this.fail("Only integers are supported");
    const value = Number(match[0]);
    if (!Number.isSafeInteger(value) || match[0] === "-0") this.fail("Integer out of supported range");
    this.pos += match[0].length;
    return value;
  }
}
