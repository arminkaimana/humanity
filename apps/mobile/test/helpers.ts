import { ManualClock, hmp2 } from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { createRelayApp } from "@humanity/server";
import { generateKeyPair, v2 } from "@humanity/protocol";
import type { FetchFn } from "../src/logic/relay";

export const NET = "humanity-app-test";

export function memoryDb(): SqliteDatabase {
  return new SqliteDatabase(":memory:");
}

export const body = (content: string): v2.MemoryBody => ({
  language: "en",
  display_name: null,
  identity_type: "anonymous",
  authorship: "human",
  assisted_by: null,
  origin: null,
  recipient: { type: "next_generation", year: null },
  category: "other",
  content,
  context_note: null,
  lineage: null,
});

export function memory(text: string, createdAt = "2026-11-30T11:00:00Z", key = generateKeyPair()) {
  return v2.createEvent({ network: NET, kind: "memory", body: body(text), createdAt }, key.secretKey, key.publicKey);
}

/** A real relay (the node's own code) answering in-process, with a fetch function over it. No network is used. */
export async function testRelay(opts: { minDifficulty?: number; clock?: ManualClock } = {}) {
  const clock = opts.clock ?? new ManualClock(new Date("2026-11-30T12:00:00Z"));
  const db = new SqliteDatabase(":memory:");
  await migrate(db, initialMigrations);
  const relay = new hmp2.RelayService(
    db,
    {
      network: NET,
      software: "test",
      minDifficulty: { memory: opts.minDifficulty ?? 4 },
      defaultMinDifficulty: 0,
      acceptedKinds: [...v2.EVENT_KINDS],
      maxFutureSeconds: 600,
      dailyLimitPerClient: 0,
      policy: "test policy",
      retention: "test",
      filterLists: [],
      operatorKey: null,
      abuseSecret: "test-secret",
    },
    clock,
  );
  const app = createRelayApp({ relay, acceptSubmissions: true, clientIdentifier: () => "test-client" });
  const base = "http://relay.test";
  const fetchFn: FetchFn & ((url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<Response>) = async (url, init) => app.request(url, init as RequestInit);
  return { base, relay, fetchFn, clock };
}
