import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { testing } from "@humanity/protocol";
import { addSignature, buildCollection, buildContextRelease, verifyDepositCopy, verifyRecordFile } from "../src/records.js";

const repo = join(__dirname, "../../..");

describe("signed companion records", () => {
  it("context releases detect changed files and require authorized editors", () => {
    const dir = mkdtempSync(join(tmpdir(), "humanity-ctx-"));
    cpSync(join(repo, "context"), join(dir, "context"), { recursive: true });
    const editor = testing.testKey("editor");
    const file = join(dir, "release.json");
    writeFileSync(file, JSON.stringify({ record: buildContextRelease(join(dir, "context"), "humanity-test", "2026.1", "Drafted with AI assistance."), signatures: [] }));
    addSignature(file, editor);
    expect(verifyRecordFile(file, [editor.publicKey], join(dir, "context")).ok).toBe(true);
    expect(verifyRecordFile(file, [testing.testKey("someone-else").publicKey], null).ok).toBe(false);
    writeFileSync(join(dir, "context", "README.md"), readFileSync(join(dir, "context", "README.md"), "utf8") + "\nedited");
    const r = verifyRecordFile(file, [editor.publicKey], join(dir, "context"));
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(["changed: README.md"]);
  });

  it("collections are signed by their curator", () => {
    const dir = mkdtempSync(join(tmpdir(), "humanity-col-"));
    const curator = testing.testKey("curator");
    const file = join(dir, "c.json");
    writeFileSync(file, JSON.stringify({ record: buildCollection("humanity-test", "founding", "Founding Collection", "Test", ["a".repeat(64)], curator), signatures: [] }));
    addSignature(file, curator);
    expect(verifyRecordFile(file, [curator.publicKey], null).ok).toBe(true);
  });

  it("deposit verification rejects a missing snapshot manifest", () => {
    expect(verifyDepositCopy(mkdtempSync(join(tmpdir(), "humanity-dep-")), "0".repeat(64)).ok).toBe(false);
  });
});
