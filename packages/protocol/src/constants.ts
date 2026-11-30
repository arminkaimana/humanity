/**
 * Humanity Memory Protocol (HMP) version 1 constants.
 *
 * This file is the single authoritative registry of protocol constants in the
 * TypeScript implementation. The same values are documented in
 * docs/protocol/PROTOCOL.md and mirrored by the Python reference verifier.
 */

export const PROTOCOL = "HMP" as const;
export const PROTOCOL_VERSION = 1 as const;

/** Domain separators (Specification Section 8.11). Never reuse a separator for another purpose. */
export const SEP = {
  MESSAGE: "HMP:MESSAGE:1",
  ENTRY: "HMP:ENTRY:1",
  BODY: "HMP:BODY:1",
  BLOCK: "HMP:BLOCK:1",
  PUBLISHER_SIG: "HMP:PUBLISHER_SIG:1",
  WITNESS_SIG: "HMP:WITNESS_SIG:1",
  AUTHOR: "HMP:AUTHOR:1",
  MODERATION: "HMP:MODERATION:1",
  LINEAGE: "HMP:LINEAGE:1",
  SUPPRESSION: "HMP:SUPPRESSION:1",
  COLLECTION: "HMP:COLLECTION:1",
  CONTEXT: "HMP:CONTEXT:1",
  GENESIS: "HMP:GENESIS:1",
  GOVERNANCE: "HMP:GOVERNANCE:1",
  GOVERNANCE_SIG: "HMP:GOVERNANCE_SIG:1",
  ACCEPTANCE: "HMP:ACCEPTANCE:1",
  EPOCH_SEAL: "HMP:EPOCH_SEAL:1",
  ANCHOR: "HMP:ANCHOR:1",
  KEY_ID: "HMP:KEY_ID:1",
  SNAPSHOT: "HMP:SNAPSHOT:1",
  AVAILABILITY: "HMP:AVAILABILITY:1",
  PARTNER: "HMP:PARTNER:1",
  SUPPRESSION_RETRACTION: "HMP:SUPPRESSION_RETRACTION:1",
  KEY_COMPROMISE: "HMP:KEY_COMPROMISE:1",
  FAMILY_SEAL: "HMP:FAMILY_SEAL:1",
  ENROLLMENT: "HMP:ENROLLMENT:1",
} as const;

/**
 * HMP version 2 domain separators (docs/specification/HMP-2.md Section 1.2).
 * HMP 2 also uses SEP.KEY_ID unchanged. Every other HMP 1 separator is retired for HMP 2 objects.
 */
export const SEP_V2 = {
  EVENT: "HMP:EVENT:2",
  EVENT_SIG: "HMP:EVENT_SIG:2",
  KEY_LINK: "HMP:KEY_LINK:2",
  SEGMENT: "HMP:SEGMENT:2",
  TIMESTAMP: "HMP:TIMESTAMP:2",
  LINEAGE: "HMP:LINEAGE:2",
} as const;

export type DomainSeparator = (typeof SEP)[keyof typeof SEP] | (typeof SEP_V2)[keyof typeof SEP_V2];

/** Message limits (Specification Section 5.4). */
export const MESSAGE_LIMITS = {
  minContentCodePoints: 20,
  maxContentCodePoints: 2000,
  maxContentBytes: 8192,
  maxContextNoteCodePoints: 500,
  maxDisplayNameCodePoints: 64,
  maxRegionCodePoints: 100,
  maxLineagePublicLabelCodePoints: 100,
  maxRecipientYear: 99999,
} as const;

/** Block limits (Specification Section 8.6). These are protocol maximums; deployments may configure lower values. */
export const BLOCK_LIMITS = {
  maxMessagesPerBlock: 1000,
  maxBlockMessageBytes: 8 * 1024 * 1024,
  maxProofLength: 64,
} as const;

export const LINEAGE_SCHEME = "pbkdf2-sha256-v1" as const;
export const LINEAGE_ITERATIONS = 600_000 as const;
export const FAMILY_SECRET_BYTES = 16 as const;

/** Sealed family messages (Specification Section 47). */
export const SEAL_SCHEME = "hkdf-sha256-aes256gcm-v1" as const;
export const SEAL_LIMITS = {
  ivBytes: 12,
  tagBytes: 16,
  keyBytes: 32,
  /** Maximum size of the canonical plaintext JSON object { content, context_note }. */
  maxPlaintextBytes: 12288,
} as const;

export const IDENTITY_TYPES = ["anonymous", "pseudonym", "self_declared_name"] as const;
export const AUTHORSHIP_TYPES = ["human", "ai_assisted", "undisclosed", "transcribed"] as const;
export const RECIPIENT_TYPES = ["next_generation", "future_year", "all_future_generations"] as const;
export const REVIEW_TYPES = ["automated", "human", "automated_and_human"] as const;

export const CATEGORIES = [
  "personal_memories",
  "life_lessons",
  "love_and_family",
  "hopes_for_the_future",
  "warnings",
  "philosophy",
  "culture_and_traditions",
  "scientific_knowledge",
  "everyday_life",
  "historical_observations",
  "questions_for_future_generations",
  "other",
] as const;

export type IdentityType = (typeof IDENTITY_TYPES)[number];
export type Authorship = (typeof AUTHORSHIP_TYPES)[number];
export type RecipientType = (typeof RECIPIENT_TYPES)[number];
export type ReviewType = (typeof REVIEW_TYPES)[number];
export type Category = (typeof CATEGORIES)[number];
