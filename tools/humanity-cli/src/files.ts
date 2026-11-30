/** Key files, node configuration files and small filesystem helpers for the CLI. */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { computeGenesisHash, generateKeyPair, keyPairFromSecret, parseStrictJson, type GenesisManifest, type KeyPair } from "@humanity/protocol";

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 2,
  ) {
    super(message);
  }
}

export interface KeyFile {
  type: "hmp-ed25519-secret-key";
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
    type: "hmp-ed25519-secret-key",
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
  if (f.type !== "hmp-ed25519-secret-key") throw new CliError(`Not a Humanity key file: ${path}`);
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

/** Loads a genesis manifest and checks it against an independently pinned hash. */
export function loadPinnedGenesis(path: string, pinnedHash: string): GenesisManifest {
  const g = readJsonFile<GenesisManifest>(path);
  const h = computeGenesisHash(g);
  if (h !== pinnedHash) throw new CliError(`Genesis manifest ${path} has hash ${h}, which does not match the pinned hash ${pinnedHash}`, 1);
  return g;
}

export interface PublisherNodeConfig {
  role: "publisher";
  environment: "development" | "test" | "staging" | "production";
  data_dir: string;
  genesis_file: string;
  pinned_genesis_hash: string;
  listen: { host: string; port: number };
  publisher_key_file: string | null;
  moderator_key_file: string | null;
  witnesses: { name: string; url: string }[];
  /** Use the candidacy endpoints of authorized Witnesses (Section 49.3). Default true. */
  witness_discovery?: boolean;
  allowed_origins: string[];
  web_root: string | null;
  /** Environment variable names; secrets never live in config files. */
  abuse_secret_env: string;
  turnstile_secret_env: string | null;
  classifier: { provider: "anthropic" | "workers-ai"; model?: string } | null;
  anchoring: { enabled: boolean; calendars: string[]; esplora_url: string | null; min_confirmations: number };
  tick_seconds: number;
  settings?: Record<string, unknown>;
}

export interface WitnessNodeConfig {
  role: "witness";
  data_dir: string;
  genesis_file: string;
  pinned_genesis_hash: string;
  listen: { host: string; port: number };
  witness_key_file: string;
}

export interface GuardianNodeConfig {
  role: "guardian";
  data_dir: string;
  pinned_genesis_hash: string;
  peers: string[];
  /** Exported peer manifests (discovery hints only, never trust authorities; Section 12.5). */
  peer_manifest_files?: string[];
  /** Local archive copies to import from (offline packages, mounted disks). */
  local_sources?: string[];
  listen: { host: string; port: number } | null;
  guardian_key_file: string | null;
  sync_minutes: number;
  /** Networks to send signed availability receipts to after each verified sync (Section 49.4). Needs guardian_key_file. */
  report_to?: string[];
}
