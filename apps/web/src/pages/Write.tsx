import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  CATEGORIES,
  CONSENT_KEYS,
  createAuthorKey,
  createFamilyKey,
  keyPairFromSecret,
  prepareSubmission,
  readFamilyKey,
  type Consents,
  type FamilyKey,
  type KeyPair,
  type MessageDraft,
} from "@humanity/sdk";
import { client, config, errorMessage, loadNetwork, loadStatus, type NetworkInfo } from "../api";
import { useI18n, type MessageKey } from "../i18n";
import { COUNTRY_CODES, countryName, languageName } from "../lib/countries";
import { availablePresets, recipientFromPreset, type RecipientPreset } from "../lib/recipient";
import { CONTENT_MAX, codePointCount, isLanguageTag, measureContent, normalizeDraftText, suggestLanguage } from "../lib/text";
import { codeLabel, generationsLabel, ErrorNotice, Loading } from "../components/common";
import { Turnstile } from "../components/Turnstile";
import Submitted, { type SubmissionResult } from "./Submitted";

type IdentityType = "anonymous" | "pseudonym" | "self_declared_name";
type Authorship = "human" | "ai_assisted" | "undisclosed";
type KeyMode = "none" | "new" | "existing";
type ConsentKey = (typeof CONSENT_KEYS)[number];

const DRAFT_KEY = "humanity.draft";
/** Message identifiers written in this page session, per family key and author key (shown on the key sheets). */
const sessionIds = new Map<string, string[]>();

interface Draft {
  identityType: IdentityType;
  displayName: string;
  content: string;
  language: string;
  languageTouched: boolean;
  country: string;
  region: string;
  preset: RecipientPreset;
  customYear: string;
  category: string;
  authorship: Authorship | "";
  contextNote: string;
}

const emptyDraft = (): Draft => ({
  identityType: "anonymous",
  displayName: "",
  content: "",
  language: "",
  languageTouched: false,
  country: "",
  region: "",
  preset: "next_generation",
  customYear: "",
  category: "",
  authorship: "",
  contextNote: "",
});

function loadSavedDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Draft>;
    const d = emptyDraft();
    for (const k of Object.keys(d) as (keyof Draft)[]) {
      if (typeof v[k] === typeof d[k]) (d as unknown as Record<string, unknown>)[k] = v[k];
    }
    return d;
  } catch {
    return null;
  }
}

function clearSavedDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* storage unavailable */
  }
}

interface FieldError {
  field: string;
  key: MessageKey;
}

const noConsents = (): Record<ConsentKey, boolean> => Object.fromEntries(CONSENT_KEYS.map((k) => [k, false])) as Record<ConsentKey, boolean>;

export default function Write() {
  const { t, locale } = useI18n();
  const saved = useMemo(loadSavedDraft, []);
  const [draft, setDraft] = useState<Draft>(saved ?? emptyDraft());
  const [saveDraft, setSaveDraft] = useState(saved !== null);
  const [consents, setConsents] = useState(noConsents);
  const [lineageMode, setLineageMode] = useState<KeyMode>("none");
  const [familyInput, setFamilyInput] = useState("");
  const [newFamilyKey, setNewFamilyKey] = useState<FamilyKey | null>(null);
  const [familyLabel, setFamilyLabel] = useState("");
  const [seal, setSeal] = useState(false);
  const [familyOnly, setFamilyOnly] = useState<string[] | null>(null);
  const [familyOnlyAccepted, setFamilyOnlyAccepted] = useState(false);
  const lineageRef = useRef<HTMLFieldSetElement>(null);
  const [authorMode, setAuthorMode] = useState<KeyMode>("none");
  const [authorInput, setAuthorInput] = useState("");
  const [newAuthorKey, setNewAuthorKey] = useState<KeyPair | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "deriving" | "sending">("idle");
  const [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [networkError, setNetworkError] = useState<unknown>(null);
  const [windowHours, setWindowHours] = useState<number | null>(null);
  const [result, setResult] = useState<SubmissionResult | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const currentYear = new Date().getUTCFullYear();

  const loadNet = () => {
    setNetworkError(null);
    loadNetwork().then(setNetwork, setNetworkError);
  };
  useEffect(() => {
    loadNet();
    loadStatus().then((s) => setWindowHours(s.withdrawal_window_hours ?? null), () => undefined);
  }, []);

  useEffect(() => {
    if (!saveDraft) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      /* storage unavailable */
    }
  }, [draft, saveDraft]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const measure = measureContent(draft.content);
  const suggestion = useMemo(() => suggestLanguage(normalizeDraftText(draft.content), locale), [draft.content, locale]);
  const language = draft.languageTouched ? draft.language : suggestion;
  const presets = availablePresets(currentYear);

  const familyKey: FamilyKey | null = useMemo(() => {
    if (lineageMode === "new") return newFamilyKey;
    if (lineageMode === "existing" && familyInput.trim()) {
      try {
        return readFamilyKey(familyInput);
      } catch {
        return null;
      }
    }
    return null;
  }, [lineageMode, newFamilyKey, familyInput]);

  const authorKey: KeyPair | null = useMemo(() => {
    if (authorMode === "new") return newAuthorKey;
    if (authorMode === "existing" && authorInput.trim()) {
      try {
        return keyPairFromSecret(authorInput.trim());
      } catch {
        return null;
      }
    }
    return null;
  }, [authorMode, newAuthorKey, authorInput]);

  const countryOptions = useMemo(
    () => COUNTRY_CODES.map((c) => ({ c, name: countryName(c, locale) })).sort((a, b) => a.name.localeCompare(b.name, locale)),
    [locale],
  );

  const chooseLineage = (m: KeyMode) => {
    setLineageMode(m);
    if (m === "new" && !newFamilyKey) setNewFamilyKey(createFamilyKey());
  };
  const chooseAuthor = (m: KeyMode) => {
    setAuthorMode(m);
    if (m === "new" && !newAuthorKey) setNewAuthorKey(createAuthorKey());
  };

  function validate(): FieldError[] {
    const e: FieldError[] = [];
    if (draft.identityType !== "anonymous") {
      const n = codePointCount(normalizeDraftText(draft.displayName).replace(/\s+/g, " "));
      if (n < 1 || n > 64) e.push({ field: "f-name", key: "write.errors.name" });
    }
    if (measure.tooShort || measure.tooLong) e.push({ field: "f-content", key: "write.errors.content" });
    else if (measure.tooLarge) e.push({ field: "f-content", key: "write.errors.content" });
    if (!isLanguageTag(language)) e.push({ field: "f-language", key: "write.errors.language" });
    if (codePointCount(normalizeDraftText(draft.region)) > 100) e.push({ field: "f-region", key: "write.errors.region" });
    const r = recipientFromPreset(draft.preset, draft.customYear, currentYear);
    if (!r.ok) e.push({ field: "f-year", key: `write.errors.${r.error}` as MessageKey });
    if (!draft.category) e.push({ field: "f-category", key: "write.errors.category" });
    if (!draft.authorship) e.push({ field: "f-authorship-human", key: "write.errors.authorship" });
    if (codePointCount(normalizeDraftText(draft.contextNote)) > 500) e.push({ field: "f-note", key: "write.errors.note" });
    if (lineageMode === "existing" && !familyKey) e.push({ field: "f-family", key: "write.errors.family" });
    if (lineageMode !== "none" && codePointCount(normalizeDraftText(familyLabel)) > 100) e.push({ field: "f-family-label", key: "write.errors.label" });
    if (authorMode === "existing" && !authorKey) e.push({ field: "f-author-secret", key: "write.errors.authorKey" });
    if (!CONSENT_KEYS.every((k) => consents[k])) e.push({ field: `f-consent-${CONSENT_KEYS.find((k) => !consents[k])}`, key: "write.errors.consent" });
    if (config.turnstileSiteKey && !token) e.push({ field: "f-bot", key: "write.errors.bot" });
    return e;
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    setSubmitError(null);
    setFamilyOnly(null);
    const e = validate();
    setErrors(e);
    if (e.length) {
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    if (!network) return;
    const r = recipientFromPreset(draft.preset, draft.customYear, currentYear);
    if (!r.ok) return;
    const md: MessageDraft = {
      networkId: network.networkId,
      language,
      identityType: draft.identityType,
      displayName: draft.identityType === "anonymous" ? null : draft.displayName,
      authorship: draft.authorship as Authorship,
      country: draft.country || null,
      region: draft.region || null,
      recipient: r.recipient,
      category: draft.category as MessageDraft["category"],
      content: draft.content,
      contextNote: draft.contextNote || null,
      consentVersion: config.consentVersion,
      moderationPolicyVersion: network.moderationPolicyVersion,
    };
    try {
      setPhase(familyKey ? "deriving" : "sending");
      const sealIt = seal && familyKey !== null;
      const prepared = await prepareSubmission(md, { familyKey, familyLabel: familyKey ? familyLabel || null : null, authorKey, seal: sealIt });
      setPhase("sending");
      const res = await client.submit(prepared.payload, prepared.authorSignature, consents as Consents, token, prepared.sealKey);
      const record = (k: string | null) => {
        if (!k) return [];
        const list = sessionIds.get(k) ?? [];
        if (!list.includes(prepared.messageId)) list.push(prepared.messageId);
        sessionIds.set(k, list);
        return [...list];
      };
      setResult({
        receiptId: res.receipt_id,
        receiptSecret: res.receipt_secret,
        status: res.status,
        messageId: prepared.messageId,
        network,
        windowHours,
        familyKey,
        familyMessageIds: record(familyKey ? `f:${familyKey.hex}` : null),
        sealed: sealIt,
        authorKey,
        authorMessageIds: record(authorKey ? `a:${authorKey.keyId}` : null),
      });
      clearSavedDraft();
      window.scrollTo(0, 0);
    } catch (err) {
      if (err instanceof ApiError && err.code === "family_only") {
        const reasons = (err.details as { reasons?: unknown } | undefined)?.reasons;
        setFamilyOnly(Array.isArray(reasons) ? reasons.map(String) : []);
        setFamilyOnlyAccepted(false);
      } else if (err instanceof ApiError && err.code === "moderation_unavailable") {
        setSubmitError(t("write.errors.unavailable"));
      } else if (err instanceof ApiError && err.code === "invalid_payload") {
        const issues = Array.isArray(err.details) ? (err.details as { path?: string; message?: string }[]).map((i) => `${i.path ?? ""}: ${i.message ?? ""}`).join("; ") : "";
        setSubmitError(t("write.errors.protocol", { message: issues || err.message }));
      } else if (err instanceof TypeError) {
        setSubmitError(t("common.networkError"));
      } else {
        setSubmitError(t("write.errors.server", { message: errorMessage(err) }));
      }
      if (config.turnstileSiteKey) setResetSignal((n) => n + 1);
    } finally {
      setPhase("idle");
    }
  }

  const another = () => {
    setResult(null);
    setDraft(emptyDraft());
    setConsents(noConsents());
    setSeal(false);
    setFamilyOnly(null);
    setErrors([]);
    setToken(null);
    setResetSignal((n) => n + 1);
  };

  if (result) return <Submitted result={result} onAnother={another} />;

  const errFor = (field: string) => errors.find((e) => e.field === field);
  const invalid = (field: string) => (errFor(field) ? { "aria-invalid": true as const, "aria-describedby": `${field}-err` } : {});
  const ErrorText = ({ field }: { field: string }) => {
    const e = errFor(field);
    return e ? (
      <p id={`${field}-err`} className="field-error">
        {t(e.key)}
      </p>
    ) : null;
  };

  const counterText = measure.tooShort
    ? t("write.message.needMore", { n: 20 - measure.codePoints })
    : measure.tooLong
      ? t("write.message.tooLong", { n: measure.codePoints - CONTENT_MAX })
      : measure.tooLarge
        ? t("write.message.tooLarge", { bytes: measure.bytes })
        : "";

  const busy = phase !== "idle";

  return (
    <section className="page narrow">
      <h1>{t("write.title")}</h1>
      <p className="lead">{t("write.intro")}</p>

      {!network && !networkError && <Loading label={t("write.loadingNetwork")} />}
      {networkError !== null && <ErrorNotice error={networkError} onRetry={loadNet} />}

      {errors.length > 0 && (
        <div className="notice notice-error" role="alert" tabIndex={-1} ref={summaryRef}>
          <h2 className="h4">{t("write.errors.title")}</h2>
          <ul>
            {errors.map((e) => (
              <li key={e.field}>
                <a href={`#${e.field}`}>{t(e.key)}</a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form className="form" onSubmit={onSubmit} noValidate>
        <fieldset>
          <legend>{t("write.identity.legend")}</legend>
          {(["anonymous", "pseudonym", "self_declared_name"] as const).map((v) => (
            <label key={v} className="choice">
              <input type="radio" name="identity" value={v} checked={draft.identityType === v} onChange={() => set("identityType", v)} />
              {t(`write.identity.${v}`)}
            </label>
          ))}
          {draft.identityType !== "anonymous" && (
            <div className="field">
              <label htmlFor="f-name">{t("write.identity.nameLabel")}</label>
              <p className="hint" id="f-name-hint">
                {t("write.identity.nameHint")}
              </p>
              <input id="f-name" type="text" maxLength={200} autoComplete="off" dir="auto" value={draft.displayName} onChange={(e) => set("displayName", e.target.value)} {...invalid("f-name")} />
              <ErrorText field="f-name" />
            </div>
          )}
        </fieldset>

        <div className="field">
          <label htmlFor="f-content">{t("write.message.label")}</label>
          <p className="hint" id="f-content-hint">
            {t("write.message.hint")}
          </p>
          <textarea
            id="f-content"
            rows={12}
            dir="auto"
            lang={isLanguageTag(language) ? language : undefined}
            value={draft.content}
            onChange={(e) => set("content", e.target.value)}
            aria-describedby={`f-content-hint f-content-counter${errFor("f-content") ? " f-content-err" : ""}`}
            aria-invalid={errFor("f-content") ? true : undefined}
          />
          <p id="f-content-counter" className={`counter${measure.tooLong || measure.tooLarge ? " counter-over" : ""}`} aria-live="polite">
            {t("write.message.counter", { count: measure.codePoints, max: CONTENT_MAX })}
            {counterText && <span> — {counterText}</span>}
          </p>
          <ErrorText field="f-content" />
        </div>

        <div className="field">
          <label htmlFor="f-language">{t("write.language.label")}</label>
          <p className="hint" id="f-language-hint">
            {t("write.language.hint", { suggestion: `${languageName(suggestion, locale)} (${suggestion})` })}
          </p>
          <div className="inline">
            <input
              id="f-language"
              type="text"
              className="short"
              autoComplete="off"
              spellCheck={false}
              value={language}
              onChange={(e) => setDraft((d) => ({ ...d, language: e.target.value.trim(), languageTouched: true }))}
              aria-describedby="f-language-hint"
              {...(errFor("f-language") ? { "aria-invalid": true } : {})}
            />
            {draft.languageTouched && language !== suggestion && (
              <button type="button" className="button button-small button-secondary" onClick={() => setDraft((d) => ({ ...d, languageTouched: false }))}>
                {t("write.language.use")}
              </button>
            )}
          </div>
          <ErrorText field="f-language" />
        </div>

        <fieldset>
          <legend>
            {t("write.origin.legend")} <span className="muted">{t("common.optional")}</span>
          </legend>
          <p className="hint">{t("write.origin.hint")}</p>
          <div className="field">
            <label htmlFor="f-country">{t("write.origin.country")}</label>
            <select id="f-country" value={draft.country} onChange={(e) => set("country", e.target.value)}>
              <option value="">{t("write.origin.countryNone")}</option>
              {countryOptions.map(({ c, name }) => (
                <option key={c} value={c}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="f-region">{t("write.origin.region")}</label>
            <input id="f-region" type="text" maxLength={300} dir="auto" autoComplete="off" value={draft.region} onChange={(e) => set("region", e.target.value)} {...invalid("f-region")} />
            <ErrorText field="f-region" />
          </div>
        </fieldset>

        <fieldset>
          <legend>{t("write.recipient.legend")}</legend>
          {presets.map((p) => (
            <label key={p} className="choice">
              <input type="radio" name="recipient" value={p} checked={draft.preset === p} onChange={() => set("preset", p)} />
              {p === "next_generation"
                ? t("recipient.next_generation")
                : p === "all_future_generations"
                  ? t("recipient.all_future_generations")
                  : p === "custom"
                    ? t("write.recipient.custom")
                    : `${t("recipient.future_year", { year: p })} — ${generationsLabel(t, Number(p))}`}
            </label>
          ))}
          {draft.preset === "custom" && (
            <div className="field">
              <label htmlFor="f-year">{t("write.recipient.customLabel")}</label>
              <input id="f-year" type="text" inputMode="numeric" className="short" value={draft.customYear} onChange={(e) => set("customYear", e.target.value)} {...invalid("f-year")} />
              {/^\d{4,5}$/.test(draft.customYear) && Number(draft.customYear) > currentYear && <p className="hint">{generationsLabel(t, Number(draft.customYear))}</p>}
              <ErrorText field="f-year" />
            </div>
          )}
          <p className="hint">{t("write.recipient.symbolic")}</p>
        </fieldset>

        <div className="field">
          <label htmlFor="f-category">{t("write.category.label")}</label>
          <select id="f-category" value={draft.category} onChange={(e) => set("category", e.target.value)} {...invalid("f-category")}>
            <option value="">—</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {codeLabel(t, "category", c)}
              </option>
            ))}
          </select>
          <ErrorText field="f-category" />
        </div>

        <fieldset {...(errFor("f-authorship-human") ? { "aria-describedby": "f-authorship-human-err" } : {})}>
          <legend>{t("write.authorship.legend")}</legend>
          <p className="hint">{t("write.authorship.hint")}</p>
          {(["human", "ai_assisted", "undisclosed"] as const).map((v) => (
            <label key={v} className="choice">
              <input id={`f-authorship-${v}`} type="radio" name="authorship" value={v} checked={draft.authorship === v} onChange={() => set("authorship", v)} />
              {t(`authorship.${v}`)}
            </label>
          ))}
          {errFor("f-authorship-human") && (
            <p id="f-authorship-human-err" className="field-error">
              {t("write.errors.authorship")}
            </p>
          )}
        </fieldset>

        <div className="field">
          <label htmlFor="f-note">
            {t("write.note.label")} <span className="muted">{t("common.optional")}</span>
          </label>
          <p className="hint">{t("write.note.hint")}</p>
          <textarea id="f-note" rows={4} dir="auto" value={draft.contextNote} onChange={(e) => set("contextNote", e.target.value)} {...invalid("f-note")} />
          <p className="counter" aria-live="polite">
            {t("write.message.counter", { count: codePointCount(normalizeDraftText(draft.contextNote)), max: 500 })}
          </p>
          <ErrorText field="f-note" />
        </div>

        <fieldset ref={lineageRef}>
          <legend>
            {t("write.lineage.legend")} <span className="muted">{t("common.optional")}</span>
          </legend>
          <p className="hint">{t("write.lineage.explain")}</p>
          <ul className="hint-list">
            <li>{t("write.lineage.p1")}</li>
            <li>{t("write.lineage.p2")}</li>
            <li>{t("write.lineage.p3")}</li>
            <li>{t("write.lineage.p4")}</li>
          </ul>
          {(["none", "new", "existing"] as const).map((m) => (
            <label key={m} className="choice">
              <input type="radio" name="lineage" value={m} checked={lineageMode === m} onChange={() => chooseLineage(m)} />
              {t(`write.lineage.${m}`)}
            </label>
          ))}
          {lineageMode === "new" && newFamilyKey && (
            <div className="key-preview">
              <p>{t("write.lineage.newKey")}</p>
              <p className="mono key-words-inline" lang="en">
                {newFamilyKey.words}
              </p>
            </div>
          )}
          {lineageMode === "existing" && (
            <div className="field">
              <label htmlFor="f-family">{t("write.lineage.keyLabel")}</label>
              <input id="f-family" type="text" autoComplete="off" spellCheck={false} lang="en" value={familyInput} onChange={(e) => setFamilyInput(e.target.value)} {...invalid("f-family")} />
              <ErrorText field="f-family" />
            </div>
          )}
          {lineageMode !== "none" && (
            <div className="field">
              <label className="choice">
                <input type="checkbox" id="f-seal" checked={seal} onChange={(e) => setSeal(e.target.checked)} aria-describedby="f-seal-hint" />
                {t("write.lineage.seal")}
              </label>
              <p className="hint" id="f-seal-hint">
                {t("write.lineage.sealHint")}
              </p>
            </div>
          )}
          {lineageMode !== "none" && (
            <div className="field">
              <label htmlFor="f-family-label">
                {t("write.lineage.labelLabel")} <span className="muted">{t("common.optional")}</span>
              </label>
              <p className="hint warning-text" id="f-family-label-hint">
                {t("write.lineage.labelWarning")}
              </p>
              <input id="f-family-label" type="text" dir="auto" autoComplete="off" value={familyLabel} onChange={(e) => setFamilyLabel(e.target.value)} aria-describedby="f-family-label-hint" />
              <ErrorText field="f-family-label" />
            </div>
          )}
        </fieldset>

        <fieldset>
          <legend>
            {t("write.authorKey.legend")} <span className="muted">{t("common.optional")}</span>
          </legend>
          <p className="hint">{t("write.authorKey.explain")}</p>
          {(["none", "new", "existing"] as const).map((m) => (
            <label key={m} className="choice">
              <input type="radio" name="authorKey" value={m} checked={authorMode === m} onChange={() => chooseAuthor(m)} />
              {t(`write.authorKey.${m}`)}
            </label>
          ))}
          {authorMode === "new" && newAuthorKey && <p className="hint">{t("write.authorKey.newKey")}</p>}
          {authorMode === "existing" && (
            <div className="field">
              <label htmlFor="f-author-secret">{t("write.authorKey.secretLabel")}</label>
              <input id="f-author-secret" type="password" autoComplete="off" spellCheck={false} value={authorInput} onChange={(e) => setAuthorInput(e.target.value)} {...invalid("f-author-secret")} />
              <ErrorText field="f-author-secret" />
            </div>
          )}
          {authorKey && <p className="hint mono break">{t("write.authorKey.fingerprint", { id: authorKey.keyId })}</p>}
        </fieldset>

        <fieldset>
          <legend>{t("write.consent.legend")}</legend>
          {CONSENT_KEYS.map((k) => (
            <label key={k} className="choice consent">
              <input id={`f-consent-${k}`} type="checkbox" checked={consents[k]} onChange={(e) => setConsents((c) => ({ ...c, [k]: e.target.checked }))} />
              {t(`consent.${k}`)}
            </label>
          ))}
          {errors.some((e) => e.key === "write.errors.consent") && <p className="field-error">{t("write.errors.consent")}</p>}
        </fieldset>

        <div className="field">
          <label className="choice">
            <input
              type="checkbox"
              checked={saveDraft}
              onChange={(e) => {
                setSaveDraft(e.target.checked);
                if (!e.target.checked) clearSavedDraft();
              }}
            />
            {t("write.draft.label")}
          </label>
          <p className="hint">{t("write.draft.hint")}</p>
        </div>

        {config.turnstileSiteKey && (
          <div className="field" id="f-bot" tabIndex={-1}>
            <p className="label">{t("write.bot.label")}</p>
            <Turnstile siteKey={config.turnstileSiteKey} language={locale} onToken={setToken} resetSignal={resetSignal} />
            <ErrorText field="f-bot" />
          </div>
        )}

        {submitError && (
          <div className="notice notice-error" role="alert">
            <p>{submitError}</p>
          </div>
        )}

        {familyOnly && (
          <div className="notice" role="alert">
            <p>
              <strong>{t("write.familyOnly.title")}</strong>
            </p>
            <p>{t("write.familyOnly.body")}</p>
            {familyOnly.length > 0 && <p className="small muted">{t("write.familyOnly.reasons", { reasons: familyOnly.map((r) => r.replace(/_/g, " ")).join(", ") })}</p>}
            {familyOnlyAccepted ? (
              <p>{t("write.familyOnly.next")}</p>
            ) : (
              <button
                type="button"
                className="button"
                onClick={() => {
                  if (lineageMode === "none") chooseLineage("new");
                  setSeal(true);
                  setFamilyOnlyAccepted(true);
                  requestAnimationFrame(() => lineageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
                }}
              >
                {t("write.familyOnly.action")}
              </button>
            )}
          </div>
        )}

        <div aria-live="polite" className="status-line">
          {phase === "deriving" && t("write.deriving")}
          {phase === "sending" && t("write.submitting")}
        </div>

        <button type="submit" className="button button-primary" disabled={busy || !network}>
          {t("write.submit")}
        </button>
      </form>
    </section>
  );
}
