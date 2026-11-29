/** Pure text helpers shared by the form and tests. They mirror the protocol's submission normalization (Section 8.5). */

/** CRLF/CR to LF, NFC, trim: the same normalization the SDK applies once before canonicalization. */
export function normalizeDraftText(text: string): string {
  return text.replace(/\r\n?/g, "\n").normalize("NFC").trim();
}

/** Number of Unicode code points (not UTF-16 code units). "😀" counts as one. */
export function codePointCount(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

export interface ContentMeasure {
  codePoints: number;
  bytes: number;
  tooShort: boolean;
  tooLong: boolean;
  tooLarge: boolean;
}

export const CONTENT_MIN = 20;
export const CONTENT_MAX = 2000;
export const CONTENT_MAX_BYTES = 8192;

export function measureContent(raw: string): ContentMeasure {
  const text = normalizeDraftText(raw);
  const codePoints = codePointCount(text);
  const bytes = utf8Length(text);
  return { codePoints, bytes, tooShort: codePoints < CONTENT_MIN, tooLong: codePoints > CONTENT_MAX, tooLarge: bytes > CONTENT_MAX_BYTES };
}

export const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;

export function isLanguageTag(tag: string): boolean {
  return tag.length <= 35 && LANGUAGE_TAG.test(tag);
}

const LATIN_HINTS: [string, string[]][] = [
  ["es", ["que", "los", "las", "del", "para", "una", "por", "con", "como", "pero", "muy", "tu", "nosotros", "futuro", "vida", "es", "el", "y"]],
  ["en", ["the", "and", "you", "that", "with", "for", "this", "are", "have", "will", "future", "life", "of", "to", "is"]],
  ["pt", ["que", "não", "uma", "para", "com", "você", "vocês", "muito", "futuro", "vida", "os", "as", "do", "da", "é"]],
  ["fr", ["les", "des", "une", "pour", "avec", "vous", "nous", "est", "pas", "que", "avenir", "vie", "et", "le", "la"]],
  ["de", ["und", "die", "der", "das", "nicht", "ist", "ich", "sie", "wir", "mit", "für", "zukunft", "leben", "ein"]],
  ["it", ["che", "non", "per", "una", "con", "sono", "gli", "della", "futuro", "vita", "il", "e", "di"]],
];

/**
 * Suggests a BCP 47 language for message text. A heuristic only: the author always confirms or corrects it.
 * Returns `fallback` when the text gives no clear signal.
 */
export function suggestLanguage(text: string, fallback: string): string {
  const sample = text.slice(0, 2000);
  const count = (re: RegExp) => (sample.match(re) ?? []).length;
  const scripts: [string, number][] = [
    ["cyrl", count(/\p{Script=Cyrillic}/gu)],
    ["latn", count(/\p{Script=Latin}/gu)],
    ["ar", count(/\p{Script=Arabic}/gu)],
    ["he", count(/\p{Script=Hebrew}/gu)],
    ["el", count(/\p{Script=Greek}/gu)],
    ["hi", count(/\p{Script=Devanagari}/gu)],
    ["th", count(/\p{Script=Thai}/gu)],
    ["hy", count(/\p{Script=Armenian}/gu)],
    ["ka", count(/\p{Script=Georgian}/gu)],
    ["ko", count(/\p{Script=Hangul}/gu)],
    ["ja", count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)],
    ["zh", count(/\p{Script=Han}/gu)],
  ];
  scripts.sort((a, b) => b[1] - a[1]);
  const [top, n] = scripts[0]!;
  if (n < 5) return fallback;
  if (top === "zh" && count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > 0) return "ja";
  if (top === "cyrl") {
    if (/[іїєґ]/iu.test(sample)) return "uk";
    if (/[ўі]/iu.test(sample) && !/[и]/iu.test(sample)) return "be";
    return fallback.startsWith("uk") || fallback.startsWith("be") || fallback.startsWith("bg") || fallback.startsWith("sr") ? fallback : "ru";
  }
  if (top === "latn") {
    const words = sample.toLowerCase().match(/\p{L}+/gu) ?? [];
    let best = "";
    let bestScore = 0;
    for (const [lang, hints] of LATIN_HINTS) {
      const set = new Set(hints);
      const score = words.reduce((s, w) => s + (set.has(w) ? 1 : 0), 0);
      if (score > bestScore) {
        best = lang;
        bestScore = score;
      }
    }
    if (bestScore >= 2) return best;
    return /^[a-z]{2}/i.test(fallback) ? fallback : "en";
  }
  return top;
}

const RTL_LANGUAGES = new Set(["ar", "he", "fa", "ur", "ps", "sd", "yi", "dv", "ckb", "ug"]);

export function directionOf(languageTag: string): "rtl" | "ltr" {
  return RTL_LANGUAGES.has(languageTag.split("-")[0]!.toLowerCase()) ? "rtl" : "ltr";
}

/** Groups hexadecimal for reading aloud and copying by hand: "abcd ef01 ...". */
export function groupHex(hex: string, size = 4): string {
  const clean = hex.replace(/[^0-9a-f]/gi, "").toLowerCase();
  const parts: string[] = [];
  for (let i = 0; i < clean.length; i += size) parts.push(clean.slice(i, i + size));
  return parts.join(" ");
}
