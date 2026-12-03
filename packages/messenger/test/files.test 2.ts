import { describe, expect, it } from "vitest";
import { ManualClock, hmp2 } from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { createRelayApp } from "@humanity/server";
import { HttpRelay, MAX_FILE_BYTES, MemoryStore, Messenger, type FetchFn } from "../src/index";

const NET = "humanity-messenger-test";

async function relay() {
  const clock = new ManualClock(new Date("2026-12-01T12:00:00Z"));
  const db = new SqliteDatabase(":memory:");
  await migrate(db, initialMigrations);
  const service = new hmp2.RelayService(db, { ...hmp2.defaultRelayPolicy(NET, "secret-for-tests-0123456789"), minDifficulty: { mls_message: 4, key_package: 4 }, defaultMinDifficulty: 0, dailyLimitPerClient: 0 }, clock);
  const app = createRelayApp({ relay: service, acceptSubmissions: true, clientIdentifier: () => "test" });
  const fetchFn: FetchFn = async (url, init) => app.request(url, init as RequestInit);
  return { clock, service, client: () => new HttpRelay("http://localhost:8870", fetchFn) };
}

async function person(r: Awaited<ReturnType<typeof relay>>) {
  const m = await Messenger.open(new MemoryStore(), r.client(), { now: () => r.clock.now() });
  await m.publishKeyPackages();
  return m;
}

const photo = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) % 251);

describe("files in chats", () => {
  it("sends a photo in parts that the relay sees only as ordinary messages", async () => {
    const r = await relay();
    const alice = await person(r);
    const bob = await person(r);
    const chat = await alice.createChat([bob.me]);
    const bytes = photo(25_000);

    const sent = await alice.sendFile(chat, { name: "../garden.jpg", mime: "image/jpeg", bytes, caption: "Our garden", width: 1280, height: 960 });
    expect(sent.file).toMatchObject({ name: "..garden.jpg", mime: "image/jpeg", size: 25_000, width: 1280, height: 960, ready: true });
    await alice.sendText(chat, "And a text after it");

    const s = await bob.sync();
    expect(s.received.map((x) => [x.message.text, x.message.file?.ready ?? null])).toEqual([
      ["Our garden", true],
      ["And a text after it", null],
    ]);
    const [shown] = (await bob.messages(chat)).filter((m) => m.file);
    expect(shown!.file).toMatchObject({ size: 25_000, ready: true, width: 1280 });
    expect(await bob.fileData(shown!.file!.id)).toEqual(bytes);
    expect((await alice.messages(chat)).find((m) => m.file)!.file!.ready).toBe(true);

    // Three parts plus the header and the text, all within the usual message size, none with readable content.
    const held = (await r.service.store.list({ kind: "mls_message" })).events.map((e) => JSON.stringify(e));
    expect(held.length).toBeGreaterThanOrEqual(5);
    // Each event stays within the HMP event limit (24576 bytes); post-quantum signatures make them larger than before.
    expect(held.every((e) => e.length < 24_576)).toBe(true);
    expect(held.join("")).not.toContain("garden");
  });

  it("refuses files that are too large and forgets files with their chat", async () => {
    const r = await relay();
    const alice = await person(r);
    const bob = await person(r);
    const chat = await alice.createChat([bob.me]);
    await expect(alice.sendFile(chat, { name: "big.bin", mime: "application/octet-stream", bytes: photo(MAX_FILE_BYTES + 1) })).rejects.toMatchObject({ code: "file_too_large" });
    const biggest = await alice.sendFile(chat, { name: "max.bin", mime: "not a mime", bytes: photo(MAX_FILE_BYTES) });
    expect(biggest.file!.mime).toBe("application/octet-stream");
    await bob.sync();
    const id = (await bob.messages(chat)).find((m) => m.file)!.file!.id;
    expect((await bob.fileData(id))?.length).toBe(MAX_FILE_BYTES);
    await bob.forgetChat(chat);
    expect(await bob.fileData(id)).toBeNull();
  });
});
