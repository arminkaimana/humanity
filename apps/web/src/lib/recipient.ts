/** Recipient presets of the submission form (Specification Section 5.4) mapped to the protocol recipient field. */

export const RECIPIENT_YEAR_PRESETS = [2050, 2100, 2200, 2500, 3000] as const;
export const MAX_RECIPIENT_YEAR = 99999;
export const GENERATION_YEARS = 25;

export type RecipientPreset = "next_generation" | `${(typeof RECIPIENT_YEAR_PRESETS)[number]}` | "custom" | "all_future_generations";

export type Recipient = { type: "next_generation"; year: null } | { type: "all_future_generations"; year: null } | { type: "future_year"; year: number };

export type RecipientResult = { ok: true; recipient: Recipient } | { ok: false; error: "year_required" | "year_invalid" | "year_not_future" | "year_too_large" };

/** Presets still in the future for the given current year (a preset year must be after the creation year). */
export function availablePresets(currentYear: number): RecipientPreset[] {
  return [
    "next_generation",
    ...RECIPIENT_YEAR_PRESETS.filter((y) => y > currentYear).map((y) => String(y) as RecipientPreset),
    "custom",
    "all_future_generations",
  ];
}

export function recipientFromPreset(preset: RecipientPreset, customYear: string | number | null | undefined, currentYear: number): RecipientResult {
  if (preset === "next_generation" || preset === "all_future_generations") return { ok: true, recipient: { type: preset, year: null } };
  let year: number;
  if (preset === "custom") {
    const raw = typeof customYear === "number" ? String(customYear) : (customYear ?? "").trim();
    if (raw === "") return { ok: false, error: "year_required" };
    if (!/^\d{1,6}$/.test(raw)) return { ok: false, error: "year_invalid" };
    year = Number(raw);
  } else {
    year = Number(preset);
  }
  if (!Number.isSafeInteger(year)) return { ok: false, error: "year_invalid" };
  if (year > MAX_RECIPIENT_YEAR) return { ok: false, error: "year_too_large" };
  if (year <= currentYear) return { ok: false, error: "year_not_future" };
  return { ok: true, recipient: { type: "future_year", year } };
}

/** Approximate number of generations between now and a year, at 25 years per generation (at least 1). */
export function generationsFrom(year: number, currentYear: number): number {
  return Math.max(1, Math.round((year - currentYear) / GENERATION_YEARS));
}
