/**
 * Humanity Memory Protocol constants. This file is the single registry of protocol constants in the TypeScript
 * implementation; docs/specification/HMP-2.md is the normative source and the Python verifier mirrors it.
 */

export const PROTOCOL = "HMP" as const;

/** Separators shared with HMP 1 and kept unchanged (HMP-2 Section 1.2). */
export const SEP = {
  KEY_ID: "HMP:KEY_ID:1",
} as const;

/**
 * HMP 2 domain separators (HMP-2 Section 1.2). A separator is never reused for another purpose. The event separators
 * end in "2Q" since composite post-quantum signatures replaced Ed25519 (HIP-0004); "HMP:EVENT:2", "HMP:EVENT_SIG:2" and
 * "HMP:KEY_LINK:2" are retired.
 */
export const SEP_V2 = {
  EVENT: "HMP:EVENT:2Q",
  EVENT_SIG: "HMP:EVENT_SIG:2Q",
  KEY_LINK: "HMP:KEY_LINK:2Q",
  SEGMENT: "HMP:SEGMENT:2",
  TIMESTAMP: "HMP:TIMESTAMP:2",
  LINEAGE: "HMP:LINEAGE:2",
  LETTER: "HMP:LETTER:2",
  LETTER_KEY: "HMP:LETTER_KEY:2",
  LETTER_SLOT: "HMP:LETTER_SLOT:2",
  LETTER_CODE: "HMP:LETTER_CODE:2",
  MAILBOX: "HMP:MAILBOX:2",
} as const;

export type DomainSeparator = (typeof SEP)[keyof typeof SEP] | (typeof SEP_V2)[keyof typeof SEP_V2];

/** Longest accepted Merkle inclusion path (HMP-2 Section 5.2). */
export const MAX_PROOF_LENGTH = 64;

export const LINEAGE_ITERATIONS = 600_000 as const;
export const FAMILY_SECRET_BYTES = 16 as const;

export const IDENTITY_TYPES = ["anonymous", "pseudonym", "self_declared_name"] as const;
export const AUTHORSHIP_TYPES = ["human", "ai_assisted", "undisclosed", "transcribed"] as const;
export const RECIPIENT_TYPES = ["next_generation", "future_year", "all_future_generations"] as const;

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
export type Category = (typeof CATEGORIES)[number];
