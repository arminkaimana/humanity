/**
 * Signed companion records: Era Context Archive releases (Section 38.4), collection manifests (41.3) and the
 * institutional deposit registry (40.4). These never change history; they are signed by keys authorized in governance.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import {
  PROTOCOL,
  PROTOCOL_VERSION,
  SEP,
  countRecordSignatures,
  isSha256Hex,
  recordHash,
  sha256,
  signRecord,
  toHex,
  verifyCollectionManifest,
  verifyContextRelease,
  type CollectionManifest,
  type ContextReleaseManifest,
  type KeyPair,
  type SignedRecord,
} from "@humanity/protocol";
import { CliError, readJsonFile } from "./files.js";

const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const s = statSync(full);
    if (s.isDirectory()) out.push(...filesUnder(full));
    else if (s.isFile()) out.push(full);
  }
  return out;
}

/** Builds an unsigned context release manifest over every file in a directory. */
export function buildContextRelease(dir: string, networkId: string, release: string, aiDisclosure: string): ContextReleaseManifest {
  if (!/^\d{4}\.\d+$/.test(release)) throw new CliError("Release must look like 2027.1");
  const files: Record<string, string> = {};
  for (const f of filesUnder(dir)) files[relative(dir, f).split(sep).join("/")] = toHex(sha256(new Uint8Array(readFileSync(f))));
  if (Object.keys(files).length === 0) throw new CliError(`No files in ${dir}`);
  return { protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "context_release", network_id: networkId, release, created_at: now(), ai_assistance_disclosure: aiDisclosure, files };
}

export function buildCollection(networkId: string, id: string, title: string, description: string, messageIds: string[], curator: KeyPair): CollectionManifest {
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(id)) throw new CliError("Collection id must be lowercase letters, digits and dashes");
  if (!messageIds.every(isSha256Hex)) throw new CliError("Every message id must be 64 lowercase hex characters");
  return {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type: "collection_manifest",
    network_id: networkId,
    collection_id: id,
    title,
    description,
    curator_key_id: curator.keyId,
    message_ids: [...new Set(messageIds)],
    created_at: now(),
  };
}

const SEPARATOR = { context_release: SEP.CONTEXT, collection_manifest: SEP.COLLECTION } as const;

/** Adds this key's signature to a record file, which may be unsigned ({record}) or partially signed. */
export function addSignature(file: string, key: KeyPair): SignedRecord<ContextReleaseManifest | CollectionManifest> {
  const raw = readJsonFile<SignedRecord<ContextReleaseManifest | CollectionManifest> | ContextReleaseManifest | CollectionManifest>(file);
  const signed = "record" in raw ? raw : { record: raw, signatures: [] };
  const sepFor = SEPARATOR[signed.record.type as keyof typeof SEPARATOR];
  if (!sepFor) throw new CliError("Unsupported record type");
  if (signed.signatures.some((s) => s.key_id === key.keyId)) return signed;
  signed.signatures.push(signRecord(sepFor, signed.record, key.secretKey, key.publicKey));
  writeFileSync(file, JSON.stringify(signed, null, 2) + "\n");
  return signed;
}

export function verifyRecordFile(file: string, authorizedKeys: string[], contentDir: string | null): { ok: boolean; hash: string; valid_signatures: number; problems: string[] } {
  const signed = readJsonFile<SignedRecord<ContextReleaseManifest | CollectionManifest>>(file);
  const problems: string[] = [];
  let ok: boolean;
  let valid = 0;
  if (signed.record.type === "context_release") {
    ok = verifyContextRelease(signed as SignedRecord<ContextReleaseManifest>, authorizedKeys);
    valid = countRecordSignatures(SEP.CONTEXT, signed, authorizedKeys);
    if (contentDir) {
      for (const [path, digest] of Object.entries((signed.record as ContextReleaseManifest).files)) {
        const full = join(contentDir, ...path.split("/"));
        if (!existsSync(full)) problems.push(`missing: ${path}`);
        else if (toHex(sha256(new Uint8Array(readFileSync(full)))) !== digest) problems.push(`changed: ${path}`);
      }
    }
  } else if (signed.record.type === "collection_manifest") {
    ok = verifyCollectionManifest(signed as SignedRecord<CollectionManifest>, authorizedKeys);
    valid = countRecordSignatures(SEP.COLLECTION, signed, authorizedKeys);
  } else throw new CliError("Unsupported record type");
  return { ok: ok && problems.length === 0, hash: recordHash(SEPARATOR[signed.record.type], signed.record), valid_signatures: valid, problems };
}

export interface DepositEntry {
  institution: string;
  snapshot_hash: string;
  identifier: string;
  deposited_at: string;
  verified_at: string | null;
  status: "submitted" | "verified" | "failed";
  note: string | null;
}

/** Appends to the public deposit registry (JSONL, one entry per line; entries are never rewritten). */
export function recordDeposit(registry: string, entry: DepositEntry): void {
  if (!isSha256Hex(entry.snapshot_hash)) throw new CliError("snapshot_hash must be a SHA-256 hex digest");
  mkdirSync(dirname(registry), { recursive: true });
  appendFileSync(registry, JSON.stringify(entry) + "\n");
}

/** Verifies a retrieved deposit copy: its snapshot manifest hash and every file checksum. */
export function verifyDepositCopy(dir: string, expectedSnapshotHash: string): { ok: boolean; problems: string[] } {
  const manifestPath = join(dir, "snapshot-manifest.json");
  const problems: string[] = [];
  if (!existsSync(manifestPath)) return { ok: false, problems: ["snapshot-manifest.json missing"] };
  const { snapshot_hash, ...manifest } = readJsonFile<Record<string, unknown> & { snapshot_hash: string; files: { path: string; sha256: string }[] }>(manifestPath);
  const recomputed = recordHash(SEP.SNAPSHOT, manifest);
  if (recomputed !== snapshot_hash || snapshot_hash !== expectedSnapshotHash) problems.push(`snapshot hash mismatch (expected ${expectedSnapshotHash}, manifest ${snapshot_hash}, recomputed ${recomputed})`);
  for (const f of manifest.files) {
    const full = join(dir, ...f.path.split("/"));
    if (!existsSync(full)) problems.push(`missing: ${f.path}`);
    else if (toHex(sha256(new Uint8Array(readFileSync(full)))) !== f.sha256) problems.push(`changed: ${f.path}`);
  }
  return { ok: problems.length === 0, problems };
}
