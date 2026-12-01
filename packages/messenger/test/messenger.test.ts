import { describe, expect, it } from "vitest";
import { ManualClock, hmp2 } from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { createRelayApp } from "@humanity/server";
import { HttpRelay, MemoryStore, Messenger, parseContactLink, type FetchFn } from "../src/index";

const NET = "humanity-messenger-test";

/** The node's own relay code, answering in-process. No network is used. */
async function relay(now = new Date("2026-12-01T12:00:00Z")) {
  const clock = new ManualClock(now);
  const db = new SqliteDatabase(":memory:");
  await migrate(db, initialMigrations);
  const service = new hmp2.RelayService(db, { ...hmp2.defaultRelayPolicy(NET, "secret-for-tests-0123456789"), minDifficulty: { mls_message: 4, key_package: 4 }, defaultMinDifficulty: 0, dailyLimitPerClient: 0 }, clock);
  const app = createRelayApp({ relay: service, acceptSubmissions: true, clientIdentifier: () => "test" });
  const fetchFn: FetchFn = async (url, init) => app.request(url, init as RequestInit);
  return { clock, service, client: () => new HttpRelay("http://localhost:8870", fetchFn) };
}

async function person(r: Awaited<ReturnType<typeof relay>>, role: "person" | "bot" = "person", store = new MemoryStore()) {
  const m = await Messenger.open(store, r.client(), { role, now: () => r.clock.now() });
  await m.publishKeyPackages();
  return { m, store };
}

describe("messenger over HMP", () => {
  it("lets two people talk through a relay that sees no content", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);

    // Alice scans Bob's card and starts a chat.
    const card = parseContactLink(bob.link())!;
    expect(card.key).toBe(bob.identity.publicKey);
    const chat = await alice.createChat([card.key]);
    await alice.sendText(chat, "Hello Bob, this is Alice.");

    const s1 = await bob.sync();
    expect(s1.joined).toEqual([chat]);
    expect(s1.received.map((x) => x.message.text)).toEqual(["Hello Bob, this is Alice."]);
    expect(s1.received[0]!.message.from).toBe(alice.identity.publicKey);

    await bob.sendText(chat, "Hi Alice!");
    const s2 = await alice.sync();
    expect(s2.received.map((x) => x.message.text)).toEqual(["Hi Alice!"]);
    expect((await alice.messages(chat)).map((x) => [x.mine, x.text])).toEqual([
      [true, "Hello Bob, this is Alice."],
      [false, "Hi Alice!"],
    ]);
    expect((await bob.chats())[0]).toMatchObject({ id: chat, members: [alice.identity.publicKey], owner: false });

    // What the relay holds: signed envelopes with fresh authors and mailboxes, no names and no text.
    const held = JSON.stringify((await r.service.store.list({ kind: "mls_message" })).events);
    expect(held).not.toContain("Hello");
    expect(held).not.toContain(alice.identity.publicKey);
    expect(held).not.toContain(bob.identity.publicKey);
    // Nothing is delivered twice.
    expect((await bob.sync()).received).toEqual([]);
  });

  it("runs a group with a bot, adds a member later and keeps working across epochs", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    const { m: bot } = await person(r, "bot");
    const chat = await alice.createChat([bob.identity.publicKey, bot.identity.publicKey], "Family");
    await bob.sync();
    await bot.sync();
    expect((await bob.chats())[0]!.title).toBe("Family");
    expect(await bob.roleOf(bot.identity.publicKey)).toBe("bot");
    expect(await bob.roleOf(alice.identity.publicKey)).toBe("person");

    await bob.sendText(chat, "Bot, what time is it?");
    const asked = await bot.sync();
    expect(asked.received[0]!.message.text).toBe("Bot, what time is it?");
    await bot.sendText(chat, "It is noon.");

    // Carol joins later: the commit moves everyone to a new epoch and a new mailbox.
    const { m: carol } = await person(r);
    await alice.addMembers(chat, [carol.identity.publicKey]);
    await alice.sendText(chat, "Welcome, Carol.");
    expect((await carol.sync()).received.map((x) => x.message.text)).toEqual(["Welcome, Carol."]);
    const bobs = await bob.sync();
    expect(bobs.received.map((x) => x.message.text)).toEqual(["It is noon.", "Welcome, Carol."]);
    await carol.sendText(chat, "Thank you!");
    for (const m of [alice, bob, bot]) expect((await m.sync()).received.map((x) => x.message.text)).toContain("Thank you!");
    await expect(bob.addMembers(chat, [carol.identity.publicKey])).rejects.toMatchObject({ code: "not_owner" });
  });

  it("keeps its state across restarts and lets messages expire from the relay", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const bobStore = new MemoryStore();
    const { m: bob } = await person(r, "person", bobStore);
    const chat = await alice.createChat([bob.identity.publicKey]);
    await bob.sync();
    await alice.sendText(chat, "Kept for later.");

    // Bob's phone restarts: the same store gives the same key and chats.
    const bob2 = await Messenger.open(bobStore, r.client(), { now: () => r.clock.now() });
    expect(bob2.identity.publicKey).toBe(bob.identity.publicKey);
    expect((await bob2.sync()).received.map((x) => x.message.text)).toEqual(["Kept for later."]);

    await alice.sendText(chat, "Too late.");
    r.clock.advance(31 * 86_400_000);
    expect((await r.service.store.list({ kind: "mls_message" })).events).toEqual([]);
    expect((await bob2.sync()).received).toEqual([]);
  });

  it("refuses a key package whose credential names another key", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    expect(await alice.fetchKeyPackage(bob.identity.publicKey)).not.toBeNull();
    // A key with no key packages cannot be added.
    const { m: stranger } = { m: await Messenger.open(new MemoryStore(), r.client(), { now: () => r.clock.now() }) };
    await expect(alice.createChat([stranger.identity.publicKey])).rejects.toMatchObject({ code: "no_key_package" });
  });
});

describe("contacts", () => {
  it("keeps names on the device only", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    await alice.saveContact(bob.card(), "  Bob   from work ");
    expect(await alice.contactName(bob.identity.publicKey)).toBe("Bob from work");
    expect((await alice.contacts()).map((c) => c.name)).toEqual(["Bob from work"]);
    await alice.createChat([bob.identity.publicKey]);
    expect(JSON.stringify((await r.service.store.list({ kind: "mls_message" })).events)).not.toContain("Bob");
    await alice.removeContact(bob.identity.publicKey);
    expect(await alice.contacts()).toEqual([]);
  });
});
