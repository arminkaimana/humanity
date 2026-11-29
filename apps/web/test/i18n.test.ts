import { describe, expect, it } from "vitest";
import { CATEGORIES, CONSENT_KEYS } from "@humanity/sdk";
import { en } from "../src/i18n/en";
import { ru } from "../src/i18n/ru";
import { es } from "../src/i18n/es";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("locale completeness", () => {
  const keys = Object.keys(en).sort();
  for (const [name, dict] of [["ru", ru], ["es", es]] as const) {
    it(`${name} has exactly the English keys`, () => {
      expect(Object.keys(dict).sort()).toEqual(keys);
    });
    it(`${name} has no empty strings and keeps every placeholder`, () => {
      for (const k of keys) {
        const v = (dict as Record<string, string>)[k]!;
        expect(v.trim().length, k).toBeGreaterThan(0);
        expect(placeholders(v), k).toEqual(placeholders((en as Record<string, string>)[k]!));
      }
    });
    it(`${name} is actually translated (not copied from English)`, () => {
      const same = keys.filter((k) => (dict as Record<string, string>)[k] === (en as Record<string, string>)[k] && !["app.name"].includes(k));
      expect(same.length).toBeLessThan(keys.length * 0.03);
    });
  }
  it("covers every protocol category and consent", () => {
    for (const c of CATEGORIES) expect(en).toHaveProperty(`category.${c}`);
    for (const c of CONSENT_KEYS) expect(en).toHaveProperty(`consent.${c}`);
  });
  it("keeps the homepage headings exactly as Specification Section 5.3", () => {
    expect(en["home.title"]).toBe("Leave something for those who have not yet been born.");
    expect(en["home.subtitle"]).toBe("A decentralized archive of human memory, designed to outlive its creators.");
    expect(en["home.ctaWrite"]).toBe("Write to the Future");
    expect(en["home.ctaExplore"]).toBe("Explore Humanity");
  });
  it("never claims a message is verified human", () => {
    for (const dict of [en, ru, es]) for (const v of Object.values(dict)) expect(v).not.toMatch(/\bverified human\b(?!”)/i);
  });
});
