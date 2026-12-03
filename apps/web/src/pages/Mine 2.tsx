import { useEffect, useState } from "react";
import { useI18n, type MessageKey } from "../i18n";
import { Link } from "../router";
import { submitEvent } from "../relay";
import { WITHDRAWAL_WINDOW_HOURS, isHeld, loadPending, removePending, updatePending, type PendingMemory } from "../lib/pending";
import { download } from "../lib/keyfile";
import { formatDate } from "../components/common";

const KNOWN_ERRORS = ["difficulty_too_low", "created_in_future", "illegal_content", "sensitive_content", "moderation_unavailable", "rate_limited", "network_mismatch", "network"];

export default function Mine() {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<PendingMemory[]>(loadPending);
  const [busy, setBusy] = useState<string | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  const refresh = () => setItems(loadPending());

  const publish = async (p: PendingMemory) => {
    if (isHeld(p) && !window.confirm(t("mine.publishNowConfirm"))) return;
    setBusy(p.id);
    const r = await submitEvent(p.signed);
    const at = new Date().toISOString();
    if (r.ok) updatePending(p.id, { state: "published", result: { status: r.status, code: r.code, message: "", at } });
    else if (r.code === "network" || r.status === 0 || r.status === 503 || r.status === 429) updatePending(p.id, { result: { status: r.status, code: r.code, message: r.message, at } });
    else updatePending(p.id, { state: "refused", result: { status: r.status, code: r.code, message: r.message, at } });
    setBusy(null);
    refresh();
  };

  const explain = (code: string, message: string) => (KNOWN_ERRORS.includes(code) ? t(`error.${code}` as MessageKey) : message);

  return (
    <section className="page narrow">
      <h1>{t("mine.title")}</h1>
      <p className="lead">{t("mine.lead", { hours: WITHDRAWAL_WINDOW_HOURS })}</p>
      <p className="muted small">{t("mine.storageNote")}</p>
      {items.length === 0 && (
        <p>
          {t("mine.empty")} <Link href="/write">{t("home.ctaWrite")}</Link>
        </p>
      )}
      {items.map((p) => {
        const held = isHeld(p);
        const b = p.signed.event.body as { content: string; language: string };
        return (
          <article key={p.id} className="message-card">
            <header className="message-card-meta">
              <strong>
                {p.state === "published" ? t("mine.published") : p.state === "refused" ? t("mine.refused", { message: explain(p.result?.code ?? "", p.result?.message ?? "") }) : held ? t("mine.held", { date: formatDate(p.hold_until, locale, true) }) : t("mine.ready")}
              </strong>
            </header>
            <p className="message-text" dir="auto" lang={b.language}>
              {b.content.length > 300 ? `${Array.from(b.content).slice(0, 280).join("")}…` : b.content}
            </p>
            {p.state === "held" && p.result && (
              <p className="notice notice-warning" role="status">
                {explain(p.result.code, p.result.message)}
              </p>
            )}
            <p className="button-row">
              {p.state === "held" && (
                <button type="button" className={held ? "button button-secondary" : "button button-primary"} disabled={busy === p.id} onClick={() => publish(p)}>
                  {held ? t("mine.publishNow") : t("mine.publish")}
                </button>
              )}
              {p.state === "published" && (
                <Link className="button button-secondary" href={`/m/${p.id}`}>
                  {t("mine.view")}
                </Link>
              )}
              <button type="button" className="button button-secondary" onClick={() => download(`humanity-memory-${p.id.slice(0, 12)}.json`, JSON.stringify(p.signed, null, 2) + "\n")}>
                {t("mine.downloadEvent")}
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => {
                  if (!window.confirm(t("mine.deleteConfirm"))) return;
                  removePending(p.id);
                  refresh();
                }}
              >
                {t("common.delete")}
              </button>
            </p>
          </article>
        );
      })}
    </section>
  );
}
