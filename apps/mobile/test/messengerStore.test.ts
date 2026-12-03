import { describe, expect, it } from "vitest";
import { preparePersonal } from "../src/logic/schema";
import { SqlMessengerStore } from "../src/logic/messengerStore";
import { memoryDb } from "./helpers";

describe("messenger storage", () => {
  it("keeps values by key and lists by prefix in key order", async () => {
    const db = memoryDb();
    await preparePersonal(db);
    const s = new SqlMessengerStore(db);
    await s.set("msg:a:2", "two");
    await s.set("msg:a:1", "one");
    await s.set("msg:b:1", "other");
    await s.set("msg:a:1", "uno");
    expect(await s.list("msg:a:")).toEqual([
      ["msg:a:1", "uno"],
      ["msg:a:2", "two"],
    ]);
    await s.delete("msg:a:1");
    expect(await s.get("msg:a:1")).toBeNull();
    expect(await s.get("msg:b:1")).toBe("other");
  });
});
