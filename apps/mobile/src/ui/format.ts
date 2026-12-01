export function formatDate(iso: string, locale: string, withTime = true): string {
  try {
    return new Intl.DateTimeFormat(locale, withTime ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** A 30-character code on two lines of three groups, so that narrow screens never break it inside a group. */
export function codeLines(formatted: string): string {
  const groups = formatted.split("-");
  return groups.length === 6 ? `${groups.slice(0, 3).join("-")}\n${groups.slice(3).join("-")}` : formatted;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function formatMb(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB` : `${mb} MB`;
}

/** Native names of the languages the writing form offers (Hermes has no Intl.DisplayNames). */
const NATIVE_NAMES: Record<string, string> = {
  en: "English", es: "Español", ru: "Русский", zh: "中文", hi: "हिन्दी", ar: "العربية", fr: "Français", pt: "Português", bn: "বাংলা", de: "Deutsch", ja: "日本語",
  uk: "Українська", it: "Italiano", tr: "Türkçe", ko: "한국어", fa: "فارسی", pl: "Polski", nl: "Nederlands", id: "Bahasa Indonesia", sw: "Kiswahili", he: "עברית",
};

export function languageName(tag: string, locale: string): string {
  if (NATIVE_NAMES[tag]) return NATIVE_NAMES[tag];
  try {
    const DN = (Intl as unknown as { DisplayNames?: new (l: string[], o: { type: string }) => { of(code: string): string | undefined } }).DisplayNames;
    if (DN) return new DN([locale], { type: "language" }).of(tag) ?? tag;
  } catch {
    /* fall through */
  }
  return tag;
}
