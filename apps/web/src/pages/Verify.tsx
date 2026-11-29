import { useState, type ChangeEvent, type FormEvent } from "react";
import { parseStrictJson, verifyMessageCertificate, type CertificateVerification, type MessageCertificate } from "@humanity/sdk";
import { config } from "../api";
import { useI18n } from "../i18n";
import { Field } from "../components/common";
import { CheckList } from "../components/CheckList";

const MAX_CERT_BYTES = 16 * 1024 * 1024;

export default function Verify() {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [genesis, setGenesis] = useState(config.pinnedGenesisHash ?? "");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CertificateVerification | null>(null);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    setResult(null);
    if (!f) return;
    if (f.size > MAX_CERT_BYTES) {
      setError(t("verify.tooLarge"));
      return;
    }
    setError(null);
    setText(await f.text());
  };

  const run = (e: FormEvent) => {
    e.preventDefault();
    setResult(null);
    setError(null);
    if (!text.trim()) return setError(t("verify.empty"));
    if (text.length > MAX_CERT_BYTES) return setError(t("verify.tooLarge"));
    const g = genesis.trim().toLowerCase().replace(/\s+/g, "");
    if (g && !/^[0-9a-f]{64}$/.test(g)) return setError(t("verify.genesisInvalid"));
    let cert: MessageCertificate;
    try {
      cert = parseStrictJson(text.trim()) as unknown as MessageCertificate;
      if (!cert || typeof cert !== "object" || (cert as { type?: unknown }).type !== "message_certificate") throw new Error("type is not message_certificate");
    } catch (err) {
      return setError(t("verify.invalidJson", { message: (err as Error).message }));
    }
    try {
      setResult(verifyMessageCertificate(cert, g || undefined));
    } catch (err) {
      setError(t("verify.invalidJson", { message: (err as Error).message }));
    }
  };

  return (
    <section className="page narrow">
      <h1>{t("verify.title")}</h1>
      <p className="lead">{t("verify.intro")}</p>
      <form className="form" onSubmit={run}>
        <div className="field">
          <label htmlFor="v-file">{t("verify.file")}</label>
          <input id="v-file" type="file" accept="application/json,.json" onChange={onFile} />
        </div>
        <div className="field">
          <label htmlFor="v-text">{t("verify.paste")}</label>
          <textarea id="v-text" rows={8} className="mono" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="v-genesis">{t("verify.genesis")}</label>
          <p className="hint" id="v-genesis-hint">
            {t("verify.genesisHint")}
          </p>
          <input id="v-genesis" type="text" className="mono" spellCheck={false} value={genesis} onChange={(e) => setGenesis(e.target.value)} aria-describedby="v-genesis-hint" />
        </div>
        <button type="submit" className="button button-primary">
          {t("verify.run")}
        </button>
      </form>
      <div aria-live="polite">
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}
        {result && (
          <div className="verify-result">
            <p className={result.ok ? "notice notice-ok" : "notice notice-error"}>{result.ok ? t("verifyMsg.ok") : t("verifyMsg.fail")}</p>
            {result.trusted_genesis === null && <p className="notice notice-warning">{t("verify.noTrusted")}</p>}
            <dl className="details">
              <Field label={t("verify.messageId")} value={result.message_id} mono />
              <Field label={t("verify.blockHash")} value={result.block_hash} mono />
              <Field label={t("verify.certGenesis")} value={result.genesis_hash} mono />
            </dl>
            <CheckList checks={result.checks} />
          </div>
        )}
      </div>
      <p className="muted small">{t("verifyMsg.scope")}</p>
    </section>
  );
}
