#!/usr/bin/env node
// Reproducible, signed releases (SPECIFICATION Section 10, docs/operations/RELEASES.md).
//
//   node tools/release/release.mjs build  [--out DIR]          build every artifact and write humanity-release.json
//   node tools/release/release.mjs sign   --key FILE [--out DIR] sign the manifest with an OpenSSH key (ssh-keygen -Y sign)
//   node tools/release/release.mjs verify [--out DIR] [--manifest FILE] [--rebuild] [--live URL]
//                                                              check the signature against RELEASE_SIGNERS and, with
//                                                              --rebuild, rebuild from this checkout and compare hashes;
//                                                              with --live URL, compare the website a deployment serves
//
// The manifest lists the SHA-256 of every file of the website, the Cloudflare Worker bundle and the CLI bundle. It
// carries no time and no machine-specific path, so two builds of the same commit with the same toolchain give the
// same bytes. The signature only says "the operator built this"; anyone can check the claim by rebuilding.
// Signing uses OpenSSH signatures, a maintained and published format; nothing here is new cryptography.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const NAMESPACE = "humanity-release";
const SIGNER = "release@humanmemoryprotocol.org";
const FORMAT = "humanity-release-1";

/** What a release contains: directory or file in the repository, and the command that builds it. */
const ARTIFACTS = [
  { name: "web", path: "apps/web/dist", build: ["pnpm", ["--filter", "@humanity/web", "run", "build:release"]] },
  // Wrangler adds a README.md with the build time; it is not deployed, so it is left out.
  { name: "worker", path: "apps/api/dist", build: ["pnpm", ["--filter", "@humanity/api", "run", "build:release"]], ignore: ["README.md"] },
  { name: "cli", path: "tools/humanity-cli/dist", build: ["pnpm", ["--filter", "@humanity/cli", "run", "build"]] },
];

function args() {
  const [command, ...rest] = process.argv.slice(2);
  const opts = { command, out: join(ROOT, "release"), key: null, manifest: null, rebuild: false, live: null };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--out") opts.out = resolve(rest[++i]);
    else if (a === "--key") opts.key = resolve(rest[++i]);
    else if (a === "--manifest") opts.manifest = resolve(rest[++i]);
    else if (a === "--rebuild") opts.rebuild = true;
    else if (a === "--live") opts.live = rest[++i];
    else throw new Error(`unknown option ${a}`);
  }
  return opts;
}

function run(cmd, argv, options = {}) {
  return execFileSync(cmd, argv, { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", ...options }).trim();
}

function files(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(p));
    else if (entry.isFile() && entry.name !== ".DS_Store") out.push(p);
  }
  return out;
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function commitInfo() {
  const commit = run("git", ["rev-parse", "HEAD"]);
  const dirty = run("git", ["status", "--porcelain", "--untracked-files=no"]) !== "";
  return { commit, dirty };
}

function toolchain() {
  return { node: process.version, pnpm: run("pnpm", ["--version"]) };
}

/** Builds every artifact from a clean output directory and returns the manifest. */
function build() {
  const { commit, dirty } = commitInfo();
  const env = { ...process.env, SOURCE_DATE_EPOCH: run("git", ["log", "-1", "--format=%ct"]), TZ: "UTC", LC_ALL: "C" };
  const artifacts = [];
  for (const a of ARTIFACTS) {
    const dir = join(ROOT, a.path);
    rmSync(dir, { recursive: true, force: true });
    execFileSync(a.build[0], a.build[1], { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"], env });
    if (!existsSync(dir)) throw new Error(`${a.name}: ${a.path} was not produced`);
    const list = files(dir)
      .filter((f) => !(a.ignore ?? []).includes(relative(dir, f)))
      .map((f) => ({ path: relative(ROOT, f).split(sep).join("/"), bytes: readFileSync(f) }))
      .sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0))
      .map((f) => ({ path: f.path, size: f.bytes.length, sha256: sha256(f.bytes) }));
    artifacts.push({ name: a.name, files: list });
  }
  const version = JSON.parse(readFileSync(join(ROOT, "tools/humanity-cli/package.json"), "utf8")).version;
  return { format: FORMAT, version, commit, dirty, toolchain: toolchain(), artifacts };
}

const encode = (manifest) => JSON.stringify(manifest, null, 2) + "\n";

function writeManifest(out, manifest) {
  mkdirSync(out, { recursive: true });
  const file = join(out, "humanity-release.json");
  writeFileSync(file, encode(manifest));
  return file;
}

/** Compares two manifests file by file; returns the differences in plain words. */
function compare(a, b) {
  const diffs = [];
  if (a.commit !== b.commit) diffs.push(`commit ${a.commit} != ${b.commit}`);
  const index = (m) => new Map(m.artifacts.flatMap((x) => x.files.map((f) => [f.path, f.sha256])));
  const x = index(a);
  const y = index(b);
  for (const [path, hash] of x) if (y.get(path) !== hash) diffs.push(y.has(path) ? `${path} differs` : `${path} missing in the rebuild`);
  for (const path of y.keys()) if (!x.has(path)) diffs.push(`${path} only in the rebuild`);
  return diffs;
}

function sign(out, key) {
  if (!key) throw new Error("--key FILE is required (an OpenSSH Ed25519 private key; see docs/operations/RELEASES.md)");
  const file = join(out, "humanity-release.json");
  rmSync(`${file}.sig`, { force: true });
  execFileSync("ssh-keygen", ["-Y", "sign", "-n", NAMESPACE, "-f", key, file], { stdio: ["ignore", "ignore", "inherit"] });
  return `${file}.sig`;
}

function verifySignature(file) {
  const signers = join(ROOT, "RELEASE_SIGNERS");
  try {
    execFileSync("ssh-keygen", ["-Y", "verify", "-f", signers, "-I", SIGNER, "-n", NAMESPACE, "-s", `${file}.sig`], {
    input: readFileSync(file),
      stdio: ["pipe", "inherit", "inherit"],
    });
  } catch {
    console.error("The signature does not match RELEASE_SIGNERS: this is not a release signed by the operator, or it was changed.");
    process.exit(1);
  }
}

/** Compares the website files a live deployment serves with the manifest (the Worker bundle cannot be fetched). */
async function verifyLive(manifest, base) {
  const web = manifest.artifacts.find((a) => a.name === "web");
  const diffs = [];
  for (const f of web.files) {
    const path = f.path.slice("apps/web/dist/".length);
    if (path.startsWith(".vite/")) continue; // build metadata, not served
    const url = new URL(path === "index.html" ? "/" : `/${path}`, base);
    const res = await fetch(url, { headers: { "accept-encoding": "identity" } });
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!res.ok) diffs.push(`${url} answered ${res.status}`);
    else if (sha256(bytes) !== f.sha256) diffs.push(`${url} differs from the release`);
  }
  return diffs;
}

const opts = args();
if (opts.command === "build") {
  const manifest = build();
  const file = writeManifest(opts.out, manifest);
  const count = manifest.artifacts.reduce((n, a) => n + a.files.length, 0);
  console.log(`Wrote ${relative(process.cwd(), file)}: ${count} files at ${manifest.commit}${manifest.dirty ? " (uncommitted changes: not a release)" : ""}`);
} else if (opts.command === "sign") {
  const manifest = JSON.parse(readFileSync(join(opts.out, "humanity-release.json"), "utf8"));
  if (manifest.dirty) throw new Error("refusing to sign a build with uncommitted changes");
  if (readFileSync(join(ROOT, "apps/api/wrangler.toml"), "utf8").includes("00000000-0000-0000-0000-000000000000")) {
    throw new Error("refusing to sign: apps/api/wrangler.toml still has the placeholder D1 database id (docs/operations/DEPLOYMENT.md step 1)");
  }
  console.log(`Signed: ${relative(process.cwd(), sign(opts.out, opts.key))}`);
} else if (opts.command === "verify") {
  const file = opts.manifest ?? join(opts.out, "humanity-release.json");
  verifySignature(file);
  if (opts.live) {
    const diffs = await verifyLive(JSON.parse(readFileSync(file, "utf8")), opts.live);
    if (diffs.length) {
      console.error(`The live website does not match the release:\n  ${diffs.join("\n  ")}`);
      process.exit(1);
    }
    console.log(`${opts.live} serves exactly the website files of this release.`);
  }
  if (opts.rebuild) {
    const claimed = JSON.parse(readFileSync(file, "utf8"));
    const rebuilt = build();
    const diffs = compare(claimed, rebuilt);
    if (claimed.toolchain.node !== rebuilt.toolchain.node || claimed.toolchain.pnpm !== rebuilt.toolchain.pnpm) {
      console.log(`Note: release built with Node ${claimed.toolchain.node} / pnpm ${claimed.toolchain.pnpm}, this rebuild with ${rebuilt.toolchain.node} / ${rebuilt.toolchain.pnpm}.`);
    }
    if (diffs.length) {
      console.error(`The rebuild does not match the release:\n  ${diffs.join("\n  ")}`);
      process.exit(1);
    }
    console.log("The rebuild matches the signed release byte for byte.");
  }
} else {
  console.error("usage: release.mjs build|sign|verify [--out DIR] [--key FILE] [--manifest FILE] [--rebuild] [--live URL]");
  process.exit(2);
}
