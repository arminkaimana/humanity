/** Minimal typed i18n: English is bundled; other locales load on demand. Sets lang and dir on <html>. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { en, type MessageKey, type Messages } from "./en";
import { directionOf } from "../lib/text";

export const LOCALES = ["en", "ru", "es"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", ru: "Русский", es: "Español" };

const loaders: Record<Locale, () => Promise<Messages>> = {
  en: async () => en,
  ru: async () => (await import("./ru")).ru,
  es: async () => (await import("./es")).es,
};

const STORAGE_KEY = "humanity.locale";

export function format(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && (LOCALES as readonly string[]).includes(saved)) return saved as Locale;
  } catch {
    /* storage unavailable */
  }
  for (const lang of navigator.languages ?? [navigator.language]) {
    const base = lang.toLowerCase().split("-")[0];
    if ((LOCALES as readonly string[]).includes(base!)) return base as Locale;
  }
  return "en";
}

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

interface I18nValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: Translate;
  /** English strings, for bilingual printed sheets. */
  tEn: Translate;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [messages, setMessages] = useState<Messages>(en);

  useEffect(() => {
    let cancelled = false;
    loaders[locale]().then((m) => {
      if (!cancelled) setMessages(m);
    });
    document.documentElement.lang = locale;
    document.documentElement.dir = directionOf(locale);
    return () => {
      cancelled = true;
    };
  }, [locale]);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const value = useMemo<I18nValue>(
    () => ({
      locale,
      setLocale,
      t: (key, vars) => {
        const s = messages[key] ?? en[key];
        return s === undefined ? key : format(s, vars);
      },
      tEn: (key, vars) => (en[key] === undefined ? key : format(en[key], vars)),
    }),
    [locale, messages, setLocale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(I18nContext);
  if (!v) throw new Error("useI18n outside I18nProvider");
  return v;
}

export type { MessageKey };
