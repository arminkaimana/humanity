/** Local filesystem object store for Guardians and the reference deployment. */

import { lstat, mkdir, open, readFile, readdir, rename } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { ImmutableConflictError, assertSafeKey, digestHex, type HealthResult, type ObjectStore, type PutResult } from "./index.js";

export class FilesystemStore implements ObjectStore {
  readonly root: string;
  constructor(
    root: string,
    readonly name = "filesystem",
  ) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    assertSafeKey(key);
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw new Error(`Object key escapes the store root: ${key}`);
    return p;
  }

  async putImmutable(key: string, bytes: Uint8Array): Promise<PutResult> {
    const p = this.path(key);
    const existing = await this.get(key);
    if (existing) {
      if (digestHex(existing) !== digestHex(bytes)) throw new ImmutableConflictError(key);
      return { created: false, location: p };
    }
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
    const handle = await open(tmp, "wx");
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, p);
    return { created: true, location: p };
  }

  async get(key: string): Promise<Uint8Array | null> {
    const p = this.path(key);
    try {
      const s = await lstat(p); // lstat: never follow symbolic links
      if (!s.isFile()) return null;
      return new Uint8Array(await readFile(p));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      return (await lstat(this.path(key))).isFile();
    } catch {
      return false;
    }
  }

  async verify(key: string, sha256Hex: string): Promise<boolean> {
    const b = await this.get(key);
    return b !== null && digestHex(b) === sha256Hex;
  }

  async *list(prefix: string): AsyncIterable<string> {
    const walk = async function* (this: FilesystemStore, dir: string): AsyncIterable<string> {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (e.isSymbolicLink()) continue;
        const full = join(dir, e.name);
        if (e.isDirectory()) yield* walk.call(this, full);
        else if (e.isFile() && !e.name.includes(".tmp-")) {
          const key = relative(this.root, full).split(sep).join("/");
          if (key.startsWith(prefix)) yield key;
        }
      }
    };
    yield* walk.call(this, this.root);
  }

  async healthCheck(): Promise<HealthResult> {
    try {
      await mkdir(this.root, { recursive: true });
      return { ok: true, detail: `Filesystem store at ${this.root}` };
    } catch (error) {
      return { ok: false, detail: (error as Error).message };
    }
  }
}
