import { describe, expect, it } from "vitest";
import { MESSAGES, pickLocale, translator } from "../src/i18n";
import { en } from "../src/i18n/en";
import { KNOWN_REFUSALS } from "../src/logic/held";
import { CATEGORIES } from "../src/logic/compose";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("translations", () => {
  it("have identical keys and placeholders in English, Russian and Spanish", () => {
    for (const [locale, table] of Object.entries(MESSAGES)) {
      expect(Object.keys(table).sort(), locale).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(en)) {
        expect(placeholders(table[k as keyof typeof en]), `${locale} ${k}`).toEqual(placeholders(v));
        expect(table[k as keyof typeof en].trim().length, `${locale} ${k}`).toBeGreaterThan(0);
      }
    }
  });

  it("explain every relay refusal and name every category", () => {
    for (const code of KNOWN_REFUSALS) expect(`error.${code}` in en, code).toBe(true);
    for (const c of CATEGORIES) expect(`category.${c}` in en, c).toBe(true);
  });

  it("pick the device language and fill placeholders", () => {
    expect(pickLocale(["ru-RU", "en"])).toBe("ru");
    expect(pickLocale(["de-DE", "es_MX"])).toBe("es");
    expect(pickLocale(["fr"])).toBe("en");
    expect(translator("es")("held.held", { date: "1 dic" })).toBe("Retenido hasta el 1 dic");
  });
});
