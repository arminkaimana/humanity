import { describe, expect, it } from "vitest";
import { RelayClient, isTestNetwork, normalizeRelayUrl } from "../src/logic/relay";
import { generateKeyPair, v2 } from "@humanity/protocol";
import { NET, memory, testRelay } from "./helpers";

describe("reading from a relay", () => {
  it("shows only events that verify on the device", async () => {
    const r = await testRelay({ minDifficulty: 0 });
    const good = memory("A memory that verifies on the reader's device.");
    await r.relay.store.put(good.signed, good.id);
    const forged = memory("A memory whose text is changed after signing.");
    const tamperedJson = JSON.stringify({ events: [good.signed, { ...forged.signed, event: { ...forged.signed.event, body: { ...forged.signed.event.body, content: "Forged text that the author never signed at all." } } }], next: "2", more: false });
    const client = new RelayClient(r.base, async (url, init) => (url.includes("/v2/events?") ? new Response(tamperedJson) : r.fetchFn(url, init)));
    const page = await client.listMemories();
    expect(page.memories.map((m) => m.id)).toEqual([good.id]);
    expect(page.rejected).toBe(1);
  });

  it("pages through the relay's list and looks up single events", async () => {
    const r = await testRelay({ minDifficulty: 0 });
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const m = memory(`Memory number ${i} written for a paging test.`);
      await r.relay.store.put(m.signed, m.id);
      ids.push(m.id);
    }
    const client = new RelayClient(r.base, r.fetchFn);
    expect((await client.info()).network).toBe(NET);
    const first = await client.listMemories(undefined, 3);
    expect(first.more).toBe(true);
    const second = await client.listMemories(first.next, 3);
    expect([...first.memories, ...second.memories].map((m) => m.id)).toEqual(ids);
    expect((await client.lookup(ids[0]!)).state).toBe("ok");
    expect((await client.lookup("0".repeat(64))).state).toBe("not_found");
  });

  it("lists messages by mailbox over HTTP and refuses malformed mailboxes", async () => {
    const r = await testRelay({ minDifficulty: 0 });
    const key = v2.generateEd25519KeyPair();
    const box = "ab".repeat(32);
    const msg = v2.createEvent(
      { network: NET, kind: "mls_message", createdAt: "2026-11-30T11:00:00Z", body: { scheme: "hmp-mls-1", mailbox: box, payload: "AAAA", part: null, expires_at: "2026-12-30T11:00:00Z" } },
      key.secretKey,
      key.publicKey,
    );
    expect((await r.fetchFn(`${r.base}/v2/events`, { method: "POST", body: JSON.stringify(msg.signed), headers: { "content-type": "application/json" } })).status).toBe(202);
    const page = JSON.parse(await (await r.fetchFn(`${r.base}/v2/events?kind=mls_message&mailbox=${box},${"cd".repeat(32)}`)).text()) as { events: unknown[] };
    expect(page.events).toHaveLength(1);
    expect((await r.fetchFn(`${r.base}/v2/events?mailbox=ABC`)).status).toBe(400);
  });

  it("accepts https relays and local development addresses only", () => {
    expect(normalizeRelayUrl("https://humanmemoryprotocol.org/")).toBe("https://humanmemoryprotocol.org");
    expect(normalizeRelayUrl("http://localhost:8870")).toBe("http://localhost:8870");
    expect(normalizeRelayUrl("http://example.org")).toBeNull();
    expect(normalizeRelayUrl("javascript:alert(1)")).toBeNull();
    expect(isTestNetwork("humanity-local-test")).toBe(true);
    expect(isTestNetwork("humanity")).toBe(false);
  });
});
