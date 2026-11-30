/**
 * HMP 2 archive layout and verification (HMP-2 Section 9).
 *
 * An archive is a mapping of relative paths to bytes (a directory, a tar file, anything equivalent):
 *
 *   hmp-archive.json                      { protocol, version, type: "archive", network }
 *   events/{id[0:2]}/{id}.json            signed event, exact JCS bytes
 *   tombstones/{id[0:2]}/{id}.json        { id, reason, by }
 *   manifests/{manifest_id}.ids           identifiers of a manifest's set
 *   timestamps/{root}.json                timestamp commitment
 *   timestamps/{root}.ids                 identifiers committed (optional)
 *   timestamps/{root}.ots                 OpenTimestamps proof (checked with OpenTimestamps software)
 */

import { PROTOCOL } from "../constants.js";
import { equalBytes, fromUtf8, isSha256Hex } from "../encoding.js";
import { canonicalBytes, parseStrictJson } from "../jcs.js";
import { merkleRoot } from "../merkle.js";
import { NETWORK_ID_PATTERN } from "../payload.js";
import { TOMBSTONE_REASONS, V2_VERSION } from "./constants.js";
import { verifySignedEvent, type Event, type ManifestBody, type SignedEvent } from "./event.js";
import { interpretEvents, type Interpretation } from "./interpret.js";
import { checkManifestList, inScope, isSortedIdSet, parseIdList, type TimestampCommitment, isTimestampCommitment } from "./sets.js";

export interface ArchiveInfo {
  protocol: "HMP";
  version: 2;
  type: "archive";
  network: string;
}

export interface Tombstone {
  id: string;
  reason: (typeof TOMBSTONE_REASONS)[number];
  by: string | null;
}

export interface ArchiveError {
  path: string;
  code: string;
}

export interface ArchiveReport {
  ok: boolean;
  network: string | null;
  counts: { events: number; tombstones: number; manifests: number; timestamps: number };
  errors: ArchiveError[];
  /** Manifests whose listed identifiers are not all present as events or tombstones. */
  incomplete_manifests: { manifest: string; missing: number }[];
  /** Timestamp commitments present without an .ots file. */
  timestamps_without_ots: string[];
  /** Paths that are not part of the layout; ignored. */
  ignored_paths: string[];
  interpretation: Interpretation;
}

const EVENT_PATH = /^events\/([0-9a-f]{2})\/([0-9a-f]{64})\.json$/;
const TOMBSTONE_PATH = /^tombstones\/([0-9a-f]{2})\/([0-9a-f]{64})\.json$/;
const MANIFEST_PATH = /^manifests\/([0-9a-f]{64})\.ids$/;
const TIMESTAMP_PATH = /^timestamps\/([0-9a-f]{64})\.(json|ids|ots)$/;

function parseCanonical(bytes: Uint8Array): { value: unknown; canonical: boolean } | null {
  try {
    const value = parseStrictJson(fromUtf8(bytes));
    return { value, canonical: equalBytes(canonicalBytes(value), bytes) };
  } catch {
    return null;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(o: Record<string, unknown>, keys: readonly string[]): boolean {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => k.includes(x));
}

export function isArchiveInfo(value: unknown): value is ArchiveInfo {
  return (
    isObject(value) &&
    exactKeys(value, ["protocol", "version", "type", "network"]) &&
    value.protocol === PROTOCOL &&
    value.version === V2_VERSION &&
    value.type === "archive" &&
    typeof value.network === "string" &&
    NETWORK_ID_PATTERN.test(value.network)
  );
}

export function isTombstone(value: unknown): value is Tombstone {
  return (
    isObject(value) &&
    exactKeys(value, ["id", "reason", "by"]) &&
    isSha256Hex(value.id) &&
    TOMBSTONE_REASONS.includes(value.reason as never) &&
    (value.by === null || isSha256Hex(value.by))
  );
}

/** Verifies an archive given as a map of relative paths ("/" separators, no leading slash) to bytes. */
export function verifyArchiveV2(files: ReadonlyMap<string, Uint8Array>): ArchiveReport {
  const errors: ArchiveError[] = [];
  const err = (path: string, code: string) => errors.push({ path, code });
  const ignored: string[] = [];

  let network: string | null = null;
  const infoBytes = files.get("hmp-archive.json");
  if (!infoBytes) err("hmp-archive.json", "archive_info_missing");
  else {
    const parsed = parseCanonical(infoBytes);
    if (!parsed || !isArchiveInfo(parsed.value)) err("hmp-archive.json", "archive_info_invalid");
    else network = parsed.value.network;
  }

  const events = new Map<string, Event>();
  const tombstones = new Map<string, Tombstone>();
  const manifestLists: [string, string, Uint8Array][] = [];
  const timestampFiles = new Map<string, Set<string>>();
  const paths = [...files.keys()].sort();

  for (const path of paths) {
    const bytes = files.get(path)!;
    let m: RegExpExecArray | null;
    if (path === "hmp-archive.json") continue;
    if ((m = EVENT_PATH.exec(path))) {
      const [, prefix, fileId] = m as unknown as [string, string, string];
      const parsed = parseCanonical(bytes);
      if (!parsed) {
        err(path, "json");
        continue;
      }
      if (!parsed.canonical) err(path, "not_canonical");
      const r = verifySignedEvent(parsed.value, network ?? undefined);
      if (!r.ok) {
        const codes = new Set(r.issues.map((i) => (["size", "difficulty", "signature", "network_mismatch", "encoding"].includes(i.code) ? i.code : "shape")));
        for (const c of [...codes].sort()) err(path, c);
        continue;
      }
      if (r.id !== fileId) err(path, "id_mismatch");
      else if (prefix !== fileId.slice(0, 2)) err(path, "misplaced");
      else if (parsed.canonical) events.set(r.id, r.event);
    } else if ((m = TOMBSTONE_PATH.exec(path))) {
      const [, prefix, fileId] = m as unknown as [string, string, string];
      const parsed = parseCanonical(bytes);
      if (!parsed || !parsed.canonical || !isTombstone(parsed.value)) err(path, "tombstone_invalid");
      else if (parsed.value.id !== fileId || prefix !== fileId.slice(0, 2)) err(path, "id_mismatch");
      else tombstones.set(fileId, parsed.value);
    } else if ((m = MANIFEST_PATH.exec(path))) {
      manifestLists.push([path, m[1]!, bytes]);
    } else if ((m = TIMESTAMP_PATH.exec(path))) {
      if (!timestampFiles.has(m[1]!)) timestampFiles.set(m[1]!, new Set());
      timestampFiles.get(m[1]!)!.add(m[2]!);
    } else {
      ignored.push(path);
    }
  }

  const incomplete: ArchiveReport["incomplete_manifests"] = [];
  for (const [path, manifestId, bytes] of manifestLists) {
    const manifest = events.get(manifestId);
    if (!manifest || manifest.kind !== "manifest") {
      err(path, "manifest_missing");
      continue;
    }
    let ids: string[] | null = null;
    try {
      ids = parseIdList(fromUtf8(bytes));
    } catch {
      ids = null;
    }
    if (ids === null) {
      err(path, "manifest_unsorted");
      continue;
    }
    const body = manifest.body as ManifestBody;
    const listIssues = checkManifestList(body, ids);
    for (const c of listIssues) err(path, c);
    if (listIssues.length > 0) continue;
    let missing = 0;
    let outOfScope = false;
    for (const id of ids) {
      const e = events.get(id);
      if (e) {
        if (!inScope(e, id, body.scope)) outOfScope = true;
      } else if (!tombstones.has(id)) missing++;
    }
    if (outOfScope) err(path, "out_of_scope");
    if (missing > 0) incomplete.push({ manifest: manifestId, missing });
  }

  const withoutOts: string[] = [];
  for (const [root, kinds] of [...timestampFiles.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const jsonPath = `timestamps/${root}.json`;
    const commitmentBytes = files.get(jsonPath);
    if (!commitmentBytes) {
      err(jsonPath, "timestamp_missing");
      continue;
    }
    const parsed = parseCanonical(commitmentBytes);
    if (!parsed || !parsed.canonical || !isTimestampCommitment(parsed.value)) {
      err(jsonPath, "timestamp_invalid");
      continue;
    }
    const c: TimestampCommitment = parsed.value;
    if (c.merkle_root !== root) err(jsonPath, "timestamp_root_mismatch");
    if (network !== null && c.network !== network) err(jsonPath, "network_mismatch");
    if (kinds.has("ids")) {
      const idsPath = `timestamps/${root}.ids`;
      let ids: string[] | null = null;
      try {
        ids = parseIdList(fromUtf8(files.get(idsPath)!));
      } catch {
        ids = null;
      }
      if (ids === null || !isSortedIdSet(ids) || ids.length !== c.count || merkleRoot(ids) !== c.merkle_root) err(idsPath, "timestamp_inclusion");
    }
    if (!kinds.has("ots")) withoutOts.push(root);
  }

  errors.sort((a, b) => (a.path !== b.path ? (a.path < b.path ? -1 : 1) : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return {
    ok: errors.length === 0,
    network,
    counts: { events: events.size, tombstones: tombstones.size, manifests: manifestLists.length, timestamps: timestampFiles.size },
    errors,
    incomplete_manifests: incomplete.sort((a, b) => (a.manifest < b.manifest ? -1 : 1)),
    timestamps_without_ots: withoutOts,
    ignored_paths: ignored,
    interpretation: interpretEvents(events),
  };
}

/** Archive paths for writing (Section 9.2). */
export function eventPath(id: string): string {
  return `events/${id.slice(0, 2)}/${id}.json`;
}
export function tombstonePath(id: string): string {
  return `tombstones/${id.slice(0, 2)}/${id}.json`;
}
export function manifestListPath(manifestId: string): string {
  return `manifests/${manifestId}.ids`;
}

export function archiveInfo(network: string): ArchiveInfo {
  return { protocol: PROTOCOL, version: V2_VERSION, type: "archive", network };
}

export type { SignedEvent };
