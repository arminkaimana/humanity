/**
 * Release signatures (docs/operations/RELEASES.md, HIP-0004 Section 4.5): a release is valid only with both an
 * Ed25519 signature and an ssh-mldsa44-ed25519 signature by the keys in RELEASE_SIGNERS. Runs the real release.mjs in
 * a temporary copy of the repository layout, with throwaway keys. Needs OpenSSH 10.5 or later for ML-DSA keys; on an
 * older OpenSSH the test is skipped and says so.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(__dirname, "../release.mjs");
const keyTypes = spawnSync("ssh", ["-Q", "key"], { encoding: "utf8" }).stdout ?? "";
const hasMldsa = keyTypes.split("\n").some((t) => t.trim() === "ssh-mldsa44-ed25519@openssh.com" || t.trim() === "ssh-mldsa44-ed25519");
if (!hasMldsa && process.env.HUMANITY_REQUIRE_RELEASE_SIGNATURES === "1") throw new Error("CI requires OpenSSH 10.5 or later for the release signature test");
if (!hasMldsa) console.warn("Release signature tests skipped: this OpenSSH has no ssh-mldsa44-ed25519 keys (needs 10.5 or later)");

function repo() {
  const root = mkdtempSync(join(tmpdir(), "humanity-release-"));
  mkdirSync(join(root, "tools/release"), { recursive: true });
  mkdirSync(join(root, "apps/api"), { recursive: true });
  copyFileSync(SCRIPT, join(root, "tools/release/release.mjs"));
  writeFileSync(join(root, "apps/api/wrangler.toml"), 'database_id = "11111111-2222-3333-4444-555555555555"\n');
  mkdirSync(join(root, "release"));
  writeFileSync(join(root, "release/humanity-release.json"), JSON.stringify({ format: "humanity-release-1", dirty: false, artifacts: [] }));
  const key = (name: string, type: string) => {
    execFileSync("ssh-keygen", ["-q", "-t", type, "-N", "", "-C", name, "-f", join(root, name)]);
    return { file: join(root, name), pub: readFileSync(join(root, `${name}.pub`), "utf8").trim().split(" ").slice(0, 2).join(" ") };
  };
  const ed = key("ed", "ed25519");
  const pq = key("pq", "mldsa44-ed25519");
  const otherPq = key("pq2", "mldsa44-ed25519");
  const signers = (lines: string[]) => {
    writeFileSync(join(root, "RELEASE_SIGNERS"), lines.join("\n") + "\n");
  };
  const allowed = (identity: string, pub: string) => `${identity} namespaces="humanity-release" ${pub}`;
  signers([allowed("release@humanmemoryprotocol.org", ed.pub), allowed("release-pq@humanmemoryprotocol.org", pq.pub)]);
  const run = (...args: string[]) => spawnSync("node", [join(root, "tools/release/release.mjs"), ...args], { cwd: root, encoding: "utf8" });
  return { root, ed, pq, otherPq, signers, allowed, run };
}

describe.skipIf(!hasMldsa)("release signatures", () => {
  it("signs with both keys and verifies only when both signatures match RELEASE_SIGNERS", () => {
    const r = repo();
    const signed = r.run("sign", "--key", r.ed.file, "--pq-key", r.pq.file);
    expect(signed.status, signed.stderr).toBe(0);
    expect(r.run("verify").status).toBe(0);

    // Signing needs both keys, each of the right type.
    expect(r.run("sign", "--key", r.ed.file).status).not.toBe(0);
    expect(r.run("sign", "--key", r.pq.file, "--pq-key", r.ed.file).stderr).toContain("must be an Ed25519 key");

    // A changed manifest fails.
    const manifest = join(r.root, "release/humanity-release.json");
    const original = readFileSync(manifest, "utf8");
    writeFileSync(manifest, original.replace("artifacts", "Artifacts"));
    expect(r.run("verify").status).not.toBe(0);
    writeFileSync(manifest, original);
    expect(r.run("verify").status).toBe(0);

    // A post-quantum signature by a key not in RELEASE_SIGNERS fails.
    expect(r.run("sign", "--key", r.ed.file, "--pq-key", r.otherPq.file).status).toBe(0);
    expect(r.run("verify").stderr).toContain("post-quantum signature does not match");

    // RELEASE_SIGNERS must hold an ML-DSA key for the post-quantum identity, and a key for both identities.
    r.signers([r.allowed("release@humanmemoryprotocol.org", r.ed.pub), r.allowed("release-pq@humanmemoryprotocol.org", r.ed.pub)]);
    expect(r.run("verify").stderr).toContain("must use ssh-mldsa44-ed25519");
    r.signers([r.allowed("release@humanmemoryprotocol.org", r.ed.pub)]);
    expect(r.run("verify").stderr).toContain("no key for release-pq@humanmemoryprotocol.org");
  });
});
