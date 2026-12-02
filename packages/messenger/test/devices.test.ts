import { describe, expect, it } from "vitest";
import { ManualClock, hmp2 } from "@humanity/core";
import { generateKeyPair } from "@humanity/protocol";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { createRelayApp } from "@humanity/server";
import { HttpRelay, MemoryStore, Messenger, type FetchFn } from "../src/index";

const NET = "humanity-messenger-test";
const HOUR = 3_600_000;

async function relay(now = new Date("2026-12-01T12:00:00Z")) {
  const clock = new ManualClock(now);
  const db = new SqliteDatabase(":memory:");
  await migrate(db, initialMigrations);
  const service = new hmp2.RelayService(db, { ...hmp2.defaultRelayPolicy(NET, "secret-for-tests-0123456789"), minDifficulty: { mls_message: 4, key_package: 4 }, defaultMinDifficulty: 0, dailyLimitPerClient: 0 }, clock);
  const app = createRelayApp({ relay: service, acceptSubmissions: true, clientIdentifier: () => "test" });
  const fetchFn: FetchFn = async (url, init) => app.request(url, init as RequestInit);
  return { clock, client: () => new HttpRelay("http://localhost:8870", fetchFn) };
}
type Relay = Awaited<ReturnType<typeof relay>>;

/** One device: its own store and installation, and the person's messaging key. */
async function device(r: Relay, secret: string, installation: string, store = new MemoryStore()) {
  const m = await Messenger.open(store, r.client(), { identitySecret: secret, installation, now: () => r.clock.now() });
  await m.publishKeyPackages();
  return { m, store };
}

const texts = async (m: Messenger, chat: string) => (await m.messages(chat)).filter((x) => x.kind === "text").map((x) => [x.mine, x.text]);

describe("several devices per person", () => {
  it("adds every device of a person, and shows them as one person", async () => {
    const r = await relay();
    const alice = generateKeyPair().secretKey;
    const { m: phone } = await device(r, alice, "phone");
    const { m: tablet } = await device(r, alice, "tablet");
    const { m: bob } = await device(r, generateKeyPair().secretKey, "bob");
    expect(phone.identity.publicKey).toBe(tablet.identity.publicKey);
    expect(phone.device).not.toBe(tablet.device);
    expect((await phone.devices()).map((d) => d.current)).toEqual([true, false]);

    const chat = await bob.createChat([phone.identity.publicKey]);
    await bob.sendText(chat, "Hello Alice");
    expect((await phone.sync()).joined).toEqual([chat]);
    expect((await tablet.sync()).joined).toEqual([chat]);
    expect((await bob.chats())[0]!.members).toEqual([phone.identity.publicKey]);

    await tablet.sendText(chat, "Written on the tablet");
    await bob.sync();
    await phone.sync();
    expect(await texts(bob, chat)).toEqual([[true, "Hello Alice"], [false, "Written on the tablet"]]);
    // The phone shows what the tablet sent as Alice's own message.
    expect(await texts(phone, chat)).toEqual([[false, "Hello Alice"], [true, "Written on the tablet"]]);
    // A new device of an existing member is not announced as someone joining.
    expect((await bob.messages(chat)).filter((x) => x.kind === "joined")).toHaveLength(1);
  });

  it("brings the person's other devices into chats they start", async () => {
    const r = await relay();
    const alice = generateKeyPair().secretKey;
    const { m: phone } = await device(r, alice, "phone");
    const { m: tablet } = await device(r, alice, "tablet");
    const { m: bob } = await device(r, generateKeyPair().secretKey, "bob");

    const chat = await phone.createChat([bob.identity.publicKey]);
    await phone.sendText(chat, "From the phone");
    expect((await tablet.sync()).joined).toEqual([chat]);
    expect(await texts(tablet, chat)).toEqual([[true, "From the phone"]]);
    await bob.sync();
    await bob.sendText(chat, "Hi");
    await tablet.sync();
    expect(await texts(tablet, chat)).toEqual([[true, "From the phone"], [false, "Hi"]]);
    // Only one device commits.
    expect((await phone.chats())[0]!.owner).toBe(true);
    expect((await tablet.chats())[0]!.owner).toBe(false);
  });

  it("adds a device that appears later, and removes a device its person retires", async () => {
    const r = await relay();
    const alice = generateKeyPair().secretKey;
    const { m: phone } = await device(r, alice, "phone");
    const { m: bob } = await device(r, generateKeyPair().secretKey, "bob");
    const chat = await bob.createChat([phone.identity.publicKey]);
    await phone.sync();

    const { m: laptop } = await device(r, alice, "laptop");
    r.clock.advance(13 * HOUR);
    await bob.sync(); // the committer's periodic check adds the laptop
    expect((await laptop.sync()).joined).toEqual([chat]);
    await laptop.sendText(chat, "Now on the laptop");
    await bob.sync();
    expect(await texts(bob, chat)).toEqual([[false, "Now on the laptop"]]);

    // The laptop is lost: the phone retires it, the committer removes it, and it reads nothing more.
    await phone.sync();
    expect(await phone.retireDevice(laptop.device)).toBe(1);
    await bob.sync();
    await laptop.sync();
    expect((await laptop.chats())[0]!.ended).toBe("removed");
    await bob.sendText(chat, "After the laptop was removed");
    await phone.sync();
    expect((await texts(phone, chat)).at(-1)).toEqual([false, "After the laptop was removed"]);
    await expect(phone.retireDevice(phone.device)).rejects.toMatchObject({ code: "not_member" });
  });

  it("makes a copy restored from backup a new device that keeps the history", async () => {
    const r = await relay();
    const alice = generateKeyPair().secretKey;
    const { m: phone, store } = await device(r, alice, "old-phone");
    const { m: bob } = await device(r, generateKeyPair().secretKey, "bob");
    // Alice created the chat, so her old phone is its committer.
    const chat = await phone.createChat([bob.identity.publicKey]);
    await phone.sendText(chat, "Before the phone was lost");
    await bob.sync();

    // The backup comes back on a new phone with another installation.
    const copy = new MemoryStore();
    for (const [k, v] of store.map) copy.map.set(k, v);
    const { m: newPhone } = await device(r, alice, "new-phone", copy);
    expect(newPhone.device).not.toBe(phone.device);
    expect(newPhone.identity.publicKey).toBe(phone.identity.publicKey);

    await newPhone.sync(); // retires the old phone in each chat and waits
    expect((await newPhone.chats())[0]).toMatchObject({ id: chat, waiting: true });
    await expect(newPhone.sendText(chat, "too early")).rejects.toMatchObject({ code: "waiting" });

    // Bob takes over as committer, removes the old phone and adds the new one, which lands in the old phone's leaf
    // and so commits again.
    await bob.sync();
    expect((await newPhone.sync()).joined).toEqual([chat]);
    expect((await newPhone.chats())[0]).toMatchObject({ waiting: false, ended: null, owner: true });
    expect((await bob.chats())[0]!.owner).toBe(false);
    expect(await texts(newPhone, chat)).toEqual([[true, "Before the phone was lost"]]);

    await newPhone.sendText(chat, "From the new phone");
    await bob.sync();
    expect((await texts(bob, chat)).at(-1)).toEqual([false, "From the new phone"]);
    // The old phone, if it still runs, was removed.
    await phone.sync();
    expect((await phone.chats())[0]!.ended).toBe("removed");
  });

  it("leaves with every device of the person", async () => {
    const r = await relay();
    const alice = generateKeyPair().secretKey;
    const { m: phone } = await device(r, alice, "phone");
    const { m: tablet } = await device(r, alice, "tablet");
    const { m: bob } = await device(r, generateKeyPair().secretKey, "bob");
    const chat = await bob.createChat([phone.identity.publicKey]);
    await phone.sync();
    await tablet.sync();

    await phone.leave(chat);
    await tablet.sync();
    expect((await tablet.chats())[0]!.ended).toBe("left");
    await bob.sync();
    expect((await bob.chats())[0]!.members).toEqual([]);
  });

  it("takes a messaging key from a transfer file only while the device has no chats", async () => {
    const r = await relay();
    const alice = generateKeyPair();
    const fresh = new MemoryStore();
    await device(r, generateKeyPair().secretKey, "new-phone", fresh);
    expect(await Messenger.adoptIdentity(fresh, alice.secretKey)).toBe(true);
    expect((await fresh.list("kp:")).length).toBe(0);
    const { m } = await device(r, generateKeyPair().secretKey, "new-phone", fresh);
    expect(m.identity.publicKey).toBe(alice.publicKey);

    const { m: bob, store: busy } = await device(r, generateKeyPair().secretKey, "bob");
    await bob.createChat([m.identity.publicKey]);
    expect(await Messenger.adoptIdentity(busy, alice.secretKey)).toBe(false);
  });
});
