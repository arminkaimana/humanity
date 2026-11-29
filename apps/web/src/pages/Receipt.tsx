import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError, type ReceiptStatus } from "@humanity/sdk";
import { client } from "../api";
import { useI18n } from "../i18n";
import { Link, navigate, useLocation } from "../router";
import { parseReceiptFragment, receiptFragment } from "../lib/receiptLink";
import { ErrorNotice, Field, Loading, codeLabel, formatDate } from "../components/common";
import { RECEIPT_SESSION_KEY } from "./Submitted";

function rememberedFragment(): string {
  try {
    return sessionStorage.getItem(RECEIPT_SESSION_KEY) ?? "";
  } catch {
    return "";
  }
}

export default function Receipt() {
  const { t, locale } = useI18n();
  const loc = useLocation();
  const creds = parseReceiptFragment(loc.hash) ?? parseReceiptFragment(rememberedFragment());
  const [status, setStatus] = useState<ReceiptStatus | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"withdraw" | "appeal" | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [manualId, setManualId] = useState("");
  const [manualSecret, setManualSecret] = useState("");

  const refresh = useCallback(() => {
    if (!creds) return;
    setBusy(true);
    setError(null);
    client
      .receipt(creds.id, creds.secret)
      .then(setStatus, setError)
      .finally(() => setBusy(false));
  }, [creds?.id, creds?.secret]);

  useEffect(refresh, [refresh]);

  const act = async (kind: "withdraw" | "appeal") => {
    if (!creds) return;
    setBusy(true);
    setError(null);
    try {
      const s = kind === "withdraw" ? await client.withdraw(creds.id, creds.secret) : await client.appeal(creds.id, creds.secret);
      setStatus(s);
      setDone(kind === "withdraw" ? t("receipt.withdrawn") : t("receipt.appealed"));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const openManual = (e: FormEvent) => {
    e.preventDefault();
    const frag = receiptFragment(manualId.trim().toLowerCase(), manualSecret.trim());
    if (parseReceiptFragment(frag)) navigate(`/receipt${frag}`, { replace: true });
  };

  if (!creds) {
    return (
      <section className="page narrow">
        <h1>{t("receipt.title")}</h1>
        <p>{t("receipt.missing")}</p>
        <form className="form" onSubmit={openManual}>
          <div className="field">
            <label htmlFor="r-id">{t("receipt.id")}</label>
            <input id="r-id" type="text" autoComplete="off" spellCheck={false} value={manualId} onChange={(e) => setManualId(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="r-secret">{t("receipt.secret")}</label>
            <input id="r-secret" type="password" autoComplete="off" spellCheck={false} value={manualSecret} onChange={(e) => setManualSecret(e.target.value)} />
          </div>
          <button type="submit" className="button button-primary">
            {t("receipt.open")}
          </button>
        </form>
      </section>
    );
  }

  const notFound = error instanceof ApiError && error.status === 404;

  return (
    <section className="page narrow">
      <h1>{t("receipt.title")}</h1>
      <div aria-live="polite">
        {busy && !status && <Loading />}
        {done && <p className="notice notice-ok">{done}</p>}
      </div>
      {notFound ? <p className="notice notice-error" role="alert">{t("receipt.notFound")}</p> : error !== null && <ErrorNotice error={error} onRetry={refresh} />}
      {status && (
        <>
          <dl className="details">
            <Field label={t("receipt.id")} value={status.receipt_id} mono />
            <Field label={t("receipt.status")} value={<strong>{codeLabel(t, "state", status.state)}</strong>} />
            <Field label={t("done.receipt.messageId")} value={status.message_id} mono />
            {status.block_height !== null && <Field label={t("msg.block")} value={t("receipt.block", { height: status.block_height })} />}
          </dl>
          <p>{codeLabel(t, "stateNote", status.state)}</p>
          {locale !== "en" && status.note && <p className="muted small">{t("receipt.serverNote", { note: status.note })}</p>}
          {status.withdrawal_ends_at && status.can_withdraw && <p>{t("receipt.windowUntil", { date: formatDate(status.withdrawal_ends_at, locale, true) })}</p>}
          {status.rejection_reason && (
            <p>
              {t("receipt.reason", { code: status.rejection_reason })} — {codeLabel(t, "reason", status.rejection_reason)}
            </p>
          )}
          {status.state === "published" && (
            <p>
              <Link href={`/message/${status.message_id}`}>{t("receipt.messageLink")}</Link>
            </p>
          )}

          <div className="button-row">
            <button type="button" className="button button-secondary" onClick={refresh} disabled={busy}>
              {t("receipt.refresh")}
            </button>
            {status.can_withdraw && confirm !== "withdraw" && (
              <button type="button" className="button button-danger" onClick={() => setConfirm("withdraw")} disabled={busy}>
                {t("receipt.withdraw")}
              </button>
            )}
            {status.can_appeal && confirm !== "appeal" && (
              <button type="button" className="button button-secondary" onClick={() => setConfirm("appeal")} disabled={busy}>
                {t("receipt.appeal")}
              </button>
            )}
          </div>

          {confirm && (
            <div className="notice notice-warning confirm" role="alertdialog" aria-labelledby="confirm-text">
              <p id="confirm-text">{confirm === "withdraw" ? t("receipt.withdrawConfirm") : t("receipt.appealConfirm")}</p>
              <div className="button-row">
                <button type="button" className={confirm === "withdraw" ? "button button-danger" : "button button-primary"} onClick={() => act(confirm)} disabled={busy} autoFocus>
                  {confirm === "withdraw" ? t("receipt.withdrawYes") : t("receipt.appealYes")}
                </button>
                <button type="button" className="button button-secondary" onClick={() => setConfirm(null)}>
                  {t("common.cancel")}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
