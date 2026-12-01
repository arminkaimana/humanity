import { describe, expect, it } from "vitest";
import { HttpRelay, MemoryStore, Messenger } from "@humanity/messenger";
import { translator } from "../src/i18n";
import { checkInbox, noticeText } from "../src/logic/inbox";
import { RelayClient } from "../src/logic/relay";
import { preparePersonal } from "../src/logic/schema";
import { ReceivedLettersStore, SealedLettersStore } from "../src/logic/sealed";
import { memoryDb, testRelay } from "./helpers";

const noTimeLock = { lock: async () => new Uint8Array(), unlock: async () => Promise.reject(new Error("not yet")) };

describe("checking the inbox in the background", () => {
  it("reports new messages per chat by the saved name, without their text", async () => {
    const r = await testRelay({ minDifficulty: 0 });
    const now = () => r.clock.now();
    const alice = await Messenger.open(new MemoryStore(), new HttpRelay("http://localhost:8870", r.fetchFn), { now });
    const bob = await Messenger.open(new MemoryStore(), new HttpRelay("http://localhost:8870", r.fetchFn), { now });
    await alice.publishKeyPackages();
    await bob.publishKeyPackages();
    await bob.saveContact(alice.card(), "Alice");

    const db = memoryDb();
    await preparePersonal(db);
    const parts = { messenger: bob, sealed: new SealedLettersStore(db, now), received: new ReceivedLettersStore(db, now), relay: new RelayClient(r.base, r.fetchFn), timeLock: noTimeLock };

    const chat = await alice.createChat([bob.identity.publicKey]);
    const first = await checkInbox(parts);
    expect(first.errors).toEqual([]);
    expect(first.notices).toEqual([{ kind: "chat", chat, name: "Alice", count: 0 }]);

    await alice.sendText(chat, "Secret plans for Saturday");
    await alice.sendText(chat, "And the gift");
    const second = await checkInbox(parts);
    expect(second.notices).toEqual([{ kind: "chat", chat, name: "Alice", count: 2 }]);

    const t = translator("en");
    const text = noticeText(second.notices[0]!, t);
    expect(text.body).toContain("Alice");
    expect(JSON.stringify(text)).not.toContain("Secret");
    expect(noticeText({ kind: "chat", chat, name: null, count: 1 }, t).body).not.toContain("null");

    // Nothing new: no notice.
    expect((await checkInbox(parts)).notices).toEqual([]);
  });

  it("keeps checking letters when the chats fail", async () => {
    const r = await testRelay({ minDifficulty: 0 });
    const db = memoryDb();
    await preparePersonal(db);
    const broken = { sync: async () => Promise.reject(new Error("offline")) } as unknown as Messenger;
    const res = await checkInbox({ messenger: broken, sealed: new SealedLettersStore(db), received: new ReceivedLettersStore(db), relay: new RelayClient(r.base, r.fetchFn), timeLock: noTimeLock });
    expect(res.errors).toEqual(["chats: offline"]);
    expect(res.notices).toEqual([]);
  });
});
