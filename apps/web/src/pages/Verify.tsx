import { useState } from "react";
import { useI18n } from "../i18n";
import { v2 } from "../relay";

export default function Verify() {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const check = (input: string) => {
    let value: unknown;
    try {
      value = v2.parseStrictJson(input.trim());
    } catch {
      setResult({ ok: false, text: t("verify.json") });
      return;
    }
    // Accept a held-event file from the command line ({ type: "hmp2_pending_event", signed }) as well as a bare event.
    const signed = value && typeof value === "object" && (value as { type?: unknown }).type === "hmp2_pending_event" ? (value as { signed: unknown }).signed : value;
    const r = v2.verifySignedEvent(signed);
    setResult(r.ok ? { ok: true, text: t("verify.ok", { id: r.id }) } : { ok: false, text: t("verify.bad", { issues: [...new Set(r.issues.map((i) => `${i.path} (${i.code})`))].join(", ") }) });
  };

  return (
    <section className="page narrow">
      <h1>{t("verify.title")}</h1>
      <p className="lead">{t("verify.lead")}</p>
      <div className="form-field">
        <label htmlFor="event">{t("verify.input")}</label>
        <textarea id="event" rows={10} className="mono" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
        <label>
          {t("verify.file")}{" "}
          <input
            type="file"
            accept="application/json,.json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const content = await f.text();
              setText(content);
              check(content);
            }}
          />
        </label>
      </div>
      <p className="button-row">
        <button type="button" className="button button-primary" onClick={() => check(text)}>
          {t("verify.check")}
        </button>
      </p>
      {result && (
        <p className={`notice ${result.ok ? "notice-ok" : "notice-error"} break`} role="status">
          {result.text}
        </p>
      )}
      <h2>{t("verify.offline")}</h2>
      <p>{t("verify.offlineBody")}</p>
      <pre className="command">{`humanity event verify --file memory.json
humanity archive verify --dir ./hmp2-archive
python3 -I verifiers/python/hmp2_verify.py event memory.json
python3 -I verifiers/python/hmp2_verify.py archive ./hmp2-archive`}</pre>
    </section>
  );
}
