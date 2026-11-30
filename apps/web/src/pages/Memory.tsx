import { useState } from "react";
import { useI18n, type MessageKey } from "../i18n";
import { Link } from "../router";
import { lookupEvent, relayInfo, submitEvent, timestampStatus, v2, type MemoryEvent } from "../relay";
import { useLoad } from "../lib/useLoad";
import { countryName, languageName } from "../lib/countries";
import { download, parseKeyFile } from "../lib/keyfile";
import { signEvent } from "../lib/miner";
import { CopyButton, ErrorNotice, Field, Loading, authorLabel, codeLabel, formatDate, generationsLabel, recipientLabel } from "../components/common";

export default function Memory({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const valid = /^[0-9a-f]{64}$/.test(id);
  const found = useLoad(() => (valid ? lookupEvent(id) : Promise.resolve({ state: "not_found" as const })), [id]);
  const proof = useLoad(() => (valid ? timestampStatus(id) : Promise.resolve(null)), [id]);

  if (found.state === "loading") return <section className="page narrow"><Loading /></section>;
  if (found.state === "error") return <section className="page narrow"><ErrorNotice error={found.error} onRetry={found.reload} /></section>;
  const f = found.value;
  if (f.state === "not_found") return <section className="page narrow"><h1>{t("memory.title")}</h1><p>{t("memory.notFound")}</p></section>;
  if (f.state === "invalid") return <section className="page narrow"><h1>{t("memory.title")}</h1><p className="notice notice-error">{t("memory.invalid", { issues: f.issues.join(", ") })}</p></section>;
  if (f.state === "withheld") {
    const key = (["retracted", "filtered", "policy"].includes(f.reason) ? `memory.withheld.${f.reason}` : "memory.withheld.policy") as MessageKey;
    return (
      <section className="page narrow">
        <h1>{t("memory.title")}</h1>
        <p className="notice notice-quiet">{t(key)}</p>
        <p className="muted">{t("memory.withheldNote")}</p>
        <Field label={t("memory.identifier")} value={id} mono />
      </section>
    );
  }
  if (f.event.kind !== "memory") return <section className="page narrow"><p>{t("memory.notFound")}</p></section>;
  const event = f.event as MemoryEvent;
  const b = event.body;
  const proofStatus = proof.state === "ok" && proof.value ? proof.value.status : null;
  const proofKey = (proofStatus ? `memory.proof.${proofStatus}` : "memory.proof.none") as MessageKey;

  return (
    <section className="page narrow">
      <h1>{t("memory.title")}</h1>
      <p className="notice notice-ok">{t("memory.verified")}</p>
      <article className="message-full">
        <p className="message-text" dir="auto" lang={b.language}>
          {b.content}
        </p>
        {b.context_note && (
          <p className="context-note" dir="auto">
            {b.context_note}
          </p>
        )}
        <p dir="auto">{t("card.by", { name: authorLabel(t, b.identity_type, b.display_name) })}</p>
      </article>
      <dl>
        <Field label={t("memory.recipient")} value={`${recipientLabel(t, b.recipient.type, b.recipient.year)}${b.recipient.year ? ` (${generationsLabel(t, b.recipient.year)})` : ""}`} />
        <Field label={t("memory.category")} value={codeLabel(t, "category", b.category)} />
        <Field label={t("memory.language")} value={languageName(b.language, locale)} />
        {b.origin && <Field label={t("memory.origin")} value={[b.origin.country ? countryName(b.origin.country, locale) : null, b.origin.region].filter(Boolean).join(", ")} />}
        <Field label={t("memory.authorship")} value={codeLabel(t, "memory.authorship", b.authorship)} />
        <Field label={t("memory.claimed")} value={formatDate(event.created_at, locale, true)} />
        <Field
          label={t("memory.proven")}
          value={
            <>
              {t(proofKey)}
              {proof.state === "ok" && proof.value && proof.value.proofs.length > 0 && <span className="muted"> · {t("memory.proofsReceived", { n: proof.value.proofs.length })}</span>}
            </>
          }
        />
        <Field label={t("memory.authorKey")} value={v2.keyIdOf(event.author)} mono />
        <Field label={t("memory.identifier")} value={id} mono />
        <Field label={t("memory.difficulty")} value={t("review.difficultyValue", { bits: event.difficulty })} />
        {event.prev && <Field label={t("memory.chain")} value={<Link href={`/m/${event.prev}`}>{event.prev.slice(0, 16)}…</Link>} />}
      </dl>
      <p className="button-row">
        <button type="button" className="button button-secondary" onClick={() => download(`humanity-memory-${id.slice(0, 12)}.json`, JSON.stringify(f.signed, null, 2) + "\n")}>
          {t("memory.download")}
        </button>
        <CopyButton value={id} />
      </p>
      <Retract id={id} event={event} />
    </section>
  );
}

function Retract({ id, event }: { id: string; event: MemoryEvent }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <p>
        <button type="button" className="button button-small button-secondary" onClick={() => setOpen(true)}>
          {t("memory.retract")}
        </button>
      </p>
    );
  }
  return (
    <div className="panel">
      <h2>{t("memory.retract")}</h2>
      <p>{t("memory.retractLead")}</p>
      <input
        type="file"
        accept="application/json,.json"
        disabled={busy}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setMsg(null);
          let key: v2.KeyPair;
          try {
            key = parseKeyFile(await file.text());
          } catch {
            setMsg({ kind: "error", text: t("write.keyFileError") });
            return;
          }
          if (key.publicKey !== event.author) {
            setMsg({ kind: "error", text: t("memory.retractWrongKey") });
            return;
          }
          setBusy(true);
          try {
            const info = await relayInfo();
            const { signed } = await signEvent({ network: event.network, kind: "retraction", body: { target: id, reason: "author_withdrawal", note: null }, difficulty: info.min_difficulty.retraction ?? 8 }, key);
            const r = await submitEvent(signed as v2.SignedEvent);
            setMsg(r.ok ? { kind: "ok", text: t("memory.retractDone") } : { kind: "error", text: t("memory.retractFailed", { message: r.message }) });
          } finally {
            setBusy(false);
          }
        }}
      />
      {busy && <Loading label={t("review.signing")} />}
      {msg && <p className={`notice ${msg.kind === "ok" ? "notice-ok" : "notice-error"}`}>{msg.text}</p>}
    </div>
  );
}
