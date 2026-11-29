import { useState, type FormEvent } from "react";
import { keyPairFromSecret, type KeyPair } from "@humanity/sdk";
import { client } from "../api";
import { useI18n } from "../i18n";
import { ErrorNotice, Loading, codeLabel, formatDate } from "../components/common";

/** Reason codes of docs/moderation/POLICY-1.0.md Section 4. */
const REASONS = [
  "csam",
  "doxxing",
  "third_party_private_info",
  "credible_threat",
  "incitement",
  "malicious_content",
  "fraud",
  "spam",
  "serious_harm_instructions",
  "confidential_records",
  "illegal_other",
] as const;

interface QueueItem {
  receipt_id: string;
  message_id: string;
  state: string;
  risk: string | null;
  risk_reasons: string[];
  appeal: boolean;
  created_at: string;
  payload: unknown;
}

function text(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function Item({ item, admin, onDecided }: { item: QueueItem; admin: KeyPair; onDecided: () => void }) {
  const { t, locale } = useI18n();
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const p = (item.payload && typeof item.payload === "object" ? item.payload : {}) as Record<string, unknown>;
  const author = (p.author ?? {}) as Record<string, unknown>;

  const decide = async (decision: "approve" | "reject") => {
    if (decision === "reject" && !reason) return;
    setBusy(true);
    setError(null);
    try {
      await client.admin(admin, "POST", "/v1/admin/moderation/decisions", {
        receipt_id: item.receipt_id,
        decision,
        ...(decision === "reject" ? { reason_code: reason } : {}),
        ...(note.trim() ? { note: note.trim().slice(0, 1000) } : {}),
      });
      onDecided();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="queue-item">
      <header className="message-card-meta">
        <span>{t("admin.state", { state: item.state })}</span>
        {item.risk && <span>{t("admin.risk", { risk: `${item.risk}${item.risk_reasons.length ? ` (${item.risk_reasons.join(", ")})` : ""}` })}</span>}
        <span>{formatDate(item.created_at, locale, true)}</span>
        <span className="mono">{item.receipt_id}</span>
      </header>
      {item.appeal && <p className="notice notice-warning">{t("admin.appeal")}</p>}
      <p className="message-text" dir="auto" lang={text(p.language) || undefined}>
        {text(p.content)}
      </p>
      {text(p.context_note) && (
        <p className="message-text muted" dir="auto">
          {text(p.context_note)}
        </p>
      )}
      <p className="small muted" dir="auto">
        {text(author.display_name) || t("common.anonymous")} · {text(p.language)} · {text(p.category)} · {text((p.origin as Record<string, unknown> | undefined)?.region)}
      </p>
      <div className="form inline-form">
        <div className="field">
          <label htmlFor={`r-${item.receipt_id}`}>{t("admin.reason")}</label>
          <select id={`r-${item.receipt_id}`} value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">—</option>
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {r} — {codeLabel(t, "reason", r)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`n-${item.receipt_id}`}>{t("admin.note")}</label>
          <input id={`n-${item.receipt_id}`} type="text" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="button-row">
          <button type="button" className="button button-primary" disabled={busy} onClick={() => decide("approve")}>
            {t("admin.approve")}
          </button>
          <button type="button" className="button button-danger" disabled={busy || !reason} onClick={() => decide("reject")}>
            {t("admin.reject")}
          </button>
        </div>
      </div>
      {error !== null && <ErrorNotice error={error} />}
    </article>
  );
}

export default function Admin() {
  const { t } = useI18n();
  const [secret, setSecret] = useState("");
  const [admin, setAdmin] = useState<KeyPair | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async (kp: KeyPair) => {
    setLoading(true);
    setError(null);
    try {
      setQueue(await client.admin<QueueItem[]>(kp, "GET", "/v1/admin/moderation/queue?limit=50"));
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };

  const signIn = (e: FormEvent) => {
    e.preventDefault();
    try {
      const kp = keyPairFromSecret(secret.trim());
      setSecret("");
      setInvalid(false);
      setAdmin(kp);
      void load(kp);
    } catch {
      setInvalid(true);
    }
  };

  return (
    <section className="page narrow">
      <h1>{t("admin.title")}</h1>
      <p>{t("admin.intro")}</p>
      <p className="muted small">{t("admin.policy")}</p>
      {!admin ? (
        <form className="form" onSubmit={signIn} autoComplete="off">
          <div className="field">
            <label htmlFor="adm-key">{t("admin.key")}</label>
            <input id="adm-key" type="password" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} aria-invalid={invalid || undefined} aria-describedby={invalid ? "adm-key-err" : undefined} />
            {invalid && (
              <p id="adm-key-err" className="field-error">
                {t("admin.invalidKey")}
              </p>
            )}
          </div>
          <button type="submit" className="button button-primary">
            {t("admin.load")}
          </button>
        </form>
      ) : (
        <>
          <p className="mono break small">{t("admin.keyId", { id: admin.keyId })}</p>
          <div className="button-row">
            <button type="button" className="button button-secondary" onClick={() => load(admin)} disabled={loading}>
              {t("admin.load")}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setAdmin(null);
                setQueue(null);
              }}
            >
              {t("admin.forget")}
            </button>
          </div>
          <div aria-live="polite">
            {loading && <Loading />}
            {notice && <p className="notice notice-ok">{notice}</p>}
          </div>
          {error !== null && <ErrorNotice error={error} />}
          {queue && queue.length === 0 && <p className="empty">{t("admin.empty")}</p>}
          {queue?.map((item) => (
            <Item
              key={item.receipt_id}
              item={item}
              admin={admin}
              onDecided={() => {
                setNotice(t("admin.decided"));
                setQueue((q) => q?.filter((i) => i.receipt_id !== item.receipt_id) ?? null);
              }}
            />
          ))}
        </>
      )}
    </section>
  );
}
