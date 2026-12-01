/**
 * HMP 2 archive export and import (HMP-2 Section 9.2). An archive is a map of relative paths to bytes; the caller writes
 * it to a directory, a tar file or any other medium.
 */

import { canonicalBytes, fromUtf8, utf8, v2 } from "@humanity/protocol";
import type { TimestampService } from "./timestamps.js";
import type { EventStore, SignedEvent } from "./store.js";

/**
 * Builds the archive of everything this node holds. Events this node withholds are exported as tombstones, never as
 * content, so that an export never redistributes what the node decided not to serve.
 */
export async function exportArchiveV2(store: EventStore, timestamps: TimestampService | null): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  files.set("hmp-archive.json", canonicalBytes(v2.archiveInfo(store.network)));
  for await (const row of store.all()) {
    if (row.withheld_reason) {
      const reason = (["retracted", "filtered", "policy"].includes(row.withheld_reason) ? row.withheld_reason : "policy") as v2.Tombstone["reason"];
      files.set(v2.tombstonePath(row.id), canonicalBytes({ id: row.id, reason, by: row.withheld_by }));
    } else {
      files.set(v2.eventPath(row.id), utf8(row.signed_json));
    }
  }
  for (const t of await store.tombstones()) if (!files.has(v2.eventPath(t.id))) files.set(v2.tombstonePath(t.id), canonicalBytes(t));
  const lists = await store.db.all<{ manifest_id: string; ids_text: string }>("SELECT manifest_id, ids_text FROM hmp2_manifest_lists ORDER BY manifest_id");
  for (const l of lists) if (files.has(v2.eventPath(l.manifest_id))) files.set(v2.manifestListPath(l.manifest_id), utf8(l.ids_text));
  if (timestamps) {
    for (const t of await timestamps.exportFiles()) {
      files.set(`timestamps/${t.root}.json`, utf8(t.commitment));
      files.set(`timestamps/${t.root}.ids`, utf8(t.ids));
      if (t.ots) files.set(`timestamps/${t.root}.ots`, t.ots);
    }
  }
  return files;
}

export interface ImportReport {
  stored: number;
  already_held: number;
  rejected: { path: string; codes: string[] }[];
  tombstones: number;
}

/** Imports the valid events of an archive (another Guardian's export, a disk, a deposit). Every event is verified. */
export async function importArchiveV2(store: EventStore, files: ReadonlyMap<string, Uint8Array>): Promise<ImportReport> {
  const report: ImportReport = { stored: 0, already_held: 0, rejected: [], tombstones: 0 };
  const { parseStrictJson } = await import("@humanity/protocol");
  for (const [path, bytes] of [...files.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const m = /^events\/[0-9a-f]{2}\/([0-9a-f]{64})\.json$/.exec(path);
    if (m) {
      let value: unknown;
      try {
        value = parseStrictJson(fromUtf8(bytes));
      } catch {
        report.rejected.push({ path, codes: ["json"] });
        continue;
      }
      const r = v2.verifySignedEvent(value, store.network);
      if (!r.ok || r.id !== m[1]) {
        report.rejected.push({ path, codes: r.ok ? ["id_mismatch"] : [...new Set(r.issues.map((i) => i.code))] });
        continue;
      }
      if (v2.isTransientKind(r.event.kind)) {
        report.rejected.push({ path, codes: ["transient"] });
        continue;
      }
      if ((await store.put(value as SignedEvent, r.id)) === "created") report.stored++;
      else report.already_held++;
      continue;
    }
    const t = /^tombstones\/[0-9a-f]{2}\/([0-9a-f]{64})\.json$/.exec(path);
    if (t) {
      try {
        const value = parseStrictJson(fromUtf8(bytes));
        if (v2.isTombstone(value) && value.id === t[1] && !(await store.has(value.id))) {
          await store.addTombstone(value.id, value.reason, value.by);
          report.tombstones++;
        }
      } catch {
        report.rejected.push({ path, codes: ["tombstone_invalid"] });
      }
    }
  }
  return report;
}
