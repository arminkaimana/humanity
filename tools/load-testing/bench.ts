/**
 * Archive-scale benchmark (Specification Section 25.5). Synthetic data only.
 * Usage: pnpm --filter @humanity/load-testing bench -- [messages=100000] [perBlock=1000] [dir]
 */
import { mkdtempSync } from "node:fs";
import { cpus, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { ReadService, defaultSettings, iterateBlocks, rebuildIndex, writeBlock, writeGenesis } from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { ChainVerifier, testing, type BlockEntry } from "@humanity/protocol";
import { FilesystemStore } from "@humanity/storage/fs";

const total = Number(process.argv[2] ?? 100_000);
const perBlock = Number(process.argv[3] ?? 1000);
const dir = process.argv[4] ?? mkdtempSync(join(tmpdir(), "humanity-bench-"));
const net = testing.createTestNetwork("humanity-bench");
const store = new FilesystemStore(join(dir, "archive"));
await writeGenesis(store, net.genesis);
const t = (label: string, start: number) => {
  const s = (performance.now() - start) / 1000;
  console.log(`${label}: ${s.toFixed(1)} s`);
  return s;
};
const words = ["future", "memory", "river", "child", "light", "garden", "ocean", "hope", "stone", "song", "bread", "letter"];
let t0 = performance.now();
const state = { height: 0, previousHash: net.genesisHash, sequence: 0 };
for (let n = 0; n < total; ) {
  const entries: BlockEntry[] = [];
  for (let i = 0; i < perBlock && n < total; i++, n++) {
    const content = `Synthetic benchmark message ${n}: ${words[n % 12]} ${words[(n * 7) % 12]} ${words[(n * 5) % 12]} for the people of the future.`;
    entries.push(testing.makeEntry(net, testing.testDraft(net.networkId, n, { content, createdAt: new Date(Date.UTC(2026, 10, 29, 10, 0, 0)) })));
  }
  await writeBlock(store, testing.makeBlock(net, entries, state, { createdAt: "2026-11-29T12:00:00Z" }));
}
const build = t(`Built and wrote ${total} messages in ${state.height} blocks`, t0);

t0 = performance.now();
const v = new ChainVerifier(net.genesis);
const mem0 = process.memoryUsage().rss;
let peak = mem0;
for await (const b of iterateBlocks(store)) {
  v.verifyNext(b);
  peak = Math.max(peak, process.memoryUsage().rss);
}
const report = v.finish();
const verify = t(`Streaming verification (ok=${report.ok}, ${report.messages} messages)`, t0);

const db = new SqliteDatabase(join(dir, "index.sqlite"));
await migrate(db, initialMigrations);
t0 = performance.now();
const rebuilt = await rebuildIndex(db, store, net.genesis);
const index = t(`Index rebuild (ok=${rebuilt.ok})`, t0);

const config = { environment: "test" as const, genesis: net.genesis, ...defaultSettings(testing.TEST_POLICY, "bench-secret-bench-secret-bench-secret") };
const read = new ReadService(db, store, config, async () => []);
const samples: number[] = [];
const queries = ["river", "garden hope", "message 4242", "ocean", "nothing-matches-this"];
for (let i = 0; i < 100; i++) {
  const s = performance.now();
  await read.listMessages({ q: queries[i % queries.length], limit: 20 });
  samples.push(performance.now() - s);
}
samples.sort((a, b) => a - b);
const lookups: number[] = [];
const ids = (await db.all<{ message_id: string }>("SELECT message_id FROM published_messages ORDER BY RANDOM() LIMIT 100")).map((r) => r.message_id);
for (const id of ids) {
  const s = performance.now();
  await read.message(id);
  lookups.push(performance.now() - s);
}
lookups.sort((a, b) => a - b);
const result = {
  messages: total,
  blocks: state.height,
  hardware: { cpu: cpus()[0]?.model, cores: cpus().length, memory_gib: +(totalmem() / 2 ** 30).toFixed(1), node: process.version, platform: process.platform },
  build_seconds: +build.toFixed(1),
  streaming_verify_seconds: +verify.toFixed(1),
  verify_messages_per_second: Math.round(total / verify),
  verify_peak_rss_mib: Math.round(peak / 2 ** 20),
  index_rebuild_seconds: +index.toFixed(1),
  search_p50_ms: +samples[49]!.toFixed(1),
  search_p95_ms: +samples[94]!.toFixed(1),
  message_lookup_p95_ms: +lookups[94]!.toFixed(1),
  conditions: "Single process, local SSD, SQLite LIKE search, no network, warm cache after rebuild; search uses full-text LIKE over 100k rows.",
};
console.log(JSON.stringify(result, null, 2));
db.close();
