/** Genesis creation from public keys, and local development networks. */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  PROTOCOL,
  PROTOCOL_VERSION,
  computeGenesisHash,
  sha256,
  toHex,
  utf8,
  validateGenesisManifest,
  type EpochConfig,
  type GenesisManifest,
} from "@humanity/protocol";
import { CliError, writeJsonFile, writeKeyFile, type GuardianNodeConfig, type PublisherNodeConfig, type WitnessNodeConfig } from "./files.js";

export const MISSION =
  "Preserve the voice of humanity for future generations, regardless of time, geographical boundaries, political systems, technological transformations, or the fate of the project's original creators. " +
  "No individual, including the founder, should possess the unilateral ability to erase the collective memory of humanity. Built by us. Belonging to humanity. Designed to outlive us.";

export const ENCODING_RULES =
  "HMP v1: UTF-8 Unicode scalar values, NFC text; RFC 8785 JCS restricted to safe integers; SHA-256; Ed25519 (RFC 8032) over domain-separated inputs UTF8(separator)||0x00||data; RFC 9162 Merkle trees; base64url without padding; lowercase hex; RFC 3339 UTC timestamps. See PROTOCOL.md.";

export const GOVERNANCE_RULES =
  "A governance transition from epoch e to e+1 is valid when signed by at least the witness quorum of epoch e and accepted by every newly authorized witness key and any new publisher key. Witnesses seal epoch e before signing. No founder override exists.";

export function fileDigest(path: string | null, fallbackLabel: string): string {
  if (path && existsSync(path)) return toHex(sha256(new Uint8Array(readFileSync(path))));
  return toHex(sha256(utf8(fallbackLabel)));
}

export interface GenesisInput {
  network_id: string;
  created_at: string;
  protocol_specification_file: string | null;
  source_release_digest: string;
  limits?: { max_messages_per_block: number; max_block_message_bytes: number };
  initial_epoch: Omit<EpochConfig, "epoch">;
}

export function createGenesis(input: GenesisInput): GenesisManifest {
  const g: GenesisManifest = {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type: "genesis_manifest",
    network_id: input.network_id,
    mission: MISSION,
    encoding_rules: ENCODING_RULES,
    created_at: input.created_at,
    protocol_specification_digest: fileDigest(input.protocol_specification_file, "PROTOCOL.md unavailable"),
    source_release_digest: input.source_release_digest,
    limits: input.limits ?? { max_messages_per_block: 1000, max_block_message_bytes: 8 * 1024 * 1024 },
    initial_epoch: { epoch: 1, ...input.initial_epoch },
    governance_rules: GOVERNANCE_RULES,
  };
  const errors = validateGenesisManifest(g);
  if (errors.length) throw new CliError(`Invalid genesis: ${errors.join("; ")}`);
  return g;
}

export interface DevnetOptions {
  dir: string;
  networkId: string;
  witnesses: number;
  quorum: number;
  basePort: number;
  repoRoot: string | null;
  withdrawalWindowHours: number;
  blockIntervalMinutes: number;
  /** Generate configuration for docker-compose service names instead of localhost. */
  docker?: boolean;
  /** Moderation policy adopted in genesis: reads docs/moderation/POLICY-<version>.md. Defaults to 1.0. */
  policyVersion?: string;
}

export interface Devnet {
  dir: string;
  genesis: GenesisManifest;
  genesisHash: string;
  publisherConfig: string;
  witnessConfigs: string[];
  guardianConfig: string;
  adminKeyFile: string;
}

/** Creates a complete local development network: keys, genesis and node configuration files. */
export function createDevnet(o: DevnetOptions): Devnet {
  if (existsSync(join(o.dir, "genesis.json"))) throw new CliError(`A network already exists in ${o.dir}`);
  mkdirSync(o.dir, { recursive: true });
  const k = (name: string) => writeKeyFile(join(o.dir, "keys", `${name}.key.json`), name);
  const publisher = k("publisher");
  const moderator = k("moderator");
  const suppressor = k("suppression-signer");
  const curator = k("curator");
  const editor = k("context-editor");
  const partnerApprover = k("partner-approver");
  const admin = k("operator-admin");
  const witnesses = Array.from({ length: o.witnesses }, (_, i) => k(`witness-${i + 1}`));

  const policyVersion = o.policyVersion ?? "1.0";
  const policyPath = o.repoRoot ? join(o.repoRoot, `docs/moderation/POLICY-${policyVersion}.md`) : null;
  const policyBytes = policyPath && existsSync(policyPath) ? new Uint8Array(readFileSync(policyPath)) : utf8(`Humanity moderation policy ${policyVersion} (development placeholder)`);
  mkdirSync(join(o.dir, "policies"), { recursive: true });
  writeFileSync(join(o.dir, "policies", `${policyVersion}.txt`), policyBytes);
  const genesis = createGenesis({
    network_id: o.networkId,
    created_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    protocol_specification_file: o.repoRoot ? join(o.repoRoot, "PROTOCOL.md") : null,
    source_release_digest: toHex(sha256(utf8(`development source ${o.networkId}`))),
    initial_epoch: {
      publisher_key: publisher.publicKey,
      witness_keys: witnesses.map((w) => w.publicKey),
      witness_quorum: o.quorum,
      moderation_operator_keys: [moderator.publicKey],
      moderation_policies: [{ version: policyVersion, digest: toHex(sha256(policyBytes)) }],
      suppression_signer_keys: [suppressor.publicKey],
      suppression_threshold: 1,
      curator_keys: [curator.publicKey],
      context_editor_keys: [editor.publicKey],
      partner_approver_keys: [partnerApprover.publicKey],
    },
  });
  const genesisHash = computeGenesisHash(genesis);
  writeJsonFile(join(o.dir, "genesis.json"), genesis);
  writeFileSync(join(o.dir, "genesis-hash.txt"), genesisHash + "\n");

  const witnessConfigs = witnesses.map((_, i) => {
    const path = join(o.dir, `witness-${i + 1}.json`);
    const cfg: WitnessNodeConfig = {
      role: "witness",
      data_dir: `data/witness-${i + 1}`,
      genesis_file: "genesis.json",
      pinned_genesis_hash: genesisHash,
      listen: { host: o.docker ? "0.0.0.0" : "127.0.0.1", port: o.basePort + 1 + i },
      witness_key_file: `keys/witness-${i + 1}.key.json`,
    };
    writeJsonFile(path, cfg);
    return path;
  });
  const publisherConfig = join(o.dir, "publisher.json");
  const pub: PublisherNodeConfig = {
    role: "publisher",
    environment: "development",
    data_dir: "data/publisher",
    genesis_file: "genesis.json",
    pinned_genesis_hash: genesisHash,
    listen: { host: o.docker ? "0.0.0.0" : "127.0.0.1", port: o.basePort },
    publisher_key_file: "keys/publisher.key.json",
    moderator_key_file: "keys/moderator.key.json",
    witnesses: witnessConfigs.map((_, i) => ({ name: `witness-${i + 1}`, url: o.docker ? `http://witness-${i + 1}:${o.basePort + 1 + i}` : `http://127.0.0.1:${o.basePort + 1 + i}` })),
    allowed_origins: ["http://localhost:5173", "http://127.0.0.1:5173"],
    web_root: o.docker ? "/app/web" : o.repoRoot ? join(o.repoRoot, "apps/web/dist") : null,
    abuse_secret_env: "HUMANITY_ABUSE_SECRET",
    turnstile_secret_env: null,
    classifier: null,
    anchoring: { enabled: false, calendars: [], esplora_url: null, min_confirmations: 6 },
    tick_seconds: 10,
    settings: {
      publication: { withdrawalWindowHours: o.withdrawalWindowHours, maxBlockIntervalMinutes: o.blockIntervalMinutes, minIndependentArchiveCopies: Math.min(3, o.quorum + 1) },
      moderation: { allowAutoApprove: true, requireClassifierForAutoApprove: false },
      abuse: { perClientDailySubmissions: 1000 },
    },
  };
  writeJsonFile(publisherConfig, pub);
  const guardianConfig = join(o.dir, "guardian.json");
  const g: GuardianNodeConfig = {
    role: "guardian",
    data_dir: "data/guardian-1",
    pinned_genesis_hash: genesisHash,
    peers: [o.docker ? `http://publisher:${o.basePort}` : `http://127.0.0.1:${o.basePort}`],
    listen: { host: o.docker ? "0.0.0.0" : "127.0.0.1", port: o.basePort + 50 },
    guardian_key_file: null,
    sync_minutes: 10,
  };
  writeJsonFile(guardianConfig, g);
  writeFileSync(join(o.dir, ".env.example"), "# Development only. Generate a long random value for real deployments.\nHUMANITY_ABUSE_SECRET=development-abuse-secret-change-me-0123456789\n");
  writeFileSync(
    join(o.dir, "README.txt"),
    `Local development network "${o.networkId}" (NOT a real network; never publish real messages here).\n\nGenesis hash: ${genesisHash}\n\nStart, each in its own terminal:\n${witnessConfigs.map((_, i) => `  humanity witness start --config witness-${i + 1}.json`).join("\n")}\n  HUMANITY_ABUSE_SECRET=... humanity serve --config publisher.json\n  humanity guardian start --config guardian.json\n\nAdmin key for the review queue: keys/operator-admin.key.json (register with: humanity admin add-user --config publisher.json --key keys/operator-admin.key.json --role operator_admin)\n`,
  );
  void admin;
  return { dir: o.dir, genesis, genesisHash, publisherConfig, witnessConfigs, guardianConfig, adminKeyFile: join(o.dir, "keys", "operator-admin.key.json") };
}
