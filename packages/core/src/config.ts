/** Node configuration shared by the Cloudflare and reference deployments. */

import type { GenesisManifest, PolicyReference } from "@humanity/protocol";

export interface PublicationSettings {
  /** Withdrawal window after approval (Section 36.1). Allowed range 24–336 hours. */
  withdrawalWindowHours: number;
  maxMessagesPerBlock: number;
  maxBlockMessageBytes: number;
  /** A block is created once the oldest eligible message has waited this long (Section 8.6). */
  maxBlockIntervalMinutes: number;
  /** Independent archive copies required before PUBLISHED (Section 9.4). */
  minIndependentArchiveCopies: number;
}

export interface AbuseSettings {
  /** Secret used to derive short-lived, daily-rotating abuse identifiers. Never logged, never archived. */
  abuseSecret: string;
  perClientDailySubmissions: number;
  globalDailySubmissions: number;
  /** Maximum submissions waiting for human review before new submissions are delayed. */
  humanQueueCapacity: number;
  maxClockSkewSeconds: number;
}

export interface ModerationSettings {
  /**
   * "legal_only" (Section 48): automated check, refuses only illegal content, sensitive content only sealed, no human review.
   * "human_review" (Sections 14 and 37): uncertain submissions go to human reviewers.
   */
  mode: "legal_only" | "human_review";
  policy: PolicyReference;
  allowAutoApprove: boolean;
  requireClassifierForAutoApprove: boolean;
  appealWindowDays: number;
}

export interface RetentionSettings {
  rejectedDays: number;
  incompleteDays: number;
  rateLimitHours: number;
}

export interface NodeConfig {
  environment: "development" | "test" | "staging" | "production";
  genesis: GenesisManifest;
  consentVersion: string;
  publication: PublicationSettings;
  abuse: AbuseSettings;
  moderation: ModerationSettings;
  retention: RetentionSettings;
}

export function defaultSettings(policy: PolicyReference, abuseSecret: string): Omit<NodeConfig, "environment" | "genesis"> {
  return {
    consentVersion: "1.0",
    publication: {
      withdrawalWindowHours: 72,
      maxMessagesPerBlock: 1000,
      maxBlockMessageBytes: 8 * 1024 * 1024,
      maxBlockIntervalMinutes: 60,
      minIndependentArchiveCopies: 3,
    },
    abuse: {
      abuseSecret,
      perClientDailySubmissions: 5,
      globalDailySubmissions: 10_000,
      humanQueueCapacity: 2_000,
      maxClockSkewSeconds: 600,
    },
    moderation: { mode: "human_review", policy, allowAutoApprove: true, requireClassifierForAutoApprove: true, appealWindowDays: 14 },
    retention: { rejectedDays: 7, incompleteDays: 14, rateLimitHours: 48 },
  };
}

export function validateConfig(c: NodeConfig): string[] {
  const e: string[] = [];
  const p = c.publication;
  const strict = c.environment === "production" || c.environment === "staging";
  // Development and automated test networks may shorten the window to exercise the pipeline; real networks may not.
  if (p.withdrawalWindowHours > 336 || p.withdrawalWindowHours < (strict ? 24 : 0)) e.push("withdrawalWindowHours must be between 24 and 336");
  if (p.maxMessagesPerBlock < 1 || p.maxMessagesPerBlock > c.genesis.limits.max_messages_per_block) e.push("maxMessagesPerBlock out of range");
  if (p.maxBlockMessageBytes > c.genesis.limits.max_block_message_bytes) e.push("maxBlockMessageBytes exceeds the genesis limit");
  if (c.environment === "production") {
    if (p.minIndependentArchiveCopies < 3) e.push("production requires at least 3 independent archive copies");
    if (c.genesis.initial_epoch.witness_quorum < 3) e.push("production requires a witness quorum of at least 3");
    if (c.abuse.abuseSecret.length < 32) e.push("abuseSecret must be at least 32 characters");
    if (!c.moderation.requireClassifierForAutoApprove && c.moderation.allowAutoApprove) e.push("production auto-approval requires a classifier");
  }
  return e;
}
