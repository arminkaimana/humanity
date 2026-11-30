import { useState, type FormEvent } from "react";
import { ApiError, keyIdOf, verifyMessageCertificate, type CertificateVerification, type MessageCertificate } from "@humanity/sdk";
import { client, config, loadNetwork } from "../api";
import { useI18n } from "../i18n";
import { useLoad } from "../lib/useLoad";
import { countryName, languageName } from "../lib/countries";
import { groupHex } from "../lib/text";
import { ErrorNotice, Field, Loading, authorLabel, codeLabel, downloadJson, formatDate, generationsLabel, recipientLabel } from "../components/common";
import { CheckList } from "../components/CheckList";

const REPORT_REASONS = [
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

function ReportForm({ messageId }: { messageId: string }) {
  const { t } = useI18n();
  const [reason, setReason] = useState<string>("");
  const [details, setDetails] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!reason) return;
    setState("sending");
    setError(null);
    try {
      await client.report(messageId, reason, details.slice(0, 2000));
      setState("sent");
    } catch (err) {
      setError(err);
      setState("idle");
    }
  };
  return (
    <details className="report">
      <summary>{t("report.title")}</summary>
      <p className="hint">{t("report.intro")}</p>
      {state === "sent" ? (
        <p role="status" className="notice notice-ok">
          {t("report.sent")}
        </p>
      ) : (
        <form className="form" onSubmit={submit}>
          <div className="field">
            <label htmlFor="rp-reason">{t("report.reason")}</label>
            <select id="rp-reason" required value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">—</option>
              {REPORT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {codeLabel(t, "reason", r)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="rp-details">
              {t("report.details")} <span className="muted">{t("common.optional")}</span>
            </label>
            <textarea id="rp-details" rows={3} maxLength={2000} dir="auto" value={details} onChange={(e) => setDetails(e.target.value)} />
          </div>
          {error !== null && <ErrorNotice error={error} />}
          <button type="submit" className="button button-secondary" disabled={!reason || state === "sending"}>
            {t("report.submit")}
          </button>
        </form>
      )}
    </details>
  );
}

export default function Message({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const valid = /^[0-9a-f]{64}$/.test(id);
  const data = useLoad(() => (valid ? client.message(id) : Promise.reject(new ApiError(400, "bad_id", "Invalid message identifier"))), [id]);
  const payload = data.state === "ok" ? data.value.entry?.payload : undefined;
  const authorKeyId = payload?.author_key ? keyIdOf(payload.author_key.public_key) : null;
  const authorCount = useLoad(
    () => (authorKeyId ? client.authorMessages(authorKeyId).then((p) => (p.next_cursor ? `${p.items.length}+` : String(p.items.length))) : Promise.resolve("")),
    [authorKeyId],
  );
  const [verify, setVerify] = useState<{ state: "idle" } | { state: "running" } | { state: "done"; result: CertificateVerification; trusted: string; pinned: boolean } | { state: "error"; error: unknown }>({ state: "idle" });
  const [cert, setCert] = useState<MessageCertificate | null>(null);

  const getCert = async (): Promise<MessageCertificate> => {
    if (cert) return cert;
    const c = await client.certificate(id);
    setCert(c);
    return c;
  };

  const runVerify = async () => {
    setVerify({ state: "running" });
    try {
      const [c, net] = await Promise.all([getCert(), config.pinnedGenesisHash ? Promise.resolve(null) : loadNetwork()]);
      const trusted = config.pinnedGenesisHash ?? net!.genesisHash;
      setVerify({ state: "done", result: verifyMessageCertificate(c, trusted), trusted, pinned: config.pinnedGenesisHash !== null });
    } catch (e) {
      setVerify({ state: "error", error: e });
    }
  };

  const download = async () => {
    try {
      downloadJson(`humanity-certificate-${id.slice(0, 16)}.json`, await getCert());
    } catch (e) {
      setVerify({ state: "error", error: e });
    }
  };

  if (data.state === "loading") return <section className="page narrow"><Loading /></section>;
  if (data.state === "error") {
    const nf = data.error instanceof ApiError && (data.error.status === 404 || data.error.status === 400);
    return (
      <section className="page narrow">
        <h1>{t("msg.title")}</h1>
        {nf ? <p className="notice">{t("msg.notFound")}</p> : <ErrorNotice error={data.error} onRetry={data.reload} />}
      </section>
    );
  }
  const m = data.value;
  const p = payload;

  return (
    <article className="page narrow message-page">
      <h1 className="visually-hidden">{t("msg.title")}</h1>
      {p ? (
        <>
          <p className="message-recipient">
            {recipientLabel(t, p.recipient.type, p.recipient.year)}
            {p.recipient.type === "future_year" && p.recipient.year !== null && <span className="muted"> — {generationsLabel(t, p.recipient.year)}</span>}
          </p>
          <section aria-labelledby="original-text">
            <h2 id="original-text" className="visually-hidden">
              {t("msg.originalText")}
            </h2>
            {p.sealed ? (
              <p className="notice message-sealed">{t("card.sealed")}</p>
            ) : (
              <blockquote className="message-full" dir="auto" lang={p.language}>
                {p.content}
              </blockquote>
            )}
            <p className="muted small">{t("msg.translationNote")}</p>
          </section>
          {p.context_note && (
            <section className="context-note">
              <h2 className="h4">{t("msg.note")}</h2>
              <p className="message-text" dir="auto" lang={p.language}>
                {p.context_note}
              </p>
            </section>
          )}
          <dl className="details">
            <Field label={t("msg.author")} value={<span dir="auto">{authorLabel(t, p.author.identity_type, p.author.display_name)}</span>} />
            <Field label={t("msg.language")} value={`${languageName(p.language, locale)} (${p.language})`} />
            <Field label={t("msg.recorded")} value={formatDate(p.created_at, locale, true)} />
            <Field label={t("msg.recipient")} value={recipientLabel(t, p.recipient.type, p.recipient.year)} />
            <Field
              label={t("msg.origin")}
              value={
                p.origin.country || p.origin.region ? (
                  <span dir="auto">{[p.origin.country ? countryName(p.origin.country, locale) : null, p.origin.region].filter(Boolean).join(" — ")}</span>
                ) : (
                  t("msg.originNone")
                )
              }
            />
            <Field label={t("msg.category")} value={codeLabel(t, "category", p.category)} />
          </dl>
          {p.lineage && <p className="muted" dir="auto">{p.lineage.public_label ? t("msg.lineage", { label: p.lineage.public_label }) : t("msg.lineageNoLabel")}</p>}
        </>
      ) : (
        <p className="notice message-unavailable">{m.suppressed ? t("card.suppressed", { scope: m.suppressed }) : t("msg.unavailable")}</p>
      )}

      <section aria-labelledby="archival">
        <h2 id="archival">{t("msg.details")}</h2>
        <dl className="details">
          <Field label={t("msg.id")} value={groupHex(m.message_id, 8)} mono />
          <Field label={t("msg.block")} value={`${m.block.height} · ${formatDate(m.block.created_at, locale, true)}`} />
          <Field label={t("msg.blockHash")} value={groupHex(m.block.hash, 8)} mono />
        </dl>
      </section>

      <section aria-labelledby="prov">
        <h2 id="prov">{t("prov.title")}</h2>
        <p className="muted">{t("prov.intro")}</p>
        <ul className="provenance">
          <li>
            <span className="prov-label">{t("prov.integrity")}</span> <span className="tag">{t("prov.verifiable")}</span>
            <p>
              {verify.state === "done"
                ? verify.result.ok
                  ? t("prov.integrity.ok")
                  : t("prov.integrity.fail")
                : t("prov.integrity.reported", { height: m.block.height, n: m.block.witness_signatures })}
            </p>
          </li>
          <li>
            <span className="prov-label">{t("prov.bitcoin")}</span> <span className="tag">{t("prov.verifiable")}</span>
            <p>
              {m.anchor ? t("prov.bitcoin.value", { status: m.anchor.status, date: m.anchor.date }) : t("prov.bitcoin.none")}
              {m.anchor?.bitcoin_block_height ? ` · ${t("prov.bitcoin.height", { height: m.anchor.bitcoin_block_height })}` : ""}
            </p>
          </li>
          <li>
            <span className="prov-label">{t("prov.authorKey")}</span> {authorKeyId && <span className="tag">{t("prov.verifiable")}</span>}
            <p className="break">
              {authorKeyId
                ? t("prov.authorKey.value", { fp: groupHex(authorKeyId.slice(0, 16), 4), count: authorCount.state === "ok" ? authorCount.value : "…" })
                : t("prov.authorKey.none")}
            </p>
          </li>
          <li>
            <span className="prov-label">{t("prov.collection")}</span>
            <p>{t("prov.collection.none")}</p>
          </li>
          {p && (
            <>
              <li>
                <span className="prov-label">{t("prov.authorship")}</span> <span className="tag tag-muted">{t("prov.selfDeclared")}</span>
                <p>{codeLabel(t, "authorship", p.author.authorship)}</p>
              </li>
              <li>
                <span className="prov-label">{t("prov.nameOrigin")}</span> <span className="tag tag-muted">{t("prov.selfDeclared")}</span>
                <p dir="auto">
                  {authorLabel(t, p.author.identity_type, p.author.display_name)}
                  {p.origin.country ? ` · ${countryName(p.origin.country, locale)}` : ""}
                  {p.origin.region ? ` · ${p.origin.region}` : ""}
                </p>
              </li>
            </>
          )}
        </ul>
        <p className="muted small">{t("prov.never")}</p>
      </section>

      <section aria-labelledby="verify-title">
        <h2 id="verify-title" className="visually-hidden">
          {t("verifyMsg.button")}
        </h2>
        <div className="button-row">
          <button type="button" className="button button-primary" onClick={runVerify} disabled={verify.state === "running" || !p}>
            {t("verifyMsg.button")}
          </button>
          <button type="button" className="button button-secondary" onClick={download} disabled={!p}>
            {t("verifyMsg.download")}
          </button>
        </div>
        <div aria-live="polite">
          {verify.state === "running" && <Loading label={t("verifyMsg.running")} />}
          {verify.state === "error" && <ErrorNotice error={verify.error} />}
          {verify.state === "done" && (
            <div className="verify-result">
              <p className="mono break small">{verify.pinned ? t("verifyMsg.genesisPinned", { hash: verify.trusted }) : t("verifyMsg.genesisServer", { hash: verify.trusted })}</p>
              <p className={verify.result.ok ? "notice notice-ok" : "notice notice-error"}>{verify.result.ok ? t("verifyMsg.ok") : t("verifyMsg.fail")}</p>
              <CheckList checks={verify.result.checks} />
            </div>
          )}
        </div>
        <p className="muted small">{t("verifyMsg.scope")}</p>
      </section>

      <ReportForm messageId={m.message_id} />
    </article>
  );
}
