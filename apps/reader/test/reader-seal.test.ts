import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const html = readFileSync(join(__dirname, "../humanity-reader.html"), "utf8");
const vectors = JSON.parse(readFileSync(join(__dirname, "../../../tests/protocol-vectors/seal.json"), "utf8"));

describe("offline reader", () => {
  it("lists the hash of every inline script in its Content-Security-Policy", () => {
    const csp = /script-src ([^;]*);/.exec(html)![1]!;
    for (const m of html.matchAll(/<script id="[^"]+">([\s\S]*?)<\/script>/g)) {
      expect(csp).toContain(`'sha256-${createHash("sha256").update(m[1]!).digest("base64")}'`);
    }
  });

  it("opens sealed family messages with Web Crypto and rejects another key", async () => {
    const core = /<script id="hmp-core">([\s\S]*?)<\/script>/.exec(html)![1]!;
    const HMP = new Function(core + "\nreturn HMP;")() as {
      fromHex(h: string): Uint8Array;
      openSealed(s: Uint8Array, net: string, nonce: string, sealed: unknown): Promise<{ content: string; context_note: string | null }>;
    };
    const c = vectors.cases[0];
    const plain = await HMP.openSealed(HMP.fromHex(c.family_secret_hex), c.network_id, c.payload_nonce, c.sealed);
    expect(new TextEncoder().encode(JSON.stringify(plain)).length).toBeGreaterThan(0);
    expect(Buffer.from(c.plaintext_utf8_hex, "hex").toString("utf8")).toBe(JSON.stringify({ content: plain.content, context_note: plain.context_note }));
    await expect(HMP.openSealed(HMP.fromHex("ffeeddccbbaa99887766554433221100"), c.network_id, c.payload_nonce, c.sealed)).rejects.toThrow();
  });
});
