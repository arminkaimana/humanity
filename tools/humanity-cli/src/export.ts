/**
 * Long-term offline archival package (Specification Sections 11.5, 23, 39, 40).
 * Produces a self-describing directory (and optionally a POSIX ustar TAR) readable without the project's software.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { listBlocks, readBlock, readGovernance } from "@humanity/core";
import {
  ChainVerifier,
  SEP,
  computeGenesisHash,
  isTombstone,
  objectHash,
  sha256,
  toHex,
  type BlockEntry,
  type GenesisManifest,
} from "@humanity/protocol";
import { getJson, jsonBytes, type ObjectStore } from "@humanity/storage";
import { CliError } from "./files.js";

export interface ExportOptions {
  store: ObjectStore;
  outDir: string;
  repoRoot: string | null;
  createdAt: Date;
  /** Message ids whose content must be replaced by tombstones (honored suppression notices). */
  redact?: Set<string>;
}

const START_HERE = (g: GenesisManifest, genesisHash: string, head: { height: number; hash: string }, messages: number, createdAt: string) => `START HERE
==========

This folder is a copy of HUMANITY, an archive of messages written by people for future generations.
It was exported on ${createdAt} (UTC, Gregorian calendar).

Network:         ${g.network_id}
Genesis hash:    ${genesisHash}
Last block:      ${head.height}
Last block hash: ${head.hash}
Messages:        ${messages}

HOW TO READ THE MESSAGES WITHOUT ANY SPECIAL SOFTWARE
  Open the files in messages/ named by year, for example messages/2026.txt.
  They are plain UTF-8 text. Every message shows its date, language, the generation it was
  addressed to, and the words exactly as the author wrote them.

HOW TO BROWSE AND SEARCH
  Open humanity-reader.html in any web browser. It works without an internet connection.
  Choose this folder when it asks for files.

HOW TO CHECK THAT NOTHING WAS CHANGED
  1. Find the genesis hash above in at least one source that does not come from this folder
     (a library record, a printed document, another copy of the archive). If they match, this
     copy descends from the same original.
  2. Run the independent verifier (needs Python 3):
       python3 -I verifier/humanity_verify.py archive . --genesis-hash ${genesisHash}
  3. SHA256SUMS lists a checksum for every file in this folder.

WHAT THE FOLDERS CONTAIN
  genesis/       The founding record of the archive (its "trust root").
  governance/    Records of every change of who was allowed to publish and certify.
  blocks/        The messages as they were certified, with digital signatures.
  anchors/       Evidence that the archive existed at certain dates (Bitcoin timestamps).
  messages/      The same messages as plain text and as JSON lines, one file per year.
  context/       Explanations of the era in which these messages were written, if included.
  verifier/      A small program that checks every signature and hash.
  docs/          The protocol and specification that define every file format.
  source/        The source code of the software, if included.

WHAT VERIFICATION PROVES, AND WHAT IT DOES NOT
  It proves that the messages are unchanged since independent Witnesses certified them, and in
  what order they were recorded. It does not prove who wrote a message, that its contents are
  true, or the exact moment it was written.

Built by us. Belonging to humanity. Designed to outlive us.
`;

function formatMessage(e: BlockEntry, height: number): string {
  const p = e.payload;
  const recipient = p.recipient.type === "future_year" ? `Humanity in ${p.recipient.year}` : p.recipient.type === "next_generation" ? "The next generation" : "All future generations";
  const author = p.author.identity_type === "anonymous" ? "Anonymous" : `${p.author.display_name} (self-declared, not verified)`;
  const lines = [
    "=".repeat(72),
    `Date recorded: ${p.created_at}    Language: ${p.language}    Block: ${height}`,
    `To: ${recipient}    Category: ${p.category}`,
    `From: ${author}${p.origin.country || p.origin.region ? `, ${[p.origin.region, p.origin.country].filter(Boolean).join(", ")}` : ""}`,
    `Message id: ${e.message_id}`,
    "",
    p.sealed
      ? `[Sealed family message${p.lineage?.public_label ? ` of ${p.lineage.public_label}` : ""}. Readable only with that family's key: open this archive in humanity-reader.html and enter the key. Ciphertext is in the JSONL file.]`
      : (p.content ?? ""),
  ];
  if (p.context_note) lines.push("", `Note for future readers: ${p.context_note}`);
  return lines.join("\n") + "\n\n";
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const s = statSync(full);
    if (s.isDirectory()) out.push(...walk(full));
    else if (s.isFile()) out.push(full);
  }
  return out;
}

function copyIfExists(from: string, to: string): boolean {
  if (!existsSync(from)) return false;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  return true;
}

export async function exportArchive(o: ExportOptions): Promise<{ manifest: Record<string, unknown>; snapshotHash: string }> {
  if (existsSync(o.outDir) && readdirSync(o.outDir).length > 0) throw new CliError(`Output directory is not empty: ${o.outDir}`);
  mkdirSync(o.outDir, { recursive: true });
  const genesis = await getJson<GenesisManifest>(o.store, "genesis/genesis.json");
  if (!genesis) throw new CliError("Source archive has no genesis manifest");
  const genesisHash = computeGenesisHash(genesis);
  const transitions = await readGovernance(o.store);
  const verifier = new ChainVerifier(genesis, transitions);
  const write = (rel: string, bytes: Uint8Array | string) => {
    const p = join(o.outDir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, bytes);
  };
  write("genesis/genesis.json", jsonBytes(genesis));
  for (const t of transitions) write(`governance/${t.transition.to_epoch}/transition.json`, jsonBytes(t));

  const { blocks, conflicts } = await listBlocks(o.store);
  if (conflicts.length) throw new CliError(`Source archive contains conflicting blocks at heights ${conflicts.map((c) => c.height).join(", ")}; resolve through governance before exporting`, 1);
  const byYear = new Map<string, { txt: string[]; jsonl: string[] }>();
  let messages = 0;
  for (const loc of blocks) {
    const b = await readBlock(o.store, loc);
    if (!b) throw new CliError(`Block ${loc.height} is incomplete in the source archive`, 1);
    const r = verifier.verifyNext(b);
    if (!r.ok) throw new CliError(`Block ${loc.height} failed verification: ${r.issues.map((i) => i.code).join(", ")}`, 1);
    if (o.redact?.size) {
      const { makeTombstone } = await import("@humanity/protocol");
      b.body.entries = b.body.entries.map((e) => (!isTombstone(e) && o.redact!.has(e.message_id) ? makeTombstone(e as BlockEntry, null) : e));
    }
    const dir = `blocks/${String(loc.height).padStart(12, "0")}/${loc.hash}`;
    write(`${dir}/header.json`, jsonBytes(b.header));
    write(`${dir}/body.json`, jsonBytes(b.body));
    write(`${dir}/certificate.json`, jsonBytes(b.certificate));
    for (const e of b.body.entries) {
      messages++;
      const year = isTombstone(e) ? b.header.created_at.slice(0, 4) : (e as BlockEntry).payload.created_at.slice(0, 4);
      if (!byYear.has(year)) byYear.set(year, { txt: [], jsonl: [] });
      const y = byYear.get(year)!;
      y.jsonl.push(JSON.stringify({ block_height: loc.height, ...e }));
      y.txt.push(isTombstone(e) ? `${"=".repeat(72)}\nMessage ${e.message_id}: content unavailable at this source (redacted).\n\n` : formatMessage(e as BlockEntry, loc.height));
    }
  }
  for (const [year, y] of byYear) {
    write(`messages/${year}.txt`, `Messages recorded in ${year}\n\n` + y.txt.join(""));
    write(`messages/${year}.jsonl`, y.jsonl.join("\n") + "\n");
  }
  for await (const key of o.store.list("anchors/")) write(key, (await o.store.get(key))!);
  for await (const key of o.store.list("suppressions/")) write(key, (await o.store.get(key))!);
  for await (const key of o.store.list("collections/")) write(key, (await o.store.get(key))!);

  const report = verifier.finish();
  const included: string[] = [];
  if (o.repoRoot) {
    const r = o.repoRoot;
    const docs: [string, string][] = [
      ["PROTOCOL.md", "docs/PROTOCOL.md"],
      ["docs/specification/SPECIFICATION.md", "docs/SPECIFICATION.md"],
      ["GENESIS_TEST.md", "docs/GENESIS_TEST.md"],
      ["GOVERNANCE.md", "docs/GOVERNANCE.md"],
      ["LICENSE", "LICENSE"],
      ["apps/reader/humanity-reader.html", "humanity-reader.html"],
      ["verifiers/python/humanity_verify.py", "verifier/humanity_verify.py"],
      ["verifiers/python/bip39-english.txt", "verifier/bip39-english.txt"],
      ["verifiers/python/README.md", "verifier/README.md"],
    ];
    for (const [from, to] of docs) if (copyIfExists(join(r, from), join(o.outDir, to))) included.push(to);
    if (existsSync(join(r, "context"))) for (const f of walk(join(r, "context"))) copyIfExists(f, join(o.outDir, "context", relative(join(r, "context"), f)));
  }
  write("START_HERE.txt", START_HERE(genesis, genesisHash, { height: report.head_height, hash: report.head_hash }, messages, o.createdAt.toISOString()));

  const files = walk(o.outDir).map((f) => ({ path: relative(o.outDir, f).split(sep).join("/"), sha256: toHex(sha256(new Uint8Array(readFileSync(f)))) }));
  write("SHA256SUMS", files.map((f) => `${f.sha256}  ${f.path}`).join("\n") + "\n");
  const manifest = {
    protocol: "HMP",
    version: 1,
    type: "archive_snapshot",
    network_id: genesis.network_id,
    genesis_hash: genesisHash,
    head_height: report.head_height,
    head_hash: report.head_hash,
    messages,
    created_at: o.createdAt.toISOString().replace(/\.\d{3}Z$/, "Z"),
    redacted: o.redact?.size ?? 0,
    files,
  };
  const snapshotHash = objectHash(SEP.SNAPSHOT, manifest);
  write("snapshot-manifest.json", jsonBytes({ ...manifest, snapshot_hash: snapshotHash }));
  return { manifest: { ...manifest, files: files.length, included }, snapshotHash };
}

/** Writes a POSIX ustar archive of a directory (no compression; compress with standard tools if desired). */
export function writeTar(dir: string, outFile: string): void {
  const chunks: Buffer[] = [];
  const header = (name: string, size: number, mtime: number) => {
    const h = Buffer.alloc(512, 0);
    let prefix = "";
    let base = name;
    if (Buffer.byteLength(name) > 100) {
      const cut = name.lastIndexOf("/", 154);
      prefix = name.slice(0, cut);
      base = name.slice(cut + 1);
      if (Buffer.byteLength(base) > 100 || Buffer.byteLength(prefix) > 155) throw new CliError(`Path too long for ustar: ${name}`);
    }
    h.write(base, 0, "utf8");
    h.write("0000644\0", 100);
    h.write("0000000\0", 108);
    h.write("0000000\0", 116);
    h.write(size.toString(8).padStart(11, "0") + "\0", 124);
    h.write(Math.floor(mtime).toString(8).padStart(11, "0") + "\0", 136);
    h.write("        ", 148);
    h.write("0", 156);
    h.write("ustar\0", 257);
    h.write("00", 263);
    h.write(prefix, 345, "utf8");
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    return h;
  };
  for (const f of walk(dir)) {
    const data = readFileSync(f);
    const name = relative(dir, f).split(sep).join("/");
    chunks.push(header(name, data.length, statSync(f).mtimeMs / 1000), data, Buffer.alloc((512 - (data.length % 512)) % 512, 0));
  }
  chunks.push(Buffer.alloc(1024, 0));
  writeFileSync(outFile, Buffer.concat(chunks));
}
