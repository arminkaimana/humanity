import { useEffect, useMemo, useState } from "react";
import { useI18n, type MessageKey } from "../i18n";
import { navigate } from "../router";
import { network, relayInfo, v2, type RelayInfo } from "../relay";
import { useLoad } from "../lib/useLoad";
import { COUNTRY_CODES, countryName, languageName } from "../lib/countries";
import { availablePresets, recipientFromPreset, type RecipientPreset } from "../lib/recipient";
import { isLanguageTag, measureContent, normalizeDraftText, suggestLanguage } from "../lib/text";
import { WITHDRAWAL_WINDOW_HOURS, addPending, holdUntil } from "../lib/pending";
import { download, keyFileFor, parseKeyFile } from "../lib/keyfile";
import { signEvent } from "../lib/miner";
import { ErrorNotice, Field, Loading, NetworkNotice, codeLabel, recipientLabel } from "../components/common";

type KeyChoice = "fresh" | "download" | "file";
type Identity = "anonymous" | "pseudonym" | "self_declared_name";
type Authorship = "human" | "ai_assisted" | "undisclosed";

const LANGUAGES = ["en", "es", "ru", "zh", "hi", "ar", "fr", "pt", "bn", "de", "ja", "uk", "it", "tr", "ko", "fa", "pl", "nl", "id", "sw", "he", "el", "vi", "th"];

const CATEGORIES = ["personal_memories", "life_lessons", "love_and_family", "hopes_for_the_future", "warnings", "philosophy", "culture_and_traditions", "scientific_knowledge", "everyday_life", "historical_observations", "questions_for_future_generations", "other"];

const line = (s: string) => normalizeDraftText(s).replace(/\s+/g, " ");

export default function Write() {
  const { t, locale } = useI18n();
  const setup = useLoad(async () => ({ network: await network(), info: await relayInfo() }), []);
  const year = new Date().getUTCFullYear();

  const [content, setContent] = useState("");
  const [language, setLanguage] = useState<string>(locale);
  const [languageTouched, setLanguageTouched] = useState(false);
  const [preset, setPreset] = useState<RecipientPreset>("next_generation");
  const [customYear, setCustomYear] = useState("");
  const [category, setCategory] = useState<string>("hopes_for_the_future");
  const [identity, setIdentity] = useState<Identity>("anonymous");
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [region, setRegion] = useState("");
  const [note, setNote] = useState("");
  const [authorship, setAuthorship] = useState<Authorship>("human");
  const [keyChoice, setKeyChoice] = useState<KeyChoice>("fresh");
  const [keyFile, setKeyFile] = useState<v2.KeyPair | null>(null);
  const [keyFileError, setKeyFileError] = useState(false);
  const [step, setStep] = useState<"edit" | "review">("edit");
  const [showErrors, setShowErrors] = useState(false);

  const measure = measureContent(content);
  const suggested = suggestLanguage(content, locale);
  useEffect(() => {
    if (!languageTouched && content.length > 30) setLanguage(suggested);
  }, [suggested, languageTouched, content.length]);

  const recipient = recipientFromPreset(preset, customYear, year);
  const nameOk = identity === "anonymous" || line(name).length > 0;
  const noteText = normalizeDraftText(note);
  const valid = !measure.tooShort && !measure.tooLong && !measure.tooLarge && recipient.ok && nameOk && isLanguageTag(language) && noteText.length <= 500 && (keyChoice !== "file" || keyFile !== null);

  // The key is fixed once per review, so that the preview shows the exact author key that will sign.
  const [key, setKey] = useState<v2.KeyPair | null>(null);
  const body = useMemo<v2.MemoryBody | null>(() => {
    if (!recipient.ok) return null;
    return {
      language,
      display_name: identity === "anonymous" ? null : line(name),
      identity_type: identity,
      authorship,
      assisted_by: null,
      origin: country || line(region) ? { country: country || null, region: line(region) || null } : null,
      recipient: recipient.recipient,
      category: category as v2.MemoryBody["category"],
      content: normalizeDraftText(content),
      context_note: noteText || null,
      lineage: null,
    };
  }, [language, identity, name, authorship, country, region, recipient, category, content, noteText]);

  const review = () => {
    if (!valid) {
      setShowErrors(true);
      return;
    }
    setKey(keyChoice === "file" ? keyFile : v2.generateKeyPair());
    setStep("review");
    window.scrollTo(0, 0);
  };

  if (setup.state === "loading") return <section className="page narrow"><Loading /></section>;
  if (setup.state === "error") return <section className="page narrow"><ErrorNotice error={setup.error} onRetry={setup.reload} /></section>;
  const { network: net, info } = setup.value;

  if (step === "review" && body && key) {
    return <Review net={net} info={info} body={body} keyPair={key} keyChoice={keyChoice} onEdit={() => setStep("edit")} />;
  }

  const err = (k: MessageKey) => (
    <p className="field-error" role="alert">
      {t(k)}
    </p>
  );

  return (
    <section className="page narrow">
      <h1>{t("write.title")}</h1>
      <NetworkNotice network={net} />
      <p className="lead">{t("write.lead")}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          review();
        }}
        noValidate
      >
        <div className="form-field">
          <label htmlFor="content">{t("write.content")}</label>
          <p className="help">{t("write.contentHelp")}</p>
          <textarea id="content" rows={10} value={content} onChange={(e) => setContent(e.target.value)} dir="auto" lang={language} />
          <p className="help" aria-live="polite">
            {t("write.counter", { n: measure.codePoints })}
          </p>
          {showErrors && measure.tooShort && err("write.tooShort")}
          {measure.tooLong && err("write.tooLong")}
          {measure.tooLarge && err("write.tooLarge")}
        </div>

        <div className="form-field">
          <label htmlFor="language">{t("write.language")}</label>
          <select
            id="language"
            value={language}
            onChange={(e) => {
              setLanguage(e.target.value);
              setLanguageTouched(true);
            }}
          >
            {[...new Set([language, ...LANGUAGES])].map((l) => (
              <option key={l} value={l}>
                {languageName(l, locale)}
              </option>
            ))}
          </select>
          {content.length > 30 && suggested !== language && <p className="help">{t("write.languageSuggest", { language: languageName(suggested, locale) })}</p>}
        </div>

        <fieldset className="form-field">
          <legend>{t("write.recipient")}</legend>
          {availablePresets(year).map((p) => (
            <label key={p} className="choice">
              <input type="radio" name="recipient" checked={preset === p} onChange={() => setPreset(p)} />{" "}
              {p === "custom" ? t("write.recipient.custom") : p === "next_generation" || p === "all_future_generations" ? recipientLabel(t, p, null) : recipientLabel(t, "future_year", Number(p))}
            </label>
          ))}
          {preset === "custom" && (
            <label className="inline-field">
              {t("write.year")} <input inputMode="numeric" value={customYear} onChange={(e) => setCustomYear(e.target.value)} size={6} />
            </label>
          )}
          {preset === "custom" && showErrors && !recipient.ok && err("write.yearError")}
        </fieldset>

        <div className="form-field">
          <label htmlFor="category">{t("write.category")}</label>
          <select id="category" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {codeLabel(t, "category", c)}
              </option>
            ))}
          </select>
        </div>

        <fieldset className="form-field">
          <legend>{t("write.identity")}</legend>
          {(["anonymous", "pseudonym", "self_declared_name"] as const).map((i) => (
            <label key={i} className="choice">
              <input type="radio" name="identity" checked={identity === i} onChange={() => setIdentity(i)} /> {t(`write.identity.${i}`)}
            </label>
          ))}
          {identity !== "anonymous" && (
            <label className="inline-field">
              {t("write.name")} <input value={name} maxLength={64} onChange={(e) => setName(e.target.value)} dir="auto" />
            </label>
          )}
          {showErrors && !nameOk && err("write.nameRequired")}
        </fieldset>

        <div className="form-field">
          <label htmlFor="country">
            {t("write.country")} <span className="muted">{t("common.optional")}</span>
          </label>
          <select id="country" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">{t("write.countryNone")}</option>
            {[...COUNTRY_CODES].sort((a, b) => countryName(a, locale).localeCompare(countryName(b, locale), locale)).map((c) => (
              <option key={c} value={c}>
                {countryName(c, locale)}
              </option>
            ))}
          </select>
          <label htmlFor="region">
            {t("write.region")} <span className="muted">{t("common.optional")}</span>
          </label>
          <input id="region" value={region} maxLength={100} onChange={(e) => setRegion(e.target.value)} dir="auto" />
        </div>

        <div className="form-field">
          <label htmlFor="note">
            {t("write.note")} <span className="muted">{t("common.optional")}</span>
          </label>
          <p className="help">{t("write.noteHelp")}</p>
          <textarea id="note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} dir="auto" />
        </div>

        <fieldset className="form-field">
          <legend>{t("write.authorship")}</legend>
          {(["human", "ai_assisted", "undisclosed"] as const).map((a) => (
            <label key={a} className="choice">
              <input type="radio" name="authorship" checked={authorship === a} onChange={() => setAuthorship(a)} /> {t(`write.authorship.${a}`)}
            </label>
          ))}
        </fieldset>

        <fieldset className="form-field">
          <legend>{t("write.key")}</legend>
          {(["fresh", "download", "file"] as const).map((k) => (
            <label key={k} className="choice">
              <input type="radio" name="key" checked={keyChoice === k} onChange={() => setKeyChoice(k)} /> {t(`write.key.${k}`)}
            </label>
          ))}
          {keyChoice === "file" && (
            <label className="inline-field">
              {t("write.keyFile")}{" "}
              <input
                type="file"
                accept="application/json,.json"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    setKeyFile(parseKeyFile(await f.text()));
                    setKeyFileError(false);
                  } catch {
                    setKeyFile(null);
                    setKeyFileError(true);
                  }
                }}
              />
            </label>
          )}
          {keyChoice === "file" && (keyFileError || (showErrors && !keyFile)) && err("write.keyFileError")}
        </fieldset>

        <p className="button-row">
          <button type="submit" className="button button-primary">
            {t("write.review")}
          </button>
        </p>
      </form>
    </section>
  );
}

function Review({ net, info, body, keyPair, keyChoice, onEdit }: { net: string; info: RelayInfo; body: v2.MemoryBody; keyPair: v2.KeyPair; keyChoice: KeyChoice; onEdit: () => void }) {
  const { t, locale } = useI18n();
  const [checks, setChecks] = useState([false, false, false, false]);
  const [state, setState] = useState<"idle" | "signing" | "error">("idle");
  const [error, setError] = useState<unknown>(null);
  const [keyDownloaded, setKeyDownloaded] = useState(keyChoice !== "download");
  const difficulty = Math.max(info.min_difficulty.memory ?? v2.RECOMMENDED_MEMORY_DIFFICULTY, 0);
  const all = checks.every(Boolean) && keyDownloaded;

  const sign = async () => {
    setState("signing");
    try {
      const { id, signed } = await signEvent({ network: net, kind: "memory", body, difficulty }, keyPair);
      const check = v2.verifySignedEvent(signed, net);
      if (!check.ok) throw new Error(check.issues.map((i) => `${i.path} ${i.message}`).join("; "));
      addPending({ id, signed: signed as v2.SignedEvent, created_at: signed.event.created_at, hold_until: holdUntil(), state: "held", result: null });
      navigate("/mine");
    } catch (e) {
      setError(e);
      setState("error");
    }
  };

  return (
    <section className="page narrow">
      <h1>{t("review.title")}</h1>
      <NetworkNotice network={net} />
      <p className="lead">{t("review.lead")}</p>
      <div className="panel">
        <p className="message-text" dir="auto" lang={body.language}>
          {body.content}
        </p>
        <dl>
          <Field label={t("memory.recipient")} value={recipientLabel(t, body.recipient.type, body.recipient.year)} />
          <Field label={t("memory.category")} value={codeLabel(t, "category", body.category)} />
          <Field label={t("memory.language")} value={languageName(body.language, locale)} />
          <Field label={t("write.identity")} value={body.display_name ?? t("common.anonymous")} />
          {body.origin && <Field label={t("memory.origin")} value={[body.origin.country ? countryName(body.origin.country, locale) : null, body.origin.region].filter(Boolean).join(", ")} />}
          {body.context_note && <Field label={t("write.note")} value={body.context_note} />}
          <Field label={t("memory.authorship")} value={t(`memory.authorship.${body.authorship}`)} />
          <Field
            label={t("review.authorKey")}
            value={
              <>
                <span className="mono break">{t("review.keyId", { id: keyPair.keyId })}</span>
                <details className="key-full">
                  <summary>{t("review.fullKey", { n: String(keyPair.publicKey.length) })}</summary>
                  <div className="mono break">{keyPair.publicKey}</div>
                </details>
              </>
            }
          />
          <Field label={t("memory.claimed")} value={formatNow(locale)} />
          <Field label={t("review.difficulty")} value={t("review.difficultyValue", { bits: difficulty })} />
        </dl>
      </div>
      {keyChoice === "download" && (
        <div className="notice notice-warning">
          <p>{t("review.keySaved")}</p>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              download(`humanity-author-key-${keyPair.keyId.slice(0, 8)}.json`, JSON.stringify(keyFileFor(keyPair, "HMP 2 author key"), null, 2) + "\n");
              setKeyDownloaded(true);
            }}
          >
            {t("review.downloadKey")}
          </button>
        </div>
      )}
      <fieldset className="form-field">
        <legend>{t("review.understand")}</legend>
        {(["review.c1", "review.c2", "review.c3", "review.c4"] as const).map((k, i) => (
          <label key={k} className="choice">
            <input type="checkbox" checked={checks[i]} onChange={(e) => setChecks(checks.map((c, j) => (j === i ? e.target.checked : c)))} /> {t(k)}
          </label>
        ))}
      </fieldset>
      {state === "error" && <ErrorNotice error={error} />}
      {state === "signing" ? (
        <Loading label={t("review.signing")} />
      ) : (
        <p className="button-row">
          <button type="button" className="button button-primary" disabled={!all} onClick={sign}>
            {t("review.sign", { hours: WITHDRAWAL_WINDOW_HOURS })}
          </button>
          <button type="button" className="button button-secondary" onClick={onEdit}>
            {t("review.edit")}
          </button>
        </p>
      )}
    </section>
  );
}

function formatNow(locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(new Date());
  } catch {
    return new Date().toISOString();
  }
}
