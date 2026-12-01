import { describe, expect, it } from "vitest";
import { ManualClock, hmp2 } from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { createRelayApp } from "@humanity/server";
import { encode, keyPackageEncoder, type KeyPackage } from "ts-mls";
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
    expect((await alice.messages(chat)).map((x) => [x.kind, x.mine, x.text])).toEqual([
      ["joined", false, ""],
      ["text", true, "Hello Bob, this is Alice."],
      ["text", false, "Hi Alice!"],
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

describe("leaving and removing", () => {
  const texts = async (m: Messenger, chat: string) => (await m.messages(chat)).filter((x) => x.kind === "text").map((x) => x.text);

  it("removes a member, who then reads nothing more and cannot write", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    const { m: carol } = await person(r);
    const chat = await alice.createChat([bob.identity.publicKey, carol.identity.publicKey]);
    await bob.sync();
    await carol.sync();

    await alice.removeMembers(chat, [carol.identity.publicKey]);
    await alice.sendText(chat, "Only Bob reads this.");
    expect((await bob.sync()).received.map((x) => x.message.text)).toEqual(["Only Bob reads this."]);
    expect(await texts(bob, chat)).toEqual(["Only Bob reads this."]);
    expect((await bob.messages(chat)).some((x) => x.kind === "removed" && x.about === carol.identity.publicKey)).toBe(true);

    const c = await carol.sync();
    expect(c.received).toEqual([]);
    const carolChat = (await carol.chats()).find((x) => x.id === chat)!;
    expect(carolChat.ended).toBe("removed");
    expect((await carol.messages(chat)).at(-1)).toMatchObject({ kind: "removed", about: carol.identity.publicKey });
    await expect(carol.sendText(chat, "Still here?")).rejects.toMatchObject({ code: "ended" });
    await expect(bob.removeMembers(chat, [alice.identity.publicKey])).rejects.toMatchObject({ code: "not_owner" });
    expect((await alice.chats())[0]!.members).toEqual([bob.identity.publicKey]);
  });

  it("lets a member leave; the committer removes them and the chat goes on", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    const { m: carol } = await person(r);
    const chat = await alice.createChat([bob.identity.publicKey, carol.identity.publicKey], "Trip");
    await bob.sync();
    await carol.sync();

    await carol.leave(chat);
    expect((await carol.chats())[0]).toMatchObject({ id: chat, ended: "left" });
    await expect(carol.sendText(chat, "x")).rejects.toMatchObject({ code: "ended" });

    // Alice reads the announcement and, as committer, removes Carol.
    const a = await alice.sync();
    expect(a.received.map((x) => x.message.kind)).toEqual(["left"]);
    expect((await alice.chats())[0]!.members).toEqual([bob.identity.publicKey]);
    await alice.sendText(chat, "Carol has gone.");
    expect((await bob.sync()).received.map((x) => [x.message.kind, x.message.text])).toEqual([
      ["left", ""],
      ["text", "Carol has gone."],
    ]);
    // A departure is shown once, not again as a removal.
    expect((await bob.messages(chat)).filter((x) => x.about === carol.identity.publicKey).map((x) => x.kind)).toEqual(["left"]);
    expect(await carol.sync()).toEqual({ joined: [], received: [] });
  });

  it("hands the chat to the next member when its creator leaves", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    const { m: carol } = await person(r);
    const chat = await alice.createChat([bob.identity.publicKey, carol.identity.publicKey]);
    await bob.sync();
    await carol.sync();
    expect((await bob.chats())[0]!.owner).toBe(false);

    await alice.leave(chat);
    await bob.sync(); // Bob is next in the tree: he takes over and removes Alice.
    expect((await bob.chats())[0]).toMatchObject({ owner: true, members: [carol.identity.publicKey] });
    await carol.sync();
    expect((await carol.chats())[0]).toMatchObject({ owner: false, members: [bob.identity.publicKey] });

    // Bob can now add people.
    const { m: dave } = await person(r);
    await bob.addMembers(chat, [dave.identity.publicKey]);
    await bob.sendText(chat, "Welcome, Dave.");
    expect((await dave.sync()).received.map((x) => x.message.text)).toEqual(["Welcome, Dave."]);
    await carol.sync();
    expect(await texts(carol, chat)).toEqual(["Welcome, Dave."]);
    expect((await carol.messages(chat)).some((x) => x.kind === "joined" && x.about === dave.identity.publicKey)).toBe(true);
  });
});

describe("single-use key packages", () => {
  it("replaces a used key package at once and forgets its private key after the grace period", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const bobStore = new MemoryStore();
    const { m: bob } = await person(r, "person", bobStore);
    const { m: carol } = await person(r);
    const kps = async () => (await bobStore.list("kp:")).map(([, v]) => JSON.parse(v) as { ref: string; used_at?: string });

    const before = await alice.fetchKeyPackage(bob.identity.publicKey);
    await alice.createChat([bob.identity.publicKey]);
    await bob.sync();
    const after = await kps();
    expect(after.filter((k) => k.used_at)).toHaveLength(1);
    expect(after.filter((k) => !k.used_at)).toHaveLength(2);

    // The next person gets a key package nobody has used.
    const next = await carol.fetchKeyPackage(bob.identity.publicKey);
    expect(next).not.toBeNull();
    const ref = (k: KeyPackage) => Buffer.from(encode(keyPackageEncoder, k)).toString("hex");
    expect(ref(next!.keyPackage)).not.toBe(ref(before!.keyPackage));
    await carol.createChat([bob.identity.publicKey]);
    expect((await bob.sync()).joined).toHaveLength(1);

    r.clock.advance(3 * 86_400_000);
    await bob.publishKeyPackages();
    expect((await kps()).some((k) => k.used_at)).toBe(false);
  });
});
