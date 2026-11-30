import { useState, type ReactNode } from "react";
import type { MessageSummary } from "@humanity/sdk";
import { useI18n, type MessageKey, type Translate } from "../i18n";
import { Link } from "../router";
import { errorMessage, isNetworkFailure } from "../api";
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
  const text = isNetworkFailure(error) ? t("common.networkError") : t("common.error", { message: errorMessage(error) });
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

/** A published message summary. Content is rendered as text only. */
export type CardMessage = MessageSummary & { opened?: "ok" | "failed" };

export function MessageCard({ m }: { m: CardMessage }) {
  const { t, locale } = useI18n();
  const excerpt = m.content && m.content.length > 420 ? `${Array.from(m.content).slice(0, 400).join("")}…` : m.content;
  return (
    <article className="message-card">
      <header className="message-card-meta">
        <span>{recipientLabel(t, m.recipient_type, m.recipient_year)}</span>
        <span aria-hidden="true">·</span>
        <span>{codeLabel(t, "category", m.category)}</span>
      </header>
      {m.sealed && (
        <p className="message-sealed small">{t(m.opened === "ok" ? "card.sealedOpened" : m.opened === "failed" ? "card.sealedFailed" : "card.sealed")}</p>
      )}
      {m.content !== null ? (
        <p className="message-text" dir="auto" lang={m.language}>
          {excerpt}
        </p>
      ) : m.sealed ? null : (
        <p className="message-unavailable">{m.suppressed ? t("card.suppressed", { scope: m.suppressed }) : t("msg.unavailable")}</p>
      )}
      <footer className="message-card-meta">
        <span dir="auto">{t("card.by", { name: authorLabel(t, m.identity_type, m.display_name) })}</span>
        <span aria-hidden="true">·</span>
        <span>{languageName(m.language, locale)}</span>
        {m.country && (
          <>
            <span aria-hidden="true">·</span>
            <span>{countryName(m.country, locale)}</span>
          </>
        )}
        <span aria-hidden="true">·</span>
        <span>{t("card.recorded", { date: formatDate(m.created_at, locale) })}</span>
      </footer>
      <Link className="message-card-link" href={`/message/${m.message_id}`}>
        {t("card.read")}
        <span className="visually-hidden"> {m.message_id.slice(0, 12)}</span>
      </Link>
    </article>
  );
}

export function MessageList({ items }: { items: CardMessage[] }) {
  return (
    <ul className="message-list">
      {items.map((m) => (
        <li key={m.message_id}>
          <MessageCard m={m} />
        </li>
      ))}
    </ul>
  );
}

export function downloadJson(filename: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
