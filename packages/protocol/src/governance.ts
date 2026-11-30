/**
 * Genesis manifest, governance epochs and transitions (Specification Sections 8.9, 13, 37.2).
 */

import { PROTOCOL, PROTOCOL_VERSION, SEP, type DomainSeparator } from "./constants.js";
import { fromHex, isSha256Hex } from "./encoding.js";
import { objectHash } from "./hash.js";
import { isPublicKey, keyIdOf, signDomain, verifyDomain } from "./keys.js";
import { NETWORK_ID_PATTERN, isRfc3339Utc } from "./payload.js";

export interface PolicyReference {
  version: string;
  digest: string;
}

/** Authority configuration of one governance epoch. Keys are base64url Ed25519 public keys. */
export interface EpochConfig {
  epoch: number;
  publisher_key: string;
  witness_keys: string[];
  witness_quorum: number;
  moderation_operator_keys: string[];
  moderation_policies: PolicyReference[];
  suppression_signer_keys: string[];
  suppression_threshold: number;
  curator_keys: string[];
  context_editor_keys: string[];
  partner_approver_keys: string[];
}

export interface NetworkLimits {
  max_messages_per_block: number;
  max_block_message_bytes: number;
}

export interface GenesisManifest {
  protocol: "HMP";
  version: 1;
  type: "genesis_manifest";
  network_id: string;
  mission: string;
  encoding_rules: string;
  created_at: string;
  protocol_specification_digest: string;
  source_release_digest: string;
  limits: NetworkLimits;
  initial_epoch: EpochConfig;
  governance_rules: string;
}

/** genesis_hash = HEX(SHA256("HMP:GENESIS:1" || 0x00 || JCS(manifest))). */
export function computeGenesisHash(manifest: GenesisManifest): string {
  return objectHash(SEP.GENESIS, manifest);
}

export function validateEpochConfig(c: EpochConfig): string[] {
  const errors: string[] = [];
  const keyList = (name: keyof EpochConfig, list: unknown, min: number): void => {
    if (!Array.isArray(list) || list.length < min || !list.every(isPublicKey)) errors.push(`${String(name)}: invalid key list`);
    else if (new Set(list).size !== list.length) errors.push(`${String(name)}: duplicate keys`);
  };
  if (!Number.isSafeInteger(c.epoch) || c.epoch < 1) errors.push("epoch: must be a positive integer");
  if (!isPublicKey(c.publisher_key)) errors.push("publisher_key: invalid");
  keyList("witness_keys", c.witness_keys, 1);
  if (!Number.isSafeInteger(c.witness_quorum) || c.witness_quorum < 1 || c.witness_quorum > (c.witness_keys?.length ?? 0)) {
    errors.push("witness_quorum: out of range");
  } else if (c.witness_keys.length > 1 && c.witness_quorum * 2 <= c.witness_keys.length) {
    errors.push("witness_quorum: must be a strict majority of witnesses");
  }
  if (Array.isArray(c.witness_keys) && c.witness_keys.includes(c.publisher_key)) errors.push("publisher_key: must not be a witness key");
  keyList("moderation_operator_keys", c.moderation_operator_keys, 1);
  if (!Array.isArray(c.moderation_policies) || c.moderation_policies.length < 1 || !c.moderation_policies.every((p) => typeof p.version === "string" && isSha256Hex(p.digest))) {
    errors.push("moderation_policies: invalid");
  }
  keyList("suppression_signer_keys", c.suppression_signer_keys, 1);
  if (!Number.isSafeInteger(c.suppression_threshold) || c.suppression_threshold < 1 || c.suppression_threshold > (c.suppression_signer_keys?.length ?? 0)) {
    errors.push("suppression_threshold: out of range");
  }
  keyList("curator_keys", c.curator_keys, 0);
  keyList("context_editor_keys", c.context_editor_keys, 0);
  keyList("partner_approver_keys", c.partner_approver_keys, 0);
  return errors;
}

export function validateGenesisManifest(m: GenesisManifest): string[] {
  const errors: string[] = [];
  if (m.protocol !== PROTOCOL || m.version !== PROTOCOL_VERSION || m.type !== "genesis_manifest") errors.push("header: invalid");
  if (typeof m.network_id !== "string" || !NETWORK_ID_PATTERN.test(m.network_id)) errors.push("network_id: invalid");
  if (!isRfc3339Utc(m.created_at)) errors.push("created_at: invalid");
  if (!isSha256Hex(m.protocol_specification_digest)) errors.push("protocol_specification_digest: invalid");
  if (!isSha256Hex(m.source_release_digest)) errors.push("source_release_digest: invalid");
  if (typeof m.mission !== "string" || m.mission.length === 0) errors.push("mission: missing");
  if (!m.limits || !Number.isSafeInteger(m.limits.max_messages_per_block) || !Number.isSafeInteger(m.limits.max_block_message_bytes)) {
    errors.push("limits: invalid");
  }
  if (!m.initial_epoch || m.initial_epoch.epoch !== 1) errors.push("initial_epoch: must be epoch 1");
  else errors.push(...validateEpochConfig(m.initial_epoch).map((e) => `initial_epoch.${e}`));
  return errors;
}

export interface GovernanceTransition {
  protocol: "HMP";
  version: 1;
  type: "governance_transition";
  network_id: string;
  from_epoch: number;
  to_epoch: number;
  /** Genesis hash for the first transition, otherwise the previous transition hash. */
  previous_transition_hash: string;
  /** Last finalized block of the sealed epoch, or the genesis hash if no block exists. */
  last_finalized_block_hash: string;
  last_finalized_height: number;
  new_config: EpochConfig;
  reason: string;
  created_at: string;
}

export interface KeySignature {
  key_id: string;
  signature: string;
}

export interface GovernanceTransitionCertificate {
  transition: GovernanceTransition;
  /** Signatures of the previous epoch's witnesses, at least the previous quorum. */
  witness_signatures: KeySignature[];
  /** Acceptance signatures of every newly added witness and of a new publisher. */
  acceptance_signatures: KeySignature[];
}

export function computeTransitionHash(t: GovernanceTransition): string {
  return objectHash(SEP.GOVERNANCE, t);
}

export function signTransition(secretKey: string, publicKey: string, t: GovernanceTransition): KeySignature {
  return { key_id: keyIdOf(publicKey), signature: signDomain(secretKey, SEP.GOVERNANCE_SIG, fromHex(computeTransitionHash(t), 32)) };
}

export function acceptTransition(secretKey: string, publicKey: string, t: GovernanceTransition): KeySignature {
  return { key_id: keyIdOf(publicKey), signature: signDomain(secretKey, SEP.ACCEPTANCE, fromHex(computeTransitionHash(t), 32)) };
}

/** Counts valid signatures from distinct authorized keys. */
export function countValidSignatures(
  signatures: readonly KeySignature[],
  authorizedKeys: readonly string[],
  separator: DomainSeparator,
  data: Uint8Array,
): number {
  const byId = new Map(authorizedKeys.map((k) => [keyIdOf(k), k]));
  const counted = new Set<string>();
  for (const s of signatures ?? []) {
    const key = byId.get(s?.key_id);
    if (!key || counted.has(s.key_id)) continue;
    if (verifyDomain(key, s.signature, separator, data)) counted.add(s.key_id);
  }
  return counted.size;
}

export interface EpochRecord {
  config: EpochConfig;
  /** Height of the first block allowed in this epoch. */
  start_height: number;
  /** Hash the first block of this epoch must reference as previous_block_hash. */
  start_previous_hash: string;
  /** Last height of the epoch once sealed; null for the active epoch. */
  end_height: number | null;
  transition_hash: string | null;
}

export interface GovernanceState {
  genesis_hash: string;
  network_id: string;
  epochs: EpochRecord[];
}

export class GovernanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GovernanceError";
  }
}

/** Replays the governance chain from genesis and returns the epoch history. Throws on any invalid transition. */
export function replayGovernance(genesis: GenesisManifest, certificates: readonly GovernanceTransitionCertificate[]): GovernanceState {
  const genesisErrors = validateGenesisManifest(genesis);
  if (genesisErrors.length > 0) throw new GovernanceError(`Invalid genesis manifest: ${genesisErrors.join("; ")}`);
  const genesisHash = computeGenesisHash(genesis);
  const epochs: EpochRecord[] = [
    { config: genesis.initial_epoch, start_height: 1, start_previous_hash: genesisHash, end_height: null, transition_hash: null },
  ];
  let previousTransitionHash = genesisHash;
  for (const cert of certificates) {
    const t = cert.transition;
    const current = epochs[epochs.length - 1]!;
    const prev = current.config;
    if (t.protocol !== PROTOCOL || t.version !== PROTOCOL_VERSION || t.type !== "governance_transition") throw new GovernanceError("Invalid transition header");
    if (t.network_id !== genesis.network_id) throw new GovernanceError("Transition for another network");
    if (t.from_epoch !== prev.epoch || t.to_epoch !== prev.epoch + 1 || t.new_config.epoch !== t.to_epoch) throw new GovernanceError("Transition epochs are not consecutive");
    if (t.previous_transition_hash !== previousTransitionHash) throw new GovernanceError("Transition does not extend the governance chain");
    if (!isSha256Hex(t.last_finalized_block_hash) || !Number.isSafeInteger(t.last_finalized_height) || t.last_finalized_height < current.start_height - 1) {
      throw new GovernanceError("Invalid last finalized block reference");
    }
    if (!isRfc3339Utc(t.created_at) || typeof t.reason !== "string" || t.reason.length === 0) throw new GovernanceError("Invalid transition metadata");
    const configErrors = validateEpochConfig(t.new_config);
    if (configErrors.length > 0) throw new GovernanceError(`Invalid new epoch configuration: ${configErrors.join("; ")}`);
    const hash = computeTransitionHash(t);
    const hashBytes = fromHex(hash, 32);
    const approvals = countValidSignatures(cert.witness_signatures, prev.witness_keys, SEP.GOVERNANCE_SIG, hashBytes);
    if (approvals < prev.witness_quorum) throw new GovernanceError(`Transition has ${approvals} valid witness signatures, needs ${prev.witness_quorum}`);
    const newcomers = t.new_config.witness_keys.filter((k) => !prev.witness_keys.includes(k));
    if (t.new_config.publisher_key !== prev.publisher_key && !newcomers.includes(t.new_config.publisher_key)) newcomers.push(t.new_config.publisher_key);
    for (const key of newcomers) {
      if (countValidSignatures(cert.acceptance_signatures, [key], SEP.ACCEPTANCE, hashBytes) !== 1) {
        throw new GovernanceError(`Missing acceptance signature from new key ${keyIdOf(key)}`);
      }
    }
    current.end_height = t.last_finalized_height;
    epochs.push({
      config: t.new_config,
      start_height: t.last_finalized_height + 1,
      start_previous_hash: t.last_finalized_block_hash,
      end_height: null,
      transition_hash: hash,
    });
    previousTransitionHash = hash;
  }
  return { genesis_hash: genesisHash, network_id: genesis.network_id, epochs };
}

export function epochForHeight(state: GovernanceState, epoch: number): EpochRecord | undefined {
  return state.epochs.find((e) => e.config.epoch === epoch);
}

/** Epoch seal: a witness's durable statement that it will sign nothing further in `epoch` beyond `height`. */
export interface EpochSeal {
  network_id: string;
  epoch: number;
  last_height: number;
  last_block_hash: string;
}

export function signEpochSeal(secretKey: string, publicKey: string, seal: EpochSeal): KeySignature {
  return { key_id: keyIdOf(publicKey), signature: signDomain(secretKey, SEP.EPOCH_SEAL, fromHex(objectHash(SEP.EPOCH_SEAL, seal), 32)) };
}
