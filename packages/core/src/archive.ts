/** Reading and writing the archive layout (PROTOCOL.md Section 12) and rebuilding derived indexes. */

import type { SqlDatabase, SqlStatement } from "@humanity/database";
import {
  ChainVerifier,
  computeBlockHash,
  isTombstone,
  keyIdOf,
  type ArchiveBlock,
  type ArchiveReport,
  type BlockEntry,
  type GenesisManifest,
  type GovernanceTransitionCertificate,
} from "@humanity/protocol";
import { archiveKeys, getJson, jsonBytes, type ObjectStore } from "@humanity/storage";

export async function writeBlock(store: ObjectStore, block: ArchiveBlock): Promise<string[]> {
  const hash = computeBlockHash(block.header);
  const keys = [archiveKeys.blockHeader(block.header.height, hash), archiveKeys.blockBody(block.header.height, hash), archiveKeys.blockCertificate(block.header.height, hash)];
  await store.putImmutable(keys[0]!, jsonBytes(block.header));
  await store.putImmutable(keys[1]!, jsonBytes(block.body));
  await store.putImmutable(keys[2]!, jsonBytes(block.certificate));
  return keys;
}

export async function writeGenesis(store: ObjectStore, genesis: GenesisManifest): Promise<void> {
  await store.putImmutable(archiveKeys.genesis(), jsonBytes(genesis));
}

/**
 * Governance transitions are append-only. Each transition is also stored immutably by epoch, and the combined
 * list is written under a versioned key so that no object is ever overwritten.
 */
export async function writeGovernance(store: ObjectStore, transitions: GovernanceTransitionCertificate[]): Promise<void> {
  for (const t of transitions) await store.putImmutable(`governance/${t.transition.to_epoch}/transition.json`, jsonBytes(t));
}

export async function readGovernance(store: ObjectStore): Promise<GovernanceTransitionCertificate[]> {
  const out: GovernanceTransitionCertificate[] = [];
  for (let epoch = 2; ; epoch++) {
    const t = await getJson<GovernanceTransitionCertificate>(store, `governance/${epoch}/transition.json`);
    if (!t) break;
    out.push(t);
  }
  return out;
}

export interface BlockLocation {
  height: number;
  hash: string;
}

/** Lists block directories by height. Reports heights with more than one block (fork evidence) separately. */
export async function listBlocks(store: ObjectStore): Promise<{ blocks: BlockLocation[]; conflicts: { height: number; hashes: string[] }[] }> {
  const byHeight = new Map<number, Set<string>>();
  for await (const key of store.list("blocks/")) {
    const m = /^blocks\/(\d{12})\/([0-9a-f]{64})\/header\.json$/.exec(key);
    if (!m) continue;
    const h = Number(m[1]);
    if (!byHeight.has(h)) byHeight.set(h, new Set());
    byHeight.get(h)!.add(m[2]!);
  }
  const heights = [...byHeight.keys()].sort((a, b) => a - b);
  const blocks: BlockLocation[] = [];
  const conflicts: { height: number; hashes: string[] }[] = [];
  for (const h of heights) {
    const hashes = [...byHeight.get(h)!].sort();
    if (hashes.length > 1) conflicts.push({ height: h, hashes });
    blocks.push({ height: h, hash: hashes[0]! });
  }
  return { blocks, conflicts };
}

export async function readBlock(store: ObjectStore, loc: BlockLocation): Promise<ArchiveBlock | null> {
  const header = await getJson<ArchiveBlock["header"]>(store, archiveKeys.blockHeader(loc.height, loc.hash));
  const body = await getJson<ArchiveBlock["body"]>(store, archiveKeys.blockBody(loc.height, loc.hash));
  const certificate = await getJson<ArchiveBlock["certificate"]>(store, archiveKeys.blockCertificate(loc.height, loc.hash));
  if (!header || !body || !certificate) return null;
  return { header, body, certificate };
}

export async function* iterateBlocks(store: ObjectStore): AsyncIterable<ArchiveBlock> {
  const { blocks } = await listBlocks(store);
  for (const loc of blocks) {
    const b = await readBlock(store, loc);
    if (b) yield b;
  }
}

/** Verifies a complete archive held in a store, trusting only the supplied genesis manifest. */
export async function verifyStoredArchive(store: ObjectStore, genesis: GenesisManifest): Promise<ArchiveReport & { conflicts: { height: number; hashes: string[] }[]; missing: number[] }> {
  const transitions = await readGovernance(store);
  const v = new ChainVerifier(genesis, transitions);
  const { blocks, conflicts } = await listBlocks(store);
  const missing: number[] = [];
  for (const loc of blocks) {
    const b = await readBlock(store, loc);
    if (!b) {
      missing.push(loc.height);
      continue;
    }
    v.verifyNext(b);
  }
  const report = v.finish();
  return { ...report, ok: report.ok && conflicts.length === 0 && missing.length === 0, conflicts, missing };
}

export function indexStatements(block: ArchiveBlock, blockHash: string): SqlStatement[] {
  const h = block.header;
  const statements: SqlStatement[] = [
    {
      sql: `INSERT OR IGNORE INTO block_index (height, epoch, block_hash, previous_block_hash, created_at, message_count, first_message_sequence, last_message_sequence, merkle_root)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [h.height, h.epoch, blockHash, h.previous_block_hash, h.created_at, h.message_count, h.first_message_sequence, h.last_message_sequence, h.merkle_root],
    },
  ];
  block.body.entries.forEach((e, i) => {
    if (isTombstone(e)) return;
    const p = (e as BlockEntry).payload;
    const searchText = [p.content, p.context_note, p.author.display_name, p.origin.region].filter(Boolean).join(" ").toLowerCase();
    statements.push({
      sql: `INSERT OR IGNORE INTO published_messages (message_id, sequence, block_height, block_index, created_at, created_year, language, country, category, recipient_type,
              recipient_year, identity_type, display_name, lineage_tag, author_key_id, content, search_text, sealed_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        e.message_id,
        h.first_message_sequence + i,
        h.height,
        i,
        p.created_at,
        Number(p.created_at.slice(0, 4)),
        p.language,
        p.origin.country,
        p.category,
        p.recipient.type,
        p.recipient.year,
        p.author.identity_type,
        p.author.display_name,
        p.lineage?.tag ?? null,
        p.author_key ? keyIdOf(p.author_key.public_key) : null,
        p.content ?? "",
        searchText,
        p.sealed ? JSON.stringify({ ...p.sealed, nonce: p.nonce }) : null,
      ],
    });
  });
  return statements;
}

/** Rebuilds the public search index from verified archival blocks (Section 15.1: indexes are disposable). */
export async function rebuildIndex(db: SqlDatabase, store: ObjectStore, genesis: GenesisManifest): Promise<{ blocks: number; messages: number; ok: boolean }> {
  const transitions = await readGovernance(store);
  const v = new ChainVerifier(genesis, transitions);
  await db.batch([{ sql: "DELETE FROM published_messages" }, { sql: "DELETE FROM block_index" }]);
  let blocks = 0;
  let messages = 0;
  for await (const b of iterateBlocks(store)) {
    const r = v.verifyNext(b);
    if (!r.ok) return { blocks, messages, ok: false };
    await db.batch(indexStatements(b, r.block_hash));
    blocks++;
    messages += b.body.entries.length;
  }
  const notices = await db.all<{ message_id: string; scope: string }>("SELECT message_id, scope FROM suppression_notices");
  for (const n of notices) await db.run("UPDATE published_messages SET suppressed_scope = ? WHERE message_id = ?", [n.scope, n.message_id]);
  return { blocks, messages, ok: true };
}
