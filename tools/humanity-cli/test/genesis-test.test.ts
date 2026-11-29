import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FilesystemStore } from "@humanity/storage/fs";
import { verifyStoredArchive } from "@humanity/core";
import { exportArchive, writeTar } from "../src/export.js";
import { runLocalGenesisTest } from "../src/genesis-test.js";
import { verifyDepositCopy } from "../src/records.js";

describe("Genesis Test (local simulation)", () => {
  it("recovers the archive without the original publisher and continues publishing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "humanity-gt-"));
    const port = 20000 + Math.floor(Math.random() * 20000);
    const report = await runLocalGenesisTest({ dir: join(dir, "run"), repoRoot: join(__dirname, "../../.."), basePort: port, log: () => undefined });
    expect(report.criteria.filter((c) => !c.passed)).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report.recovered.messages).toBe(report.original.messages);
    expect(report.after_succession.head_height).toBe(report.recovered.head_height + 1);

    // The recovered archive exports into a self-describing package that still verifies, and into a TAR.
    const source = new FilesystemStore(join(dir, "run", "recovery", "data", "publisher", "archive"));
    const out = join(dir, "export");
    const { snapshotHash } = await exportArchive({ store: source, outDir: out, repoRoot: join(__dirname, "../../.."), createdAt: new Date() });
    expect(snapshotHash).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(out, "START_HERE.txt"), "utf8")).toContain(report.genesis_hash);
    const exported = await verifyStoredArchive(new FilesystemStore(out), JSON.parse(readFileSync(join(out, "genesis/genesis.json"), "utf8")));
    expect(exported.ok).toBe(true);
    expect(verifyDepositCopy(out, snapshotHash)).toEqual({ ok: true, problems: [] });
    writeTar(out, join(dir, "archive.tar"));
    expect(statSync(join(dir, "archive.tar")).size % 512).toBe(0);
  }, 120_000);
});
