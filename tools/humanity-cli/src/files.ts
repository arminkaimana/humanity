/** Key files, node configuration files and small filesystem helpers for the CLI. */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { generateKeyPair, keyPairFromSecret, parseStrictJson, type KeyPair } from "@humanity/protocol";

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 2,
  ) {
    super(message);
  }
}

export interface KeyFile {
  type: "hmp-composite-secret-key";
  label: string;
  secret_key: string;
  public_key: string;
  key_id: string;
  created_at: string;
  warning: string;
}

export function writeKeyFile(path: string, label: string, pair: KeyPair = generateKeyPair()): KeyPair {
  if (existsSync(path)) throw new CliError(`Refusing to overwrite existing key file: ${path}`);
  mkdirSync(dirname(path), { recursive: true });
  const file: KeyFile = {
    type: "hmp-composite-secret-key",
    label,
    secret_key: pair.secretKey,
    public_key: pair.publicKey,
    key_id: pair.keyId,
    created_at: new Date().toISOString(),
    warning: "SECRET. Anyone holding this file can sign with this key. Never commit, upload or archive it.",
  };
  writeFileSync(path, JSON.stringify(file, null, 2) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
  return pair;
}

export function readKeyFile(path: string): KeyPair {
  const f = readJsonFile<KeyFile>(path);
  if (f.type !== "hmp-composite-secret-key") throw new CliError(`Not a Humanity key file: ${path}`);
  const pair = keyPairFromSecret(f.secret_key);
  if (pair.publicKey !== f.public_key) throw new CliError(`Key file is inconsistent: ${path}`);
  return pair;
}

export function readJsonFile<T>(path: string): T {
  if (!existsSync(path)) throw new CliError(`File not found: ${path}`);
  try {
    return parseStrictJson(readFileSync(path, "utf8")) as T;
  } catch (error) {
    throw new CliError(`Invalid JSON in ${path}: ${(error as Error).message}`);
  }
}

export function writeJsonFile(path: string, value: unknown, overwrite = false): void {
  if (!overwrite && existsSync(path)) throw new CliError(`Refusing to overwrite ${path}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
}

export function resolveFrom(base: string, p: string): string {
  return isAbsolute(p) ? p : resolve(dirname(base), p);
}
