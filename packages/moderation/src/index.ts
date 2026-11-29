/**
 * Pre-publication moderation (Specification Sections 14 and 37).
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
  | "needs_context";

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
  risk: Risk;
  categories: ReasonCode[];
  rationale: string;
}

/** Provider-agnostic AI classifier (Section 14.3). */
export interface ModerationClassifier {
  readonly name: string;
  classify(input: ClassifierInput): Promise<ClassifierResult>;
}

export function classifierInputFromPayload(p: MessagePayload): ClassifierInput {
  return {
    content: p.content,
    contextNote: p.context_note,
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

/** Deterministic classifier for tests and local development. Never use in production as the only classifier. */
export class KeywordTestClassifier implements ModerationClassifier {
  readonly name = "keyword-test-classifier";
  constructor(private readonly flagged: string[] = ["FLAG-FOR-REVIEW"]) {}
  async classify(input: ClassifierInput): Promise<ClassifierResult> {
    const hit = this.flagged.find((w) => input.content.includes(w));
    return hit ? { risk: "medium", categories: ["needs_context"], rationale: `Contains "${hit}"` } : { risk: "low", categories: [], rationale: "No concerns" };
  }
}

export class FailingClassifier implements ModerationClassifier {
  readonly name = "failing-classifier";
  async classify(): Promise<ClassifierResult> {
    throw new Error("Classifier unavailable");
  }
}
