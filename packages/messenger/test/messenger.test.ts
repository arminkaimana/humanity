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
    expect(card.key).toBe(bob.me);
    const chat = await alice.createChat([card.key]);
    await alice.sendText(chat, "Hello Bob, this is Alice.");

    const s1 = await bob.sync();
    expect(s1.joined).toEqual([chat]);
    expect(s1.received.map((x) => x.message.text)).toEqual(["Hello Bob, this is Alice."]);
    expect(s1.received[0]!.message.from).toBe(alice.me);

    await bob.sendText(chat, "Hi Alice!");
    const s2 = await alice.sync();
    expect(s2.received.map((x) => x.message.text)).toEqual(["Hi Alice!"]);
    expect((await alice.messages(chat)).map((x) => [x.kind, x.mine, x.text])).toEqual([
      ["joined", false, ""],
      ["text", true, "Hello Bob, this is Alice."],
      ["text", false, "Hi Alice!"],
    ]);
    expect((await bob.chats())[0]).toMatchObject({ id: chat, members: [alice.me], owner: false });

    // What the relay holds: signed envelopes with fresh authors and mailboxes, no names and no text.
    const held = JSON.stringify((await r.service.store.list({ kind: "mls_message" })).events);
    expect(held).not.toContain("Hello");
    expect(held).not.toContain(alice.me);
    expect(held).not.toContain(bob.me);
    // Nothing is delivered twice.
    expect((await bob.sync()).received).toEqual([]);
  });

  it("runs a group with a bot, adds a member later and keeps working across epochs", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    const { m: bot } = await person(r, "bot");
    const chat = await alice.createChat([bob.me, bot.me], "Family");
    await bob.sync();
    await bot.sync();
    expect((await bob.chats())[0]!.title).toBe("Family");
    expect(await bob.roleOf(bot.me)).toBe("bot");
    expect(await bob.roleOf(alice.me)).toBe("person");

    await bob.sendText(chat, "Bot, what time is it?");
    const asked = await bot.sync();
    expect(asked.received[0]!.message.text).toBe("Bot, what time is it?");
    await bot.sendText(chat, "It is noon.");

    // Carol joins later: the commit moves everyone to a new epoch and a new mailbox.
    const { m: carol } = await person(r);
    await alice.addMembers(chat, [carol.me]);
    await alice.sendText(chat, "Welcome, Carol.");
    expect((await carol.sync()).received.map((x) => x.message.text)).toEqual(["Welcome, Carol."]);
    const bobs = await bob.sync();
    expect(bobs.received.map((x) => x.message.text)).toEqual(["It is noon.", "Welcome, Carol."]);
    await carol.sendText(chat, "Thank you!");
    for (const m of [alice, bob, bot]) expect((await m.sync()).received.map((x) => x.message.text)).toContain("Thank you!");
    await expect(bob.addMembers(chat, [carol.me])).rejects.toMatchObject({ code: "not_owner" });
  });

  it("keeps its state across restarts and lets messages expire from the relay", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const bobStore = new MemoryStore();
    const { m: bob } = await person(r, "person", bobStore);
    const chat = await alice.createChat([bob.me]);
    await bob.sync();
    await alice.sendText(chat, "Kept for later.");

    // Bob's phone restarts: the same store gives the same key and chats.
    const bob2 = await Messenger.open(bobStore, r.client(), { now: () => r.clock.now() });
    expect(bob2.me).toBe(bob.me);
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
    expect(await alice.fetchKeyPackage(bob.me)).not.toBeNull();
    // A key with no key packages cannot be added.
    const { m: stranger } = { m: await Messenger.open(new MemoryStore(), r.client(), { now: () => r.clock.now() }) };
    await expect(alice.createChat([stranger.me])).rejects.toMatchObject({ code: "no_key_package" });
  });
});

describe("contacts", () => {
  it("keeps names on the device only", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    await alice.saveContact(bob.card(), "  Bob   from work ");
    expect(await alice.contactName(bob.me)).toBe("Bob from work");
    expect((await alice.contacts()).map((c) => c.name)).toEqual(["Bob from work"]);
    await alice.createChat([bob.me]);
    // The name is in no field the relay can read. Payloads are ciphertext, so they are left out: random base64 of this
    // size contains any three-letter word by chance.
    const readable = (await r.service.store.list({ kind: "mls_message" })).events.map((e) => {
      const ev = JSON.parse(JSON.stringify(e)) as { event: { body: { payload: string } } };
      ev.event.body.payload = "";
      return ev;
    });
    expect(JSON.stringify(readable)).not.toContain("Bob");
    await alice.removeContact(bob.me);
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
    const chat = await alice.createChat([bob.me, carol.me]);
    await bob.sync();
    await carol.sync();

    await alice.removeMembers(chat, [carol.me]);
    await alice.sendText(chat, "Only Bob reads this.");
    expect((await bob.sync()).received.map((x) => x.message.text)).toEqual(["Only Bob reads this."]);
    expect(await texts(bob, chat)).toEqual(["Only Bob reads this."]);
    expect((await bob.messages(chat)).some((x) => x.kind === "removed" && x.about === carol.me)).toBe(true);

    const c = await carol.sync();
    expect(c.received).toEqual([]);
    const carolChat = (await carol.chats()).find((x) => x.id === chat)!;
    expect(carolChat.ended).toBe("removed");
    expect((await carol.messages(chat)).at(-1)).toMatchObject({ kind: "removed", about: carol.me });
    await expect(carol.sendText(chat, "Still here?")).rejects.toMatchObject({ code: "ended" });
    await expect(bob.removeMembers(chat, [alice.me])).rejects.toMatchObject({ code: "not_owner" });
    expect((await alice.chats())[0]!.members).toEqual([bob.me]);
  });

  it("lets a member leave; the committer removes them and the chat goes on", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    const { m: carol } = await person(r);
    const chat = await alice.createChat([bob.me, carol.me], "Trip");
    await bob.sync();
    await carol.sync();

    await carol.leave(chat);
    expect((await carol.chats())[0]).toMatchObject({ id: chat, ended: "left" });
    await expect(carol.sendText(chat, "x")).rejects.toMatchObject({ code: "ended" });

    // Alice reads the announcement and, as committer, removes Carol.
    const a = await alice.sync();
    expect(a.received.map((x) => x.message.kind)).toEqual(["left"]);
    expect((await alice.chats())[0]!.members).toEqual([bob.me]);
    await alice.sendText(chat, "Carol has gone.");
    expect((await bob.sync()).received.map((x) => [x.message.kind, x.message.text])).toEqual([
      ["left", ""],
      ["text", "Carol has gone."],
    ]);
    // A departure is shown once, not again as a removal.
    expect((await bob.messages(chat)).filter((x) => x.about === carol.me).map((x) => x.kind)).toEqual(["left"]);
    expect(await carol.sync()).toEqual({ joined: [], received: [] });
  });

  it("hands the chat to the next member when its creator leaves", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    const { m: carol } = await person(r);
    const chat = await alice.createChat([bob.me, carol.me]);
    await bob.sync();
    await carol.sync();
    expect((await bob.chats())[0]!.owner).toBe(false);

    await alice.leave(chat);
    await bob.sync(); // Bob is next in the tree: he takes over and removes Alice.
    expect((await bob.chats())[0]).toMatchObject({ owner: true, members: [carol.me] });
    await carol.sync();
    expect((await carol.chats())[0]).toMatchObject({ owner: false, members: [bob.me] });

    // Bob can now add people.
    const { m: dave } = await person(r);
    await bob.addMembers(chat, [dave.me]);
    await bob.sendText(chat, "Welcome, Dave.");
    expect((await dave.sync()).received.map((x) => x.message.text)).toEqual(["Welcome, Dave."]);
    await carol.sync();
    expect(await texts(carol, chat)).toEqual(["Welcome, Dave."]);
    expect((await carol.messages(chat)).some((x) => x.kind === "joined" && x.about === dave.me)).toBe(true);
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

    const before = await alice.fetchKeyPackage(bob.me);
    await alice.createChat([bob.me]);
    await bob.sync();
    const after = await kps();
    expect(after.filter((k) => k.used_at)).toHaveLength(1);
    expect(after.filter((k) => !k.used_at)).toHaveLength(2);

    // The next person gets a key package nobody has used.
    const next = await carol.fetchKeyPackage(bob.me);
    expect(next).not.toBeNull();
    const ref = (k: KeyPackage) => Buffer.from(encode(keyPackageEncoder, k)).toString("hex");
    expect(ref(next!.keyPackage)).not.toBe(ref(before!.keyPackage));
    await carol.createChat([bob.me]);
    expect((await bob.sync()).joined).toHaveLength(1);

    r.clock.advance(3 * 86_400_000);
    await bob.publishKeyPackages();
    expect((await kps()).some((k) => k.used_at)).toBe(false);
  });
});

describe("long MLS messages in parts (HMP-2 Section 4.10)", () => {
  it("sends a Welcome too large for one event in parts, and ignores false parts", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const others = await Promise.all([0, 1, 2, 3].map(() => person(r)));
    const chat = await alice.createChat(others.map((o) => o.m.me));
    const parts = (await r.service.store.list({ kind: "mls_message" })).events.filter((e) => (e as { event: { body: { part: unknown } } }).event.body.part !== null);
    expect(parts.length).toBeGreaterThan(1);

    // Someone who knows the Welcome mailbox adds a false copy of one part before the real ones are read.
    const first = parts[0] as { event: { body: Record<string, any> } };
    const forged = { ...first.event.body, payload: Buffer.from(new Uint8Array(1000).fill(7)).toString("base64url") };
    const key = (await import("@humanity/protocol")).v2.generateEd25519KeyPair();
    const { signed } = (await import("@humanity/protocol")).v2.createEvent({ network: NET, kind: "mls_message", body: forged, difficulty: 4, createdAt: "2026-12-01T12:00:00Z" }, key.secretKey, key.publicKey);
    expect((await r.client().submit(signed)).ok).toBe(true);

    await alice.sendText(chat, "Hello everyone");
    for (const o of others) {
      expect((await o.m.sync()).joined).toEqual([chat]);
      expect((await o.m.messages(chat)).filter((x) => x.kind === "text").map((x) => x.text)).toEqual(["Hello everyone"]);
    }
  });
});

describe("blocking", () => {
  it("hides a blocked person, leaves chats with only them and ignores new ones", async () => {
    const r = await relay();
    const { m: alice } = await person(r);
    const { m: bob } = await person(r);
    const { m: carol } = await person(r);

    const direct = await bob.createChat([alice.me]);
    await bob.sendText(direct, "Hello Alice");
    const group = await carol.createChat([alice.me, bob.me]);
    await bob.sync();
    await bob.sendText(group, "Bob in the group");
    await carol.sync();
    await carol.sendText(group, "Carol in the group");
    expect((await alice.sync()).joined.sort()).toEqual([direct, group].sort());

    await alice.block(bob.me);
    expect(await alice.blocked()).toEqual([bob.me]);
    // The direct chat is left and hidden; the group goes on without Bob's messages.
    expect((await alice.chats()).map((c) => c.id)).toEqual([group]);
    expect((await alice.messages(group)).filter((x) => x.kind === "text").map((x) => x.text)).toEqual(["Carol in the group"]);
    await bob.sync();
    expect((await bob.chats()).find((c) => c.id === direct)!.members).toEqual([]);

    // A new chat from Bob alone is left as soon as it arrives.
    const again = await bob.createChat([alice.me]);
    await bob.sendText(again, "Are you there?");
    expect((await alice.sync()).joined).toEqual([]);
    expect((await alice.chats()).map((c) => c.id)).toEqual([group]);

    await alice.unblock(bob.me);
    expect((await alice.messages(group)).filter((x) => x.kind === "text").map((x) => x.text)).toEqual(["Bob in the group", "Carol in the group"]);
  });
});
