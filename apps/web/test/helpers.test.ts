import { describe, expect, it } from "vitest";
import { availablePresets, generationsFrom, recipientFromPreset } from "../src/lib/recipient";
import { codePointCount, directionOf, groupHex, isLanguageTag, measureContent, normalizeDraftText, suggestLanguage } from "../src/lib/text";
import { parseReceiptFragment, receiptFragment, receiptUrl } from "../src/lib/receiptLink";
import { COUNTRY_CODES } from "../src/lib/countries";

describe("recipient mapping", () => {
  it("maps symbolic presets to null years", () => {
    expect(recipientFromPreset("next_generation", null, 2026)).toEqual({ ok: true, recipient: { type: "next_generation", year: null } });
    expect(recipientFromPreset("all_future_generations", "3000", 2026)).toEqual({ ok: true, recipient: { type: "all_future_generations", year: null } });
  });
  it("maps year presets and custom years to future_year", () => {
    expect(recipientFromPreset("2050", null, 2026)).toEqual({ ok: true, recipient: { type: "future_year", year: 2050 } });
    expect(recipientFromPreset("3000", null, 2026)).toEqual({ ok: true, recipient: { type: "future_year", year: 3000 } });
    expect(recipientFromPreset("custom", " 2345 ", 2026)).toEqual({ ok: true, recipient: { type: "future_year", year: 2345 } });
  });
  it("rejects invalid custom years", () => {
    expect(recipientFromPreset("custom", "", 2026)).toEqual({ ok: false, error: "year_required" });
    expect(recipientFromPreset("custom", "20x0", 2026)).toEqual({ ok: false, error: "year_invalid" });
    expect(recipientFromPreset("custom", "2026", 2026)).toEqual({ ok: false, error: "year_not_future" });
    expect(recipientFromPreset("custom", "100000", 2026)).toEqual({ ok: false, error: "year_too_large" });
    expect(recipientFromPreset("2050", null, 2050)).toEqual({ ok: false, error: "year_not_future" });
  });
  it("offers only presets still in the future", () => {
    expect(availablePresets(2026)).toEqual(["next_generation", "2050", "2100", "2200", "2500", "3000", "custom", "all_future_generations"]);
    expect(availablePresets(2150)).toEqual(["next_generation", "2200", "2500", "3000", "custom", "all_future_generations"]);
  });
  it("computes relative generations", () => {
    expect(generationsFrom(2050, 2026)).toBe(1);
    expect(generationsFrom(2100, 2026)).toBe(3);
    expect(generationsFrom(3000, 2026)).toBe(39);
  });
});

describe("text helpers", () => {
  it("counts code points, not UTF-16 units", () => {
    expect(codePointCount("😀😀")).toBe(2);
    expect("😀😀".length).toBe(4);
    expect(codePointCount("привет")).toBe(6);
  });
  it("normalizes like the protocol submission step", () => {
    expect(normalizeDraftText("  a\r\nb\rc  ")).toBe("a\nb\nc");
    expect(normalizeDraftText("é")).toBe("é");
  });
  it("measures content limits", () => {
    expect(measureContent("short").tooShort).toBe(true);
    expect(measureContent("x".repeat(20)).tooShort).toBe(false);
    expect(measureContent("x".repeat(2001)).tooLong).toBe(true);
    expect(measureContent("😀".repeat(2000)).tooLarge).toBe(false);
    expect(measureContent("😀".repeat(2000)).bytes).toBe(8000);
    expect(measureContent("ࠀ".repeat(2000)).tooLarge).toBe(false);
  });
  it("validates BCP 47 shapes", () => {
    expect(isLanguageTag("en")).toBe(true);
    expect(isLanguageTag("pt-BR")).toBe(true);
    expect(isLanguageTag("e")).toBe(false);
    expect(isLanguageTag("en_US")).toBe(false);
  });
  it("suggests languages from script and common words", () => {
    expect(suggestLanguage("Дорогие потомки, мы надеемся, что вы живёте в мире.", "en")).toBe("ru");
    expect(suggestLanguage("Querida humanidad del futuro, espero que la vida sea buena para todos.", "en")).toBe("es");
    expect(suggestLanguage("Dear future, I hope that you are well and that life is kind.", "ru")).toBe("en");
    expect(suggestLanguage("こんにちは、未来の皆さん。", "en")).toBe("ja");
    expect(suggestLanguage("abc", "es")).toBe("es");
  });
  it("detects right-to-left languages", () => {
    expect(directionOf("ar")).toBe("rtl");
    expect(directionOf("he-IL")).toBe("rtl");
    expect(directionOf("ru")).toBe("ltr");
  });
  it("groups hex", () => {
    expect(groupHex("00112233445566778899aabbccddeeff")).toBe("0011 2233 4455 6677 8899 aabb ccdd eeff");
  });
});

describe("receipt links", () => {
  const id = "0123456789abcdef0123456789abcdef";
  const secret = "q3Jx_0-AbcdEfghIjklMnopQrstUvwxYz0123456789A";
  it("keeps the secret in the fragment", () => {
    const url = receiptUrl("https://example.org", id, secret);
    expect(url).toBe(`https://example.org/receipt#${id}.${secret}`);
    expect(new URL(url).search).toBe("");
    expect(parseReceiptFragment(receiptFragment(id, secret))).toEqual({ id, secret });
  });
  it("rejects malformed fragments", () => {
    expect(parseReceiptFragment("#nothex.secret")).toBeNull();
    expect(parseReceiptFragment("")).toBeNull();
  });
});

describe("countries", () => {
  it("lists unique ISO 3166-1 alpha-2 codes", () => {
    expect(COUNTRY_CODES.length).toBe(249);
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(COUNTRY_CODES.every((c) => /^[A-Z]{2}$/.test(c))).toBe(true);
  });
});
