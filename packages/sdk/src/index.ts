/**
 * Humanity SDK: a typed client for the public API plus browser-safe helpers.
 * Private keys and family secrets are generated and used locally; they are never sent anywhere.
 */

import { ed25519 } from "@noble/curves/ed25519.js";
import {
  buildMessagePayload,
  canonicalBytes,
  computeMessageId,
  deriveLineageTag,
  deriveSealKey,
  generateNonce,
  openSealed,
  sealWithKey,
  sealedPlaintextBytes,
  familySecretToHex,
  familySecretToWords,
  fromBase64url,
  generateKeyPair,
  keyIdOf,
  lineageField,
  newFamilySecret,
  parseFamilyKey,
  randomBytes,
  sha256,
  signAuthorAttestation,
  toBase64url,
  toHex,
  utf8,
  validateMessagePayload,
  type GenesisManifest,
  type KeyPair,
  type MessageCertificate,
  type MessageDraft,
  type MessagePayload,
  type SealedPlaintext,
  type SignedRecord,
  type WitnessCandidacy,
  type GuardianAnnouncement,
  type AvailabilityReceipt,
} from "@humanity/protocol";

export const CONSENT_KEYS = [
  "public",
  "permanent_copies",
  "may_be_impossible_to_delete",
  "operator_may_lose_control",
  "no_unauthorized_personal_information",
  "indefinite_access",
  "has_right_to_publish",
  "meets_minimum_age",
] as const;
export type Consents = Record<(typeof CONSENT_KEYS)[number], boolean>;

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export interface ReceiptStatus {
  receipt_id: string;
  state: "received" | "under_review" | "withdrawal_window" | "awaiting_archival_checkpoint" | "published" | "rejected" | "withdrawn" | "expired" | "temporarily_delayed";
  message_id: string;
  withdrawal_ends_at: string | null;
  rejection_reason: string | null;
  can_withdraw: boolean;
  can_appeal: boolean;
  block_height: number | null;
  note: string;
}

export interface MessageSummary {
  message_id: string;
  sequence: number;
  block_height: number;
  created_at: string;
  language: string;
  country: string | null;
  category: string;
  recipient_type: string;
  recipient_year: number | null;
  identity_type: string;
  display_name: string | null;
  content: string | null;
  suppressed: string | null;
  /** Sealed family message: decrypt with openFamilyMessage(); content is null. */
  sealed: { scheme: "hkdf-sha256-aes256gcm-v1"; iv: string; ciphertext: string; nonce: string } | null;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export interface MessageFilters {
  q?: string;
  language?: string;
  country?: string;
  category?: string;
  created_year?: number;
  recipient_year?: number;
  identity?: "anonymous" | "named";
  block?: number;
  cursor?: string;
  limit?: number;
  order?: "asc" | "desc";
}

export interface ParticipationInvitation {
  type: "participation_invitation";
  network_id: string;
  genesis_hash: string;
  genesis_hash_warning: string;
  environment: string;
  generated_at: string;
  current_epoch: { epoch: number; publisher_key_id: string; witness_key_ids: string[]; witness_quorum: number; witnesses_with_public_candidacy: number };
  enrollment_endpoint: string;
  witness: { what: string; candidacies: number; command: string; guide: string };
  guardian: { what: string; announced: number; with_consistent_receipts: number; command: string; guide: string };
}

export interface EnrolledGuardian {
  guardian_key_id: string;
  kind: "full" | "mirror" | "offline";
  endpoint: string | null;
  label: string | null;
  region: string | null;
  announced_at: string | null;
  last_receipt_at: string | null;
  last_verified_height: number | null;
  receipt_consistent: number | null;
  receipt_complete: number | null;
}

export class HumanityClient {
  constructor(
    readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, { ...init, headers: { accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) } });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      throw new ApiError(res.status, "invalid_response", `Unexpected non-JSON response (HTTP ${res.status})`);
    }
    if (!res.ok) {
      const e = (json as ApiErrorBody | null)?.error;
      throw new ApiError(res.status, e?.code ?? "http_error", e?.message ?? `HTTP ${res.status}`, e?.details);
    }
    return json as T;
  }

  submit(payload: MessagePayload, authorSignature: string | null, consents: Consents, turnstileToken: string | null, sealKey: string | null = null) {
    return this.request<{ receipt_id: string; receipt_secret: string; status: ReceiptStatus }>("/v1/submissions", {
      method: "POST",
      body: JSON.stringify({ payload, author_signature: authorSignature, consents, ...(sealKey ? { seal_key: sealKey } : {}) }),
      headers: turnstileToken ? { "x-turnstile-token": turnstileToken } : {},
    });
  }
  receipt(id: string, secret: string) {
    return this.request<ReceiptStatus>(`/v1/submissions/${id}`, { headers: { authorization: `Receipt ${secret}` } });
  }
  withdraw(id: string, secret: string) {
    return this.request<ReceiptStatus>(`/v1/submissions/${id}/withdraw`, { method: "POST", headers: { authorization: `Receipt ${secret}` } });
  }
  appeal(id: string, secret: string) {
    return this.request<ReceiptStatus>(`/v1/submissions/${id}/appeal`, { method: "POST", headers: { authorization: `Receipt ${secret}` } });
  }
  messages(f: MessageFilters = {}) {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
    return this.request<Page<MessageSummary>>(`/v1/messages?${q}`);
  }
  randomMessage() {
    return this.request<{ message: MessageSummary | null }>("/v1/messages/random");
  }
  message(id: string) {
    return this.request<{ message_id: string; suppressed: string | null; entry: { payload: MessagePayload; author_signature: string | null } | null; block: { height: number; hash: string; epoch: number; created_at: string; witness_signatures: number }; anchor: { date: string; status: string; bitcoin_block_height: number | null } | null }>(`/v1/messages/${id}`);
  }
  certificate(id: string) {
    return this.request<MessageCertificate>(`/v1/messages/${id}/certificate`);
  }
  lineage(tag: string, cursor?: string) {
    return this.request<Page<MessageSummary>>(`/v1/lineage/${tag}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
  }
  authorMessages(keyId: string, cursor?: string) {
    return this.request<Page<MessageSummary>>(`/v1/authors/${keyId}/messages${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
  }
  governanceEpochs() {
    return this.request<unknown[]>("/v1/governance/epochs");
  }
  moderationPolicies() {
    return this.request<{ epoch: number; policies: { version: string; digest: string }[] }[]>("/v1/governance/moderation-policies");
  }
  keyCompromises() {
    return this.request<unknown[]>("/v1/governance/key-compromises");
  }
  blocks(cursor?: string) {
    return this.request<Page<Record<string, unknown>>>(`/v1/blocks${cursor ? `?cursor=${cursor}` : ""}`);
  }
  genesis() {
    return this.request<GenesisManifest>("/v1/network/genesis");
  }
  status() {
    return this.request<Record<string, unknown>>("/v1/network/status");
  }
  /** Participation invitation (Section 49): current epoch and how to join. The genesis hash in it is not a trust root. */
  invitation() {
    return this.request<ParticipationInvitation>("/v1/enrollment/invitation");
  }
  witnessCandidacies() {
    return this.request<{ key_id: string; authorized_in_current_epoch: boolean; received_at: string; candidacy: SignedRecord<WitnessCandidacy> }[]>("/v1/enrollment/witness-candidacies");
  }
  enrolledGuardians() {
    return this.request<EnrolledGuardian[]>("/v1/enrollment/guardians");
  }
  /** Sends a self-signed candidacy, Guardian announcement or availability receipt. */
  submitEnrollment(signed: SignedRecord<WitnessCandidacy | GuardianAnnouncement | AvailabilityReceipt>) {
    return this.request<{ type: string; key_id: string; status: string; consistent?: boolean | null; next: string }>("/v1/enrollment/records", { method: "POST", body: JSON.stringify(signed) });
  }
  report(messageId: string, reasonCode: string, details: string) {
    return this.request<{ ok: true }>("/v1/reports", { method: "POST", body: JSON.stringify({ message_id: messageId, reason_code: reasonCode, details }) });
  }
  /** Signed administrative call (reviewers and operator administrators). */
  async admin<T>(admin: KeyPair, method: "GET" | "POST", path: string, body: unknown = undefined): Promise<T> {
    const text = body === undefined ? "" : JSON.stringify(body);
    const header = signAdminRequest(admin.secretKey, admin.publicKey, method, path.split("?")[0]!, text, Math.floor(Date.now() / 1000), toHex(randomBytes(16)));
    return this.request<T>(path, { method, body: text || undefined, headers: { authorization: header } });
  }
}

export const ADMIN_SEPARATOR = "HMP-OPS:ADMIN_REQUEST:1";

export function adminSigningBytes(method: string, path: string, timestamp: number, nonce: string, body: string): Uint8Array {
  const payload = canonicalBytes({ method: method.toUpperCase(), path, timestamp, nonce, body_sha256: toHex(sha256(utf8(body))) });
  const sep = utf8(ADMIN_SEPARATOR);
  const out = new Uint8Array(sep.length + 1 + payload.length);
  out.set(sep);
  out.set(payload, sep.length + 1);
  return out;
}

export function signAdminRequest(secretKey: string, publicKey: string, method: string, path: string, body: string, timestamp: number, nonce: string): string {
  const sig = toBase64url(ed25519.sign(adminSigningBytes(method, path, timestamp, nonce, body), fromBase64url(secretKey, 32)));
  return `HMP-Admin key_id=${keyIdOf(publicKey)}, ts=${timestamp}, nonce=${nonce}, sig=${sig}`;
}

export interface FamilyKey {
  secret: Uint8Array;
  words: string;
  hex: string;
}

export function createFamilyKey(): FamilyKey {
  const secret = newFamilySecret();
  return { secret, words: familySecretToWords(secret), hex: familySecretToHex(secret) };
}

export function readFamilyKey(input: string): FamilyKey {
  const secret = parseFamilyKey(input);
  return { secret, words: familySecretToWords(secret), hex: familySecretToHex(secret) };
}

export async function lineageTagFor(familyKey: FamilyKey, networkId: string): Promise<string> {
  return deriveLineageTag(familyKey.secret, networkId);
}

export function createAuthorKey(): KeyPair {
  return generateKeyPair();
}

export interface PreparedSubmission {
  payload: MessagePayload;
  messageId: string;
  authorSignature: string | null;
  /** Sealed messages only: the per-message key sent once with the submission (never the family key). */
  sealKey: string | null;
}

/**
 * Builds, validates and (optionally) signs a payload in the browser.
 * With `seal: true` the text is encrypted with the family key (Section 47); the family key never leaves the device.
 */
export async function prepareSubmission(
  draft: MessageDraft,
  opts: { familyKey?: FamilyKey | null; familyLabel?: string | null; authorKey?: KeyPair | null; seal?: boolean } = {},
): Promise<PreparedSubmission> {
  const lineage = opts.familyKey ? await lineageField(opts.familyKey.secret, draft.networkId, opts.familyLabel ?? null) : null;
  let sealKey: string | null = null;
  let sealedDraft: Partial<MessageDraft> = {};
  if (opts.seal) {
    if (!opts.familyKey) throw new ApiError(400, "family_key_required", "A sealed family message needs a family key");
    const nonce = draft.nonce ?? generateNonce();
    let plaintext: Uint8Array;
    try {
      plaintext = sealedPlaintextBytes(draft.content, draft.contextNote ?? null);
    } catch (error) {
      throw new ApiError(400, "invalid_payload", (error as Error).message);
    }
    const key = deriveSealKey(opts.familyKey.secret, draft.networkId, nonce);
    sealedDraft = { nonce, sealed: sealWithKey(key, plaintext) };
    sealKey = toBase64url(key);
  }
  const payload = buildMessagePayload({ ...draft, ...sealedDraft, lineage, authorPublicKey: opts.authorKey?.publicKey ?? null });
  const v = validateMessagePayload(payload);
  if (!v.ok) throw new ApiError(400, "invalid_payload", v.issues.map((i) => `${i.path}: ${i.message}`).join("; "), v.issues);
  const messageId = computeMessageId(payload);
  return { payload, messageId, authorSignature: opts.authorKey ? signAuthorAttestation(opts.authorKey.secretKey, messageId) : null, sealKey };
}

/** Opens a sealed family message with the family key. Throws when the key does not belong to this message. */
export function openFamilyMessage(familyKey: FamilyKey, networkId: string, sealed: { scheme: string; iv: string; ciphertext: string; nonce: string }): SealedPlaintext {
  return openSealed(deriveSealKey(familyKey.secret, networkId, sealed.nonce), { scheme: sealed.scheme as "hkdf-sha256-aes256gcm-v1", iv: sealed.iv, ciphertext: sealed.ciphertext });
}

export * from "@humanity/protocol";
