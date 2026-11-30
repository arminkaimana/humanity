import { useState, type FormEvent } from "react";
import { lineageTagFor, openFamilyMessage, readFamilyKey } from "@humanity/sdk";
import { client, loadNetwork } from "../api";
import { useI18n } from "../i18n";
import { groupHex } from "../lib/text";
import { ErrorNotice, MessageList, type CardMessage } from "../components/common";

type Phase = { s: "idle" } | { s: "deriving" } | { s: "searching"; tag: string } | { s: "done"; tag: string; items: CardMessage[]; more: boolean } | { s: "error"; error: unknown; tag?: string };

export default function Lineage() {
  const { t } = useI18n();
  const [input, setInput] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [phase, setPhase] = useState<Phase>({ s: "idle" });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    let key;
    try {
      key = readFamilyKey(input);
    } catch {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setPhase({ s: "deriving" });
    let tag = "";
    try {
      const net = await loadNetwork();
      tag = await lineageTagFor(key, net.networkId);
      setPhase({ s: "searching", tag });
      const page = await client.lineage(tag);
      // Sealed messages are opened here, on this device, with the family key (Section 47). Nothing is sent.
      const items: CardMessage[] = page.items.map((m) => {
        if (!m.sealed) return m;
        try {
          const plain = openFamilyMessage(key, net.networkId, m.sealed);
          return { ...m, content: plain.content, opened: "ok" as const };
        } catch {
          return { ...m, opened: "failed" as const };
        }
      });
      setPhase({ s: "done", tag, items, more: page.next_cursor !== null });
    } catch (err) {
      setPhase({ s: "error", error: err, tag: tag || undefined });
    }
  };

  const busy = phase.s === "deriving" || phase.s === "searching";
  const tag = "tag" in phase ? phase.tag : undefined;

  return (
    <section className="page narrow">
      <h1>{t("family.title")}</h1>
      <p className="lead">{t("family.intro")}</p>
      <form className="form" onSubmit={submit}>
        <div className="field">
          <label htmlFor="fk">{t("family.key")}</label>
          <textarea
            id="fk"
            rows={2}
            lang="en"
            autoComplete="off"
            spellCheck={false}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setInvalid(false);
            }}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? "fk-err" : undefined}
          />
          {invalid && (
            <p id="fk-err" className="field-error">
              {t("family.invalid")}
            </p>
          )}
        </div>
        <button type="submit" className="button button-primary" disabled={busy || !input.trim()}>
          {t("family.find")}
        </button>
      </form>
      <div aria-live="polite" className="status-line">
        {phase.s === "deriving" && t("family.deriving")}
        {phase.s === "searching" && t("family.searching")}
        {phase.s === "done" && (phase.items.length ? t("family.found", { n: phase.items.length }) : t("family.none"))}
      </div>
      {tag && (
        <p className="small muted">
          {t("family.tag")}: <span className="mono break">{groupHex(tag, 8)}</span>
        </p>
      )}
      {phase.s === "error" && <ErrorNotice error={phase.error} />}
      {phase.s === "done" && (
        <>
          <MessageList items={phase.items} />
          {phase.more && <p className="muted">{t("family.more")}</p>}
        </>
      )}
    </section>
  );
}
