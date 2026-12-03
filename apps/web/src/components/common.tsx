import { useState, type ReactNode } from "react";
import { useI18n, type MessageKey, type Translate } from "../i18n";
import { Link } from "../router";
import { RelayError, errorText, isPublicNetwork, type VerifiedMemory } from "../relay";
import { countryName, languageName } from "../lib/countries";
import { generationsFrom } from "../lib/recipient";

export function formatDate(iso: string | null | undefined, locale: string, withTime = false): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale, withTime ? { dateStyle: "long", timeStyle: "short" } : { dateStyle: "long", timeZone: "UTC" }).format(d);
  } catch {
    return iso;
  }
}

export function formatNumber(n: number | undefined, locale: string): string {
  return n === undefined ? "" : new Intl.NumberFormat(locale).format(n);
}

export function formatBytes(n: number, locale: string): string {
  if (n < 1024) return `${formatNumber(n, locale)} B`;
  if (n < 1024 * 1024) return `${formatNumber(Math.round(n / 102.4) / 10, locale)} KiB`;
  return `${formatNumber(Math.round(n / (1024 * 102.4)) / 10, locale)} MiB`;
}

export function recipientLabel(t: Translate, type: string, year: number | null | undefined): string {
  if (type === "future_year" && typeof year === "number") return t("recipient.future_year", { year });
  if (type === "next_generation") return t("recipient.next_generation");
  if (type === "all_future_generations") return t("recipient.all_future_generations");
  return type;
}

export function generationsLabel(t: Translate, year: number): string {
  return t("recipient.generations", { n: generationsFrom(year, new Date().getUTCFullYear()) });
}

/** Looks up a translation for a protocol code ("category.x"), falling back to the raw code for unknown values. */
export function codeLabel(t: Translate, prefix: string, code: string): string {
  const key = `${prefix}.${code}` as MessageKey;
  const s = t(key);
  return s === key || s === undefined ? code : s;
}

export function authorLabel(t: Translate, identityType: string, displayName: string | null): string {
  if (identityType === "anonymous" || !displayName) return t("common.anonymous");
  return displayName;
}

export function Loading({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <p className="status-line" role="status" aria-live="polite">
      {label ?? t("common.loading")}
    </p>
  );
}

export function ErrorNotice({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const network = error instanceof TypeError || (error instanceof RelayError && error.status >= 500);
  const text = network ? t("common.networkError") : t("common.error", { message: errorText(error) });
  return (
    <div className="notice notice-error" role="alert">
      <p>{text}</p>
      {onRetry && (
        <button type="button" className="button button-secondary" onClick={onRetry}>
          {t("common.retry")}
        </button>
      )}
    </div>
  );
}

export function NetworkNotice({ network }: { network: string }) {
  const { t } = useI18n();
  return <p className={`notice ${isPublicNetwork(network) ? "notice-quiet" : "notice-warning"}`}>{t(isPublicNetwork(network) ? "net.public" : "net.test", { network })}</p>;
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="button button-small button-secondary no-print"
      onClick={() => {
        navigator.clipboard?.writeText(value).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          },
          () => undefined,
        );
      }}
    >
      <span aria-live="polite">{copied ? t("common.copied") : (label ?? t("common.copy"))}</span>
    </button>
  );
}

export function Field({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="field-row">
      <dt>{label}</dt>
      <dd className={mono ? "mono break" : undefined}>{value}</dd>
    </div>
  );
}

/** A verified memory. Content is rendered as text only. */
export function MemoryCard({ m }: { m: VerifiedMemory }) {
  const { t, locale } = useI18n();
  const b = m.event.body;
  const excerpt = b.content.length > 420 ? `${Array.from(b.content).slice(0, 400).join("")}…` : b.content;
  return (
    <article className="message-card">
      <header className="message-card-meta">
        <span>{recipientLabel(t, b.recipient.type, b.recipient.year)}</span>
        <span aria-hidden="true">·</span>
        <span>{codeLabel(t, "category", b.category)}</span>
      </header>
      <p className="message-text" dir="auto" lang={b.language}>
        {excerpt}
      </p>
      <footer className="message-card-meta">
        <span dir="auto">{t("card.by", { name: authorLabel(t, b.identity_type, b.display_name) })}</span>
        <span aria-hidden="true">·</span>
        <span>{languageName(b.language, locale)}</span>
        {b.origin?.country && (
          <>
            <span aria-hidden="true">·</span>
            <span>{countryName(b.origin.country, locale)}</span>
          </>
        )}
        <span aria-hidden="true">·</span>
        <span>{t("card.written", { date: formatDate(m.event.created_at, locale) })}</span>
      </footer>
      <Link className="message-card-link" href={`/m/${m.id}`}>
        {t("card.read")}
        <span className="visually-hidden"> {m.id.slice(0, 12)}</span>
      </Link>
    </article>
  );
}
