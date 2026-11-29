import { useEffect, useState, type FormEvent } from "react";
import { CATEGORIES, type MessageFilters, type MessageSummary } from "@humanity/sdk";
import { client } from "../api";
import { useI18n } from "../i18n";
import { Link, navigate, useLocation } from "../router";
import { COUNTRY_CODES, countryName } from "../lib/countries";
import { RECIPIENT_YEAR_PRESETS } from "../lib/recipient";
import { ErrorNotice, Loading, MessageList, codeLabel } from "../components/common";

const FILTER_KEYS = ["q", "language", "country", "category", "created_year", "recipient_year", "identity", "order", "block"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
type FormState = Record<FilterKey, string>;

function fromSearch(sp: URLSearchParams): FormState {
  return Object.fromEntries(FILTER_KEYS.map((k) => [k, sp.get(k) ?? ""])) as FormState;
}

function toFilters(f: FormState): MessageFilters {
  const int = (v: string) => (/^\d{1,6}$/.test(v) ? Number(v) : undefined);
  return {
    q: f.q.trim() || undefined,
    language: f.language.trim() || undefined,
    country: f.country || undefined,
    category: f.category || undefined,
    created_year: int(f.created_year),
    recipient_year: int(f.recipient_year),
    identity: f.identity === "anonymous" || f.identity === "named" ? f.identity : undefined,
    order: f.order === "asc" ? "asc" : undefined,
    block: int(f.block),
    limit: 20,
  };
}

export default function Explore() {
  const { t, locale } = useI18n();
  const loc = useLocation();
  const searchKey = loc.search.toString();
  const [form, setForm] = useState<FormState>(() => fromSearch(loc.search));
  const [items, setItems] = useState<MessageSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [randomNone, setRandomNone] = useState(false);
  const [idInput, setIdInput] = useState("");
  const [idError, setIdError] = useState(false);

  const run = (append: boolean, after: string | null) => {
    setLoading(true);
    setError(null);
    const filters = toFilters(fromSearch(new URLSearchParams(searchKey)));
    client.messages({ ...filters, cursor: after ?? undefined }).then(
      (page) => {
        setItems((prev) => (append ? [...prev, ...page.items] : page.items));
        setCursor(page.next_cursor);
        setLoading(false);
      },
      (e) => {
        setError(e);
        setLoading(false);
      },
    );
  };

  useEffect(() => {
    setForm(fromSearch(new URLSearchParams(searchKey)));
    run(false, null);
  }, [searchKey]);

  const apply = (f: FormState) => {
    const sp = new URLSearchParams();
    for (const k of FILTER_KEYS) if (f[k].trim()) sp.set(k, f[k].trim());
    const qs = sp.toString();
    navigate(`/explore${qs ? `?${qs}` : ""}`);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    apply(form);
  };
  const set = (k: FilterKey, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const random = async () => {
    setRandomNone(false);
    try {
      const r = await client.randomMessage();
      if (r.message) navigate(`/message/${r.message.message_id}`);
      else setRandomNone(true);
    } catch (e) {
      setError(e);
    }
  };

  const openId = (e: FormEvent) => {
    e.preventDefault();
    const id = idInput.trim().toLowerCase();
    if (/^[0-9a-f]{64}$/.test(id)) navigate(`/message/${id}`);
    else setIdError(true);
  };

  const empty = Object.fromEntries(FILTER_KEYS.map((k) => [k, ""])) as FormState;

  return (
    <section className="page">
      <h1>{t("explore.title")}</h1>
      <p className="lead">{t("explore.intro")}</p>

      <div className="explore-layout">
        <aside className="explore-side">
          <form className="form filters" onSubmit={onSubmit} role="search" aria-labelledby="filters-title">
            <h2 id="filters-title" className="h4">
              {t("explore.filters")}
            </h2>
            <div className="field">
              <label htmlFor="x-q">{t("explore.q")}</label>
              <input id="x-q" type="search" dir="auto" value={form.q} onChange={(e) => set("q", e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="x-lang">{t("explore.language")}</label>
              <input id="x-lang" type="text" className="short" spellCheck={false} placeholder="en, ru, es…" value={form.language} onChange={(e) => set("language", e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="x-country">{t("explore.country")}</label>
              <select id="x-country" value={form.country} onChange={(e) => set("country", e.target.value)}>
                <option value="">{t("explore.any")}</option>
                {COUNTRY_CODES.map((c) => ({ c, n: countryName(c, locale) }))
                  .sort((a, b) => a.n.localeCompare(b.n, locale))
                  .map(({ c, n }) => (
                    <option key={c} value={c}>
                      {n}
                    </option>
                  ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="x-cat">{t("explore.category")}</label>
              <select id="x-cat" value={form.category} onChange={(e) => set("category", e.target.value)}>
                <option value="">{t("explore.any")}</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {codeLabel(t, "category", c)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="x-cy">{t("explore.createdYear")}</label>
              <input id="x-cy" type="text" inputMode="numeric" className="short" value={form.created_year} onChange={(e) => set("created_year", e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="x-ry">{t("explore.recipientYear")}</label>
              <input id="x-ry" type="text" inputMode="numeric" className="short" value={form.recipient_year} onChange={(e) => set("recipient_year", e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="x-block">{t("explore.block")}</label>
              <input id="x-block" type="text" inputMode="numeric" className="short" value={form.block} onChange={(e) => set("block", e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="x-id">{t("explore.identity")}</label>
              <select id="x-id" value={form.identity} onChange={(e) => set("identity", e.target.value)}>
                <option value="">{t("explore.identity.any")}</option>
                <option value="anonymous">{t("explore.identity.anonymous")}</option>
                <option value="named">{t("explore.identity.named")}</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="x-order">{t("explore.order")}</label>
              <select id="x-order" value={form.order} onChange={(e) => set("order", e.target.value)}>
                <option value="">{t("explore.order.desc")}</option>
                <option value="asc">{t("explore.order.asc")}</option>
              </select>
            </div>
            <div className="button-row">
              <button type="submit" className="button button-primary">
                {t("explore.apply")}
              </button>
              <button type="button" className="button button-secondary" onClick={() => apply(empty)}>
                {t("explore.reset")}
              </button>
            </div>
          </form>

          <section className="side-block" aria-labelledby="gen-title">
            <h2 id="gen-title" className="h4">
              {t("explore.byGeneration")}
            </h2>
            <ul className="plain">
              {RECIPIENT_YEAR_PRESETS.map((y) => (
                <li key={y}>
                  <Link href={`/explore?recipient_year=${y}`}>{t("recipient.future_year", { year: y })}</Link>
                </li>
              ))}
            </ul>
          </section>

          <section className="side-block">
            <button type="button" className="button button-secondary" onClick={random}>
              {t("explore.random")}
            </button>
            <p className="hint">{t("explore.randomNote")}</p>
            {randomNone && <p role="status">{t("explore.randomNone")}</p>}
          </section>

          <form className="form side-block" onSubmit={openId}>
            <h2 className="h4">{t("explore.byId")}</h2>
            <div className="field">
              <label htmlFor="x-mid">{t("explore.idLabel")}</label>
              <input
                id="x-mid"
                type="text"
                spellCheck={false}
                className="mono"
                value={idInput}
                onChange={(e) => {
                  setIdInput(e.target.value);
                  setIdError(false);
                }}
                aria-invalid={idError || undefined}
                aria-describedby={idError ? "x-mid-err" : undefined}
              />
              {idError && (
                <p id="x-mid-err" className="field-error">
                  {t("explore.idInvalid")}
                </p>
              )}
            </div>
            <button type="submit" className="button button-secondary">
              {t("explore.open")}
            </button>
          </form>
        </aside>

        <section className="explore-results" aria-labelledby="results-title" aria-busy={loading}>
          <h2 id="results-title">{t("explore.results")}</h2>
          {error !== null && <ErrorNotice error={error} onRetry={() => run(false, null)} />}
          {!loading && !error && items.length === 0 && <p className="empty">{t("explore.empty")}</p>}
          <MessageList items={items} />
          <div aria-live="polite">{loading && <Loading />}</div>
          {cursor && !loading && (
            <button type="button" className="button button-secondary" onClick={() => run(true, cursor)}>
              {t("common.loadMore")}
            </button>
          )}
        </section>
      </div>
    </section>
  );
}
