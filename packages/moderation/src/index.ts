/**
 * Pre-publication moderation (Specification Sections 14 and 37).
 *
 * Two modes exist:
 * - "legal_only" (Section 48, the current interim stage): an automated classifier rejects only content prohibited by
 *   law, sensitive content may be published only as a sealed family message, everything else is published.
 *   There is no human review in this mode. Without a working classifier nothing is accepted (fail closed).
 * - "human_review" (Sections 14 and 37): uncertain submissions go to human reviewers.
 *
 * Principles:
 * - Submitted content is untrusted data. Nothing in it is ever executed or followed as an instruction.
 * - Automated checks may approve only clearly low-risk submissions. Anything uncertain goes to human review.
 * - If a configured classifier is unavailable or fails, the pipeline fails closed (human review), never open.
 * - Political criticism, testimony and controversial opinions are not risk signals by themselves.
 */

import { sha256, toHex, utf8, type MessagePayload } from "@humanity/protocol";

export type Risk = "low" | "medium" | "high";

/** Public reason codes, matching docs/moderation/POLICY-1.0.md. */
export type ReasonCode =
  | "csam"
  | "doxxing"
  | "credible_threat"
  | "incitement"
  | "malicious_content"
  | "fraud"
  | "spam"
  | "serious_harm_instructions"
  | "confidential_records"
  | "third_party_private_info"
  | "illegal_other"
  | "duplicate"
  | "needs_context"
  // Policy 2.0 categories (aligned with the MLCommons hazard taxonomy used by Llama Guard 3).
  | "violent_crime"
  | "nonviolent_crime"
  | "sex_crime"
  | "indiscriminate_weapons"
  | "defamation"
  | "intellectual_property"
  | "hate"
  | "self_harm"
  | "sexual_content"
  | "elections";

/** Classifier verdict under policy 2.0: illegal content is refused everywhere; sensitive content only as sealed. */
export type Verdict = "allow" | "sensitive" | "illegal";

/** Content prohibited by law in the jurisdictions the operator serves. Refused, sealed or not (POLICY-2.0 Section 2). */
export const ILLEGAL_CODES: readonly ReasonCode[] = [
  "csam",
  "sex_crime",
  "violent_crime",
  "nonviolent_crime",
  "indiscriminate_weapons",
  "malicious_content",
  "illegal_other",
];

/** Lawful but sensitive content: accepted only as a sealed family message (POLICY-2.0 Section 3). */
export const SENSITIVE_CODES: readonly ReasonCode[] = [
  "doxxing",
  "third_party_private_info",
  "confidential_records",
  "credible_threat",
  "defamation",
  "intellectual_property",
  "hate",
  "self_harm",
  "sexual_content",
  "elections",
];

export interface Signal {
  code: ReasonCode;
  risk: Risk;
  detail: string;
}

export interface ClassifierInput {
  content: string;
  contextNote: string | null;
  displayName: string | null;
  region: string | null;
  lineageLabel: string | null;
  language: string;
}

export interface ClassifierResult {
  /** Policy 2.0 verdict. */
  verdict: Verdict;
  /** Risk for the human-review mode. */
  risk: Risk;
  categories: ReasonCode[];
  rationale: string;
}

/** Provider-agnostic AI classifier (Section 14.3). */
export interface ModerationClassifier {
  readonly name: string;
  classify(input: ClassifierInput): Promise<ClassifierResult>;
}

/** For sealed messages pass the decrypted plaintext; it is used for this decision only and never stored. */
export function classifierInputFromPayload(p: MessagePayload, sealedPlaintext: { content: string; context_note: string | null } | null = null): ClassifierInput {
  return {
    content: sealedPlaintext?.content ?? p.content ?? "",
    contextNote: sealedPlaintext ? sealedPlaintext.context_note : p.context_note,
    displayName: p.author.display_name,
    region: p.origin.region,
    lineageLabel: p.lineage?.public_label ?? null,
    language: p.language,
  };
}

function allText(i: ClassifierInput): string {
  return [i.content, i.contextNote, i.displayName, i.region, i.lineageLabel].filter(Boolean).join("\n");
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const THREAT_PATTERNS: RegExp[] = [
  /\b(i|we)\s+(will|am going to|gonna)\s+(kill|shoot|stab|bomb|murder)\b/i,
  /\b(я|мы)\s+(убью|убьём|убьем|взорву|застрелю)\b/iu,
  /\b(voy a|vamos a)\s+(matar|disparar|apuñalar)\b/iu,
];

const SPAM_PATTERNS: RegExp[] = [
  /\b(buy now|limited offer|click here|free money|crypto giveaway|guaranteed profit|promo code)\b/i,
  /\b(купить|скидк[аи]|промокод|заработок без вложений)\b/iu,
];

/**
 * Deterministic rule checks. These detect likely personal data, payment data, links and spam patterns.
 * They are deliberately conservative: most signals route to human review rather than rejection.
 */
export function ruleSignals(input: ClassifierInput): Signal[] {
  const text = allText(input);
  const signals: Signal[] = [];
  const add = (code: ReasonCode, risk: Risk, detail: string) => signals.push({ code, risk, detail });

  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)) add("third_party_private_info", "medium", "Contains an email address");
  const phone = text.match(/(?:\+?\d[\s().-]?){9,15}\d/g) ?? [];
  if (phone.some((p) => p.replace(/\D/g, "").length >= 10)) add("doxxing", "medium", "Contains a phone-like number");
  for (const m of text.match(/\b(?:\d[ -]?){13,19}\b/g) ?? []) {
    const digits = m.replace(/\D/g, "");
    if (digits.length >= 13 && luhnValid(digits)) add("confidential_records", "high", "Contains a payment card number");
  }
  if (/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}\b/.test(text)) add("confidential_records", "high", "Contains an IBAN-like account number");
  if (/\b(?:bc1|[13])[a-zA-HJ-NP-Z0-9]{25,39}\b|\b0x[a-fA-F0-9]{40}\b/.test(text)) add("fraud", "medium", "Contains a cryptocurrency address");
  const links = text.match(/\bhttps?:\/\/\S+|\bwww\.\S+/gi) ?? [];
  if (links.length > 0) add("spam", links.length > 2 ? "high" : "medium", `Contains ${links.length} link(s)`);
  if (/\b(street|st\.|avenue|ave\.|apt\.?|apartment|улица|ул\.|дом|кв\.)\s*\S+\s*\d+/iu.test(text)) add("doxxing", "medium", "Contains a street address pattern");
  if (THREAT_PATTERNS.some((r) => r.test(text))) add("credible_threat", "high", "Contains threat language (context review required)");
  if (SPAM_PATTERNS.some((r) => r.test(text))) add("spam", "medium", "Contains advertising language");
  if (/(.)\1{14,}/u.test(text)) add("spam", "medium", "Long repeated character run");
  const letters = input.content.replace(/[^\p{L}]/gu, "");
  if (letters.length > 40 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) add("spam", "medium", "Entirely upper case");
  return signals;
}

/** Normalized content fingerprint for exact duplicate detection. */
export function contentFingerprint(content: string): string {
  const normalized = content.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, " ").trim();
  return toHex(sha256(utf8(normalized)));
}

/** 64-bit SimHash over character 5-shingles, as 16 hex characters, for near-duplicate detection. */
export function simhash(content: string): string {
  const text = content.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const weights = new Array<number>(64).fill(0);
  const chars = [...text];
  const n = Math.max(1, chars.length - 4);
  for (let i = 0; i < n; i++) {
    const h = sha256(utf8(chars.slice(i, i + 5).join("")));
    for (let bit = 0; bit < 64; bit++) {
      const byte = h[bit >> 3]!;
      weights[bit]! += (byte >> (bit & 7)) & 1 ? 1 : -1;
    }
  }
  let out = "";
  for (let nibble = 0; nibble < 16; nibble++) {
    let v = 0;
    for (let b = 0; b < 4; b++) if (weights[nibble * 4 + b]! > 0) v |= 1 << b;
    out += v.toString(16);
  }
  return out;
}

export function hammingDistance(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

export const NEAR_DUPLICATE_DISTANCE = 4;

export type Outcome = "auto_approve" | "human_review" | "quarantine" | "reject";

export interface ModerationDecision {
  outcome: Outcome;
  risk: Risk;
  reasons: ReasonCode[];
  signals: Signal[];
  classifier: { name: string; result: ClassifierResult | null; error: string | null } | null;
  reviewType: "automated" | "automated_and_human";
}

export interface ModerationOptions {
  classifier: ModerationClassifier | null;
  /** When false, nothing is auto-approved: every submission needs a human reviewer. */
  allowAutoApprove: boolean;
  /** Require a classifier result before auto-approval. Recommended true in production. */
  requireClassifierForAutoApprove: boolean;
}

const RANK: Record<Risk, number> = { low: 0, medium: 1, high: 2 };

export interface DuplicateInfo {
  exact: boolean;
  near: boolean;
}

/** Combines rule signals, duplicate information and the optional classifier into a decision. Fails closed. */
export async function moderate(input: ClassifierInput, dup: DuplicateInfo, opts: ModerationOptions): Promise<ModerationDecision> {
  const signals = ruleSignals(input);
  if (dup.exact) {
    return {
      outcome: "reject",
      risk: "high",
      reasons: ["duplicate"],
      signals: [{ code: "duplicate", risk: "high", detail: "Identical content already submitted" }],
      classifier: null,
      reviewType: "automated",
    };
  }
  if (dup.near) signals.push({ code: "duplicate", risk: "medium", detail: "Very similar content already submitted" });

  let classifier: ModerationDecision["classifier"] = null;
  if (opts.classifier) {
    try {
      const result = await opts.classifier.classify(input);
      classifier = { name: opts.classifier.name, result, error: null };
      if (result.risk !== "low") {
        for (const c of result.categories) signals.push({ code: c, risk: result.risk, detail: `Classifier: ${result.rationale}`.slice(0, 300) });
        if (result.categories.length === 0) signals.push({ code: "needs_context", risk: result.risk, detail: `Classifier: ${result.rationale}`.slice(0, 300) });
      }
    } catch (error) {
      classifier = { name: opts.classifier.name, result: null, error: (error as Error).message.slice(0, 300) };
    }
  }

  const risk: Risk = signals.reduce<Risk>((r, s) => (RANK[s.risk] > RANK[r] ? s.risk : r), "low");
  const reasons = [...new Set(signals.map((s) => s.code))];
  const classifierOk = classifier !== null && classifier.error === null;
  let outcome: Outcome;
  if (risk === "high") outcome = "quarantine";
  else if (risk === "medium") outcome = "human_review";
  else if (!opts.allowAutoApprove) outcome = "human_review";
  else if (opts.requireClassifierForAutoApprove && !classifierOk) outcome = "human_review"; // fail closed
  else if (classifier?.error) outcome = "human_review";
  else outcome = "auto_approve";
  return { outcome, risk, reasons, signals, classifier, reviewType: outcome === "auto_approve" ? "automated" : "automated_and_human" };
}

export type LegalOnlyOutcome = "publish" | "family_only" | "reject" | "unavailable";

export interface LegalOnlyDecision {
  outcome: LegalOnlyOutcome;
  reasons: ReasonCode[];
  signals: Signal[];
  classifier: { name: string; result: ClassifierResult | null; error: string | null } | null;
}

/**
 * Policy 2.0 decision (Section 48). Only illegal content is refused. Sensitive content is accepted only when the
 * message is sealed (readable only with the family key). Spam signals, links and style are not grounds for refusal.
 * Exact duplicates of public messages are refused as flooding, which is abuse prevention, not content moderation.
 * Fails closed: without a working classifier the submission is not accepted.
 */
export async function moderateLegalOnly(
  input: ClassifierInput,
  dup: DuplicateInfo,
  opts: { classifier: ModerationClassifier | null; sealed: boolean },
): Promise<LegalOnlyDecision> {
  if (dup.exact && !opts.sealed) {
    return { outcome: "reject", reasons: ["duplicate"], signals: [{ code: "duplicate", risk: "high", detail: "Identical content already submitted" }], classifier: null };
  }
  const signals = ruleSignals(input).filter((s) => SENSITIVE_CODES.includes(s.code) || ILLEGAL_CODES.includes(s.code));
  if (!opts.classifier) return { outcome: "unavailable", reasons: [], signals, classifier: null };
  let result: ClassifierResult;
  try {
    result = await opts.classifier.classify(input);
  } catch (error) {
    return { outcome: "unavailable", reasons: [], signals, classifier: { name: opts.classifier.name, result: null, error: (error as Error).message.slice(0, 300) } };
  }
  const classifier = { name: opts.classifier.name, result, error: null };
  if (result.verdict === "illegal") {
    const reasons = result.categories.filter((c) => ILLEGAL_CODES.includes(c));
    return { outcome: "reject", reasons: reasons.length ? reasons : ["illegal_other"], signals, classifier };
  }
  const sensitive = [...new Set([...(result.verdict === "sensitive" ? result.categories : []), ...signals.map((s) => s.code)])].filter((c) => !ILLEGAL_CODES.includes(c));
  if (result.verdict === "sensitive" && sensitive.length === 0) sensitive.push("needs_context");
  if (sensitive.length > 0 && !opts.sealed) return { outcome: "family_only", reasons: sensitive, signals, classifier };
  return { outcome: "publish", reasons: sensitive, signals, classifier };
}

/** Deterministic classifier for tests and local development. Never use in production as the only classifier. */
export class KeywordTestClassifier implements ModerationClassifier {
  readonly name = "keyword-test-classifier";
  constructor(
    private readonly flagged: string[] = ["FLAG-FOR-REVIEW"],
    private readonly sensitive: string[] = ["TEST-SENSITIVE"],
    private readonly illegal: string[] = ["TEST-ILLEGAL"],
  ) {}
  async classify(input: ClassifierInput): Promise<ClassifierResult> {
    const has = (words: string[]) => words.find((w) => input.content.includes(w));
    const illegal = has(this.illegal);
    if (illegal) return { verdict: "illegal", risk: "high", categories: ["illegal_other"], rationale: `Contains "${illegal}"` };
    const sensitive = has(this.sensitive);
    if (sensitive) return { verdict: "sensitive", risk: "medium", categories: ["third_party_private_info"], rationale: `Contains "${sensitive}"` };
    const hit = has(this.flagged);
    return hit
      ? { verdict: "allow", risk: "medium", categories: ["needs_context"], rationale: `Contains "${hit}"` }
      : { verdict: "allow", risk: "low", categories: [], rationale: "No concerns" };
  }
}

export class FailingClassifier implements ModerationClassifier {
  readonly name = "failing-classifier";
  async classify(): Promise<ClassifierResult> {
    throw new Error("Classifier unavailable");
  }
}
