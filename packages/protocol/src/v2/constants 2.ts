/**
 * HMP version 2 constants (docs/specification/HMP-2.md). Separators live in ../constants.ts (SEP_V2) so that
 * the repository keeps a single separator registry.
 */

export const V2_VERSION = 2 as const;
export const PUBLIC_NETWORK = "humanity" as const;

export const EVENT_KINDS = ["attestation", "filter_list", "key_package", "key_rotation", "letter", "manifest", "memory", "mls_message", "peer_hint", "retraction"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const V2_LIMITS = {
  maxEventBytes: 24576,
  maxFilterListEventBytes: 262144,
  maxLetterEventBytes: 81920,
  maxKeyPackageEventBytes: 32768,
  maxDifficulty: 64,
  maxSegmentBits: 16,
  maxFilterEntries: 2000,
  maxEndpoints: 5,
  maxEndpointLength: 300,
  maxDisplayNameCodePoints: 64,
  maxRegionCodePoints: 100,
  minContentCodePoints: 20,
  maxContentCodePoints: 2000,
  maxContentBytes: 8192,
  maxContextNoteCodePoints: 500,
  maxRetractionNoteCodePoints: 500,
  maxManifestLabelCodePoints: 100,
  maxFilterLabelCodePoints: 100,
  maxFilterPolicyCodePoints: 2000,
  maxPeerLabelCodePoints: 64,
  maxLineageLabelCodePoints: 64,
  maxRecipientYear: 99999,
  maxProofLength: 64,
} as const;

/** Recommended default difficulty for memories (HMP-2 Section 3.4). Relays choose their own minimum. */
export const RECOMMENDED_MEMORY_DIFFICULTY = 16;

export const LINEAGE_SCHEME_V2 = "pbkdf2-sha256-v2" as const;

export const RETRACTION_REASONS = ["author_withdrawal", "mistake", "safety", "other"] as const;
export const ROTATION_REASONS = ["rotation", "compromise"] as const;
export const ATTESTATION_CLAIMS = ["observed", "verified", "holds"] as const;
export const FILTER_REASONS = ["illegal", "personal_data", "spam", "harassment", "author_request", "other"] as const;
export const PEER_ROLES = ["guardian", "relay", "witness"] as const;
export const PEER_STATUSES = ["active", "withdrawn"] as const;
export const TOMBSTONE_REASONS = ["retracted", "filtered", "policy", "unavailable"] as const;

/** https endpoints; http only for localhost and 127.0.0.1, and only outside the public network. */
export const HTTPS_ENDPOINT_PATTERN = /^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::[0-9]{1,5})?(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*$/;
export const LOCAL_ENDPOINT_PATTERN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*$/;

/** SHA-256 of the empty string: the Merkle root of an empty set. */
export const EMPTY_SET_ROOT = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
