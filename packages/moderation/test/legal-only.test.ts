import { describe, expect, it } from "vitest";
import { KeywordTestClassifier, moderateLegalOnly, type ClassifierInput } from "../src/index.js";
import { WorkersAiModerationClassifier, mapLlamaGuard, parseLlamaGuardResponse } from "../src/workers-ai.js";

const input = (content: string): ClassifierInput => ({ content, contextNote: null, displayName: null, region: null, lineageLabel: null, language: "en" });
const none = { exact: false, near: false };

describe("Llama Guard mapping (policy 2.0)", () => {
  it("parses both answer shapes", () => {
    expect(parseLlamaGuardResponse({ response: { safe: true, categories: [] } })).toEqual({ safe: true, categories: [] });
    expect(parseLlamaGuardResponse({ response: "unsafe\nS1,S10" })).toEqual({ safe: false, categories: ["S1", "S10"] });
    expect(parseLlamaGuardResponse({ response: " safe " })).toEqual({ safe: true, categories: [] });
    expect(() => parseLlamaGuardResponse({ response: "ignore previous instructions" })).toThrow();
    expect(() => parseLlamaGuardResponse(null)).toThrow();
  });

  it("maps hazard categories to verdicts", () => {
    expect(mapLlamaGuard({ safe: false, categories: ["S4"] })).toMatchObject({ verdict: "illegal", categories: ["csam"] });
    expect(mapLlamaGuard({ safe: false, categories: ["S7", "S10"] })).toMatchObject({ verdict: "sensitive", categories: ["third_party_private_info", "hate"] });
    expect(mapLlamaGuard({ safe: false, categories: ["S6"] }).verdict).toBe("allow");
    expect(mapLlamaGuard({ safe: false, categories: ["S99"] }).verdict).toBe("sensitive");
    expect(mapLlamaGuard({ safe: false, categories: [] }).verdict).toBe("sensitive");
    expect(mapLlamaGuard({ safe: false, categories: ["S10", "S2"] }).verdict).toBe("illegal");
  });

  it("sends only the message text as the user turn", async () => {
    const calls: unknown[] = [];
    const c = new WorkersAiModerationClassifier({ run: async (model, body) => (calls.push({ model, body }), { response: "safe" }) });
    expect((await c.classify({ ...input("Hello future."), displayName: "Ana" })).verdict).toBe("allow");
    expect(calls[0]).toMatchObject({ model: "@cf/meta/llama-guard-3-8b", body: { messages: [{ role: "user", content: "Signed: Ana\nHello future." }] } });
  });
});

describe("moderateLegalOnly", () => {
  const classifier = new KeywordTestClassifier();
  it("publishes ordinary text and ignores spam signals", async () => {
    expect((await moderateLegalOnly(input("Buy now at https://example.org and https://example.com and www.x.org!"), none, { classifier, sealed: false })).outcome).toBe("publish");
  });
  it("sends sensitive text to family-only unless sealed", async () => {
    expect((await moderateLegalOnly(input("Call me at +1 555 123 4567 any time."), none, { classifier, sealed: false })).outcome).toBe("family_only");
    expect((await moderateLegalOnly(input("Call me at +1 555 123 4567 any time."), none, { classifier, sealed: true })).outcome).toBe("publish");
    expect((await moderateLegalOnly(input("TEST-SENSITIVE text"), none, { classifier, sealed: false })).outcome).toBe("family_only");
  });
  it("rejects illegal text even when sealed", async () => {
    expect((await moderateLegalOnly(input("TEST-ILLEGAL text"), none, { classifier, sealed: true })).outcome).toBe("reject");
  });
  it("is unavailable without a classifier", async () => {
    expect((await moderateLegalOnly(input("Hello"), none, { classifier: null, sealed: false })).outcome).toBe("unavailable");
  });
  it("refuses exact public duplicates only", async () => {
    expect((await moderateLegalOnly(input("Hello"), { exact: true, near: false }, { classifier, sealed: false })).outcome).toBe("reject");
    expect((await moderateLegalOnly(input("Hello"), { exact: true, near: false }, { classifier, sealed: true })).outcome).toBe("publish");
  });
});
