/**
 * Deterministic helpers for tests, fixtures and local development networks.
 * NEVER use these keys or helpers for a production network.
 */

import { signAuthorAttestation, signModerationAttestation } from "./attestations.js";
import {
  buildBlockHeader,
  computeBlockHash,
  signBlockAsPublisher,
  signBlockAsWitness,
  type BlockBody,
  type BlockCertificate,
  type BlockEntry,
} from "./block.js";
import { PROTOCOL, PROTOCOL_VERSION } from "./constants.js";
import { toBase64url, toHex, utf8 } from "./encoding.js";
import { computeGenesisHash, type EpochConfig, type GenesisManifest } from "./governance.js";
import { sha256 } from "./hash.js";
import { keyPairFromSecret, type KeyPair } from "./keys.js";
import { buildMessagePayload, computeMessageId, type MessageDraft } from "./payload.js";
import type { ArchiveBlock } from "./verifier.js";

/** Deterministic key derived from a label: SHA256("HMP-TEST-KEY:" + label). Test use only. */
export function testKey(label: string): KeyPair {
  return keyPairFromSecret(toBase64url(sha256(utf8(`HMP-TEST-KEY:${label}`))));
}

export const TEST_POLICY = { version: "1.0", digest: toHex(sha256(utf8("Humanity moderation policy 1.0 (test)"))) };

export interface TestNetwork {
  networkId: string;
  genesis: GenesisManifest;
  genesisHash: string;
  publisher: KeyPair;
  witnesses: KeyPair[];
  moderator: KeyPair;
  suppressor: KeyPair;
  curator: KeyPair;
  editor: KeyPair;
  partnerApprover: KeyPair;
  epoch1: EpochConfig;
}

export function createTestNetwork(networkId = "humanity-test", witnessCount = 4, quorum = 3, label = "default"): TestNetwork {
  const publisher = testKey(`${label}:publisher`);
  const witnesses = Array.from({ length: witnessCount }, (_, i) => testKey(`${label}:witness-${i + 1}`));
  const moderator = testKey(`${label}:moderator`);
  const suppressor = testKey(`${label}:suppressor`);
  const curator = testKey(`${label}:curator`);
  const editor = testKey(`${label}:editor`);
  const partnerApprover = testKey(`${label}:partner-approver`);
  const epoch1: EpochConfig = {
    epoch: 1,
    publisher_key: publisher.publicKey,
    witness_keys: witnesses.map((w) => w.publicKey),
    witness_quorum: quorum,
    moderation_operator_keys: [moderator.publicKey],
    moderation_policies: [TEST_POLICY],
    suppression_signer_keys: [suppressor.publicKey],
    suppression_threshold: 1,
    curator_keys: [curator.publicKey],
    context_editor_keys: [editor.publicKey],
    partner_approver_keys: [partnerApprover.publicKey],
  };
  const genesis: GenesisManifest = {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type: "genesis_manifest",
    network_id: networkId,
    mission: "Preserve the voice of humanity for future generations. (Test network — not real messages.)",
    encoding_rules: "HMP v1: UTF-8, RFC 8785 JCS integer profile, SHA-256, Ed25519, RFC 9162 Merkle trees, base64url without padding, lowercase hex.",
    created_at: "2026-01-01T00:00:00Z",
    protocol_specification_digest: toHex(sha256(utf8("specification placeholder for tests"))),
    source_release_digest: toHex(sha256(utf8("source placeholder for tests"))),
    limits: { max_messages_per_block: 1000, max_block_message_bytes: 8 * 1024 * 1024 },
    initial_epoch: epoch1,
    governance_rules: "Transitions require the witness quorum of the current epoch and acceptance by every new key.",
  };
  return { networkId, genesis, genesisHash: computeGenesisHash(genesis), publisher, witnesses, moderator, suppressor, curator, editor, partnerApprover, epoch1 };
}

export function testDraft(networkId: string, n: number, overrides: Partial<MessageDraft> = {}): MessageDraft {
  return {
    networkId,
    createdAt: new Date(Date.UTC(2026, 10, 29, 18, 0, n % 60)),
    language: "en",
    identityType: "anonymous",
    authorship: "human",
    recipient: { type: "future_year", year: 3000 },
    category: "hopes_for_the_future",
    content: `Dear people of the future, this is synthetic test message number ${n}.`,
    consentVersion: "1.0",
    moderationPolicyVersion: TEST_POLICY.version,
    nonce: toHex(sha256(utf8(`nonce:${networkId}:${n}`))).slice(0, 32),
    ...overrides,
  };
}

export function makeEntry(net: TestNetwork, draft: MessageDraft, authorSecret?: string): BlockEntry {
  const payload = buildMessagePayload(draft);
  const messageId = computeMessageId(payload);
  const moderation = signModerationAttestation(net.moderator.secretKey, messageId, {
    operator_key_id: net.moderator.keyId,
    policy_version: TEST_POLICY.version,
    policy_digest: TEST_POLICY.digest,
    review_type: "automated",
    decided_on: payload.created_at.slice(0, 10),
  });
  return {
    message_id: messageId,
    payload,
    author_signature: authorSecret ? signAuthorAttestation(authorSecret, messageId) : null,
    moderation,
  };
}

export interface ChainBuilderState {
  height: number;
  previousHash: string;
  sequence: number;
}

export function makeBlock(
  net: TestNetwork,
  entries: BlockEntry[],
  state: ChainBuilderState,
  opts: { epoch?: number; publisher?: KeyPair; witnesses?: KeyPair[]; createdAt?: string } = {},
): ArchiveBlock {
  const publisher = opts.publisher ?? net.publisher;
  const header = buildBlockHeader({
    networkId: net.networkId,
    epoch: opts.epoch ?? 1,
    height: state.height + 1,
    previousBlockHash: state.previousHash,
    createdAt: opts.createdAt ?? "2026-11-29T19:00:00Z",
    firstMessageSequence: state.sequence + 1,
    publisherPublicKey: publisher.publicKey,
    entries,
  });
  const blockHash = computeBlockHash(header);
  const certificate: BlockCertificate = {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type: "block_certificate",
    network_id: net.networkId,
    epoch: header.epoch,
    height: header.height,
    block_hash: blockHash,
    publisher_signature: signBlockAsPublisher(publisher.secretKey, publisher.publicKey, blockHash),
    witness_signatures: (opts.witnesses ?? net.witnesses).map((w) => signBlockAsWitness(w.secretKey, w.publicKey, blockHash)),
  };
  const body: BlockBody = { protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "message_block_body", entries };
  state.height = header.height;
  state.previousHash = blockHash;
  state.sequence = header.last_message_sequence;
  return { header, body, certificate };
}
