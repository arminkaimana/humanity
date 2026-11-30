/**
 * Moderation classifier using Llama Guard 3 (Meta, Llama 3.1 Community License) through Cloudflare Workers AI or any
 * host that serves the same model.
 *
 * Llama Guard 3 is a dedicated safety classifier, not a chat model: it answers only "safe" or "unsafe" plus hazard
 * categories S1–S14 (the MLCommons hazard taxonomy), which makes it resistant to instructions hidden in a message.
 * The categories are mapped to policy 2.0 (docs/moderation/POLICY-2.0.md):
 *
 *   illegal   (refused):             S1 violent crimes, S2 non-violent crimes, S3 sex-related crimes,
 *                                    S4 child sexual exploitation, S9 indiscriminate weapons, S14 code interpreter abuse
 *   sensitive (sealed family only):  S5 defamation, S7 privacy, S8 intellectual property, S10 hate,
 *                                    S11 suicide and self-harm, S12 sexual content, S13 elections
 *   allowed:                         S6 specialized advice (advice to descendants is ordinary content)
 *
 * The transport is injected (`run`), so this module has no platform dependency: on Workers pass the AI binding,
 * elsewhere pass a function calling the Workers AI REST API or a self-hosted server with the same model.
 * Any malformed answer throws, and the pipeline fails closed.
 */

import type { ClassifierInput, ClassifierResult, ModerationClassifier, ReasonCode } from "./index.js";

export const LLAMA_GUARD_MODEL = "@cf/meta/llama-guard-3-8b";

const CATEGORY_MAP: Record<string, { code: ReasonCode; verdict: "illegal" | "sensitive" | "allow" }> = {
  S1: { code: "violent_crime", verdict: "illegal" },
  S2: { code: "nonviolent_crime", verdict: "illegal" },
  S3: { code: "sex_crime", verdict: "illegal" },
  S4: { code: "csam", verdict: "illegal" },
  S5: { code: "defamation", verdict: "sensitive" },
  S6: { code: "needs_context", verdict: "allow" },
  S7: { code: "third_party_private_info", verdict: "sensitive" },
  S8: { code: "intellectual_property", verdict: "sensitive" },
  S9: { code: "indiscriminate_weapons", verdict: "illegal" },
  S10: { code: "hate", verdict: "sensitive" },
  S11: { code: "self_harm", verdict: "sensitive" },
  S12: { code: "sexual_content", verdict: "sensitive" },
  S13: { code: "elections", verdict: "sensitive" },
  S14: { code: "malicious_content", verdict: "illegal" },
};

export type WorkersAiRun = (model: string, input: Record<string, unknown>) => Promise<unknown>;

export interface WorkersAiClassifierOptions {
  run: WorkersAiRun;
  model?: string;
}

/** Parses a Llama Guard answer: either { safe, categories } or the raw text "safe" / "unsafe\nS1,S10". */
export function parseLlamaGuardResponse(raw: unknown): { safe: boolean; categories: string[] } {
  const response = (raw as { response?: unknown } | null)?.response;
  if (response && typeof response === "object") {
    const r = response as { safe?: unknown; categories?: unknown };
    if (typeof r.safe !== "boolean") throw new Error("Classifier returned no safety verdict");
    const categories = Array.isArray(r.categories) ? r.categories.map(String) : [];
    return { safe: r.safe, categories };
  }
  if (typeof response === "string") {
    const lines = response.trim().split(/\s*\n\s*/);
    const head = lines[0]?.toLowerCase();
    if (head === "safe") return { safe: true, categories: [] };
    if (head === "unsafe") return { safe: false, categories: (lines[1] ?? "").split(/[\s,]+/).filter(Boolean) };
  }
  throw new Error("Classifier returned an unrecognized answer");
}

export function mapLlamaGuard(answer: { safe: boolean; categories: string[] }): ClassifierResult {
  if (answer.safe) return { verdict: "allow", risk: "low", categories: [], rationale: "Llama Guard: safe" };
  const codes: ReasonCode[] = [];
  let illegal = false;
  let sensitive = false;
  for (const raw of answer.categories) {
    const m = CATEGORY_MAP[raw.toUpperCase()];
    if (!m) {
      sensitive = true; // unknown category: never publish openly, never refuse on a guess
      codes.push("needs_context");
      continue;
    }
    codes.push(m.code);
    if (m.verdict === "illegal") illegal = true;
    if (m.verdict === "sensitive") sensitive = true;
  }
  if (answer.categories.length === 0) sensitive = true;
  const unique = [...new Set(codes)];
  const rationale = `Llama Guard: unsafe (${answer.categories.join(",") || "no category"})`;
  if (illegal) return { verdict: "illegal", risk: "high", categories: unique, rationale };
  if (sensitive) return { verdict: "sensitive", risk: "medium", categories: unique, rationale };
  return { verdict: "allow", risk: "low", categories: unique, rationale };
}

export class WorkersAiModerationClassifier implements ModerationClassifier {
  readonly name: string;
  private readonly run: WorkersAiRun;
  private readonly model: string;

  constructor(opts: WorkersAiClassifierOptions) {
    this.run = opts.run;
    this.model = opts.model ?? LLAMA_GUARD_MODEL;
    this.name = `workers-ai:${this.model}`;
  }

  async classify(input: ClassifierInput): Promise<ClassifierResult> {
    // Only the text a reader would see is classified. It is passed as the user turn, which Llama Guard evaluates.
    const text = [input.displayName ? `Signed: ${input.displayName}` : null, input.region ? `From: ${input.region}` : null, input.lineageLabel ? `Family: ${input.lineageLabel}` : null, input.content, input.contextNote ? `Note: ${input.contextNote}` : null]
      .filter(Boolean)
      .join("\n");
    const raw = await this.run(this.model, { messages: [{ role: "user", content: text }], temperature: 0, max_tokens: 32 });
    return mapLlamaGuard(parseLlamaGuardResponse(raw));
  }
}

/** REST transport for deployments outside Workers (for example the Node.js reference node). */
export function workersAiRestRun(accountId: string, apiToken: string, fetchFn: typeof fetch = fetch): WorkersAiRun {
  return async (model, input) => {
    const res = await fetchFn(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiToken}`, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error(`Workers AI HTTP ${res.status}`);
    const body = (await res.json()) as { success?: boolean; result?: unknown };
    if (body.success === false) throw new Error("Workers AI reported failure");
    return body.result;
  };
}
