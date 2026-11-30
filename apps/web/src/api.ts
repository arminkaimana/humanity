/** Shared API client and runtime network configuration. All calls go through the SDK's HumanityClient. */
import { ApiError, HumanityClient, computeGenesisHash, type GenesisManifest } from "@humanity/sdk";

const base = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/+$/, "") ?? "";

export const client = new HumanityClient(base);

export const config = {
  turnstileSiteKey: (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || null,
  /** Consent text version shown in this build. The API does not expose it, so the build declares it. */
  consentVersion: (import.meta.env.VITE_CONSENT_VERSION as string | undefined) || "1.0",
  /** Optional override; otherwise the newest policy of the genesis epoch is used. */
  moderationPolicyVersion: (import.meta.env.VITE_MODERATION_POLICY_VERSION as string | undefined) || null,
  /** Genesis hash pinned at build time from an independent source (e.g. the repository). Optional. */
  pinnedGenesisHash: ((import.meta.env.VITE_GENESIS_HASH as string | undefined) || "").toLowerCase() || null,
  repositoryUrl: (import.meta.env.VITE_REPOSITORY_URL as string | undefined) || null,
};

export interface NetworkInfo {
  genesis: GenesisManifest;
  genesisHash: string;
  networkId: string;
  moderationPolicyVersion: string;
}

let networkPromise: Promise<NetworkInfo> | null = null;

/** Loads the genesis manifest once per page load. The genesis hash is computed locally, never taken from the server. */
export function loadNetwork(): Promise<NetworkInfo> {
  if (!networkPromise) {
    networkPromise = client
      .genesis()
      .then((genesis) => {
        const policies = genesis.initial_epoch?.moderation_policies ?? [];
        return {
          genesis,
          genesisHash: computeGenesisHash(genesis),
          networkId: genesis.network_id,
          moderationPolicyVersion: config.moderationPolicyVersion ?? policies[policies.length - 1]?.version ?? "1.0",
        };
      })
      .catch((e) => {
        networkPromise = null;
        throw e;
      });
  }
  return networkPromise;
}

/** Fields of GET /v1/network/status that the interface displays. Every field is optional and type-checked. */
export interface NetworkStatus {
  network_id?: string;
  genesis_hash?: string;
  protocol_version?: number;
  governance_epoch?: number;
  witnesses?: number;
  witness_quorum?: number;
  moderation_operators?: number;
  moderation_centralization_warning?: string | null;
  finalized_messages?: number;
  certified_blocks?: number;
  languages?: number;
  countries_disclosed?: number;
  head?: { height?: number; block_hash?: string; created_at?: string | null };
  latest_bitcoin_timestamp?: { date?: string; status?: string; bitcoin_block_height?: number | null } | null;
  guardians?: { full_self_reported?: number; partial_self_reported?: number; with_consistent_receipts?: number };
  latest_verified_deposit?: { institution?: string; deposited_at?: string; verified_at?: string } | null;
  withdrawal_window_hours?: number;
  publication_paused?: boolean;
  archive_size_bytes?: number;
  genesis_test?: { status?: string; date?: string; report?: string } | null;
  last_recovery_exercise?: string | null;
  latest_snapshot?: { snapshot_hash?: string; created_at?: string } | null;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Copies only well-typed fields so unexpected server output can never be rendered as something else. */
export function parseStatus(raw: Record<string, unknown>): NetworkStatus {
  const head = obj(raw.head);
  const btc = obj(raw.latest_bitcoin_timestamp);
  const g = obj(raw.guardians);
  const dep = obj(raw.latest_verified_deposit);
  const gt = obj(raw.genesis_test);
  const snap = obj(raw.latest_snapshot);
  return {
    network_id: str(raw.network_id),
    genesis_hash: str(raw.genesis_hash),
    protocol_version: num(raw.protocol_version),
    governance_epoch: num(raw.governance_epoch),
    witnesses: num(raw.witnesses),
    witness_quorum: num(raw.witness_quorum),
    moderation_operators: num(raw.moderation_operators),
    moderation_centralization_warning: str(raw.moderation_centralization_warning) ?? null,
    finalized_messages: num(raw.finalized_messages),
    certified_blocks: num(raw.certified_blocks),
    languages: num(raw.languages),
    countries_disclosed: num(raw.countries_disclosed),
    head: head ? { height: num(head.height), block_hash: str(head.block_hash), created_at: str(head.created_at) ?? null } : undefined,
    latest_bitcoin_timestamp: btc ? { date: str(btc.date), status: str(btc.status), bitcoin_block_height: num(btc.bitcoin_block_height) ?? null } : null,
    guardians: g ? { full_self_reported: num(g.full_self_reported), partial_self_reported: num(g.partial_self_reported), with_consistent_receipts: num(g.with_consistent_receipts) } : undefined,
    latest_verified_deposit: dep ? { institution: str(dep.institution), deposited_at: str(dep.deposited_at), verified_at: str(dep.verified_at) } : null,
    withdrawal_window_hours: num(raw.withdrawal_window_hours),
    publication_paused: typeof raw.publication_paused === "boolean" ? raw.publication_paused : undefined,
    archive_size_bytes: num(raw.archive_size_bytes),
    genesis_test: gt ? { status: str(gt.status), date: str(gt.date), report: str(gt.report) } : null,
    last_recovery_exercise: str(raw.last_recovery_exercise) ?? null,
    latest_snapshot: snap ? { snapshot_hash: str(snap.snapshot_hash), created_at: str(snap.created_at) } : null,
  };
}

let statusPromise: Promise<NetworkStatus> | null = null;
export function loadStatus(fresh = false): Promise<NetworkStatus> {
  if (!statusPromise || fresh) {
    statusPromise = client
      .status()
      .then(parseStatus)
      .catch((e) => {
        statusPromise = null;
        throw e;
      });
  }
  return statusPromise;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof TypeError) return "network";
  if (e instanceof Error) return e.message;
  return String(e);
}

export function isNetworkFailure(e: unknown): boolean {
  return e instanceof TypeError || (e instanceof SyntaxError && !(e instanceof ApiError));
}
