import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { LOCALES, LOCALE_NAMES, useI18n, type Locale } from "./i18n";
import { Link, match, useLocation } from "./router";
import { Loading } from "./components/common";
import { config } from "./api";
import Home from "./pages/Home";

const Write = lazy(() => import("./pages/Write"));
const Receipt = lazy(() => import("./pages/Receipt"));
const Explore = lazy(() => import("./pages/Explore"));
const Message = lazy(() => import("./pages/Message"));
const Lineage = lazy(() => import("./pages/Lineage"));
const Network = lazy(() => import("./pages/Network"));
const Verify = lazy(() => import("./pages/Verify"));
const Info = lazy(() => import("./pages/Info"));
const Join = lazy(() => import("./pages/Join"));
const Admin = lazy(() => import("./pages/Admin"));

type Theme = "system" | "light" | "dark";
const THEME_KEY = "humanity.theme";

function readTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === "light" || v === "dark") return v;
  } catch {
    /* storage unavailable */
  }
  return "system";
}

function applyTheme(theme: Theme) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

interface Route {
  pattern: string;
  render: (p: Record<string, string>) => JSX.Element;
}

const routes: Route[] = [
  { pattern: "/", render: () => <Home /> },
  { pattern: "/write", render: () => <Write /> },
  { pattern: "/receipt", render: () => <Receipt /> },
  { pattern: "/explore", render: () => <Explore /> },
  { pattern: "/message/:id", render: (p) => <Message id={p.id!} /> },
  { pattern: "/family", render: () => <Lineage /> },
  { pattern: "/network", render: () => <Network /> },
  { pattern: "/verify", render: () => <Verify /> },
  { pattern: "/join", render: () => <Join /> },
  { pattern: "/guardians", render: () => <Join /> },
  { pattern: "/about", render: () => <Info page="about" /> },
  { pattern: "/privacy", render: () => <Info page="privacy" /> },
  { pattern: "/admin", render: () => <Admin /> },
];

function NotFound() {
  const { t } = useI18n();
  return (
    <section className="page narrow">
      <h1>{t("notfound.title")}</h1>
      <p>{t("notfound.body")}</p>
      <p>
        <Link href="/">{t("nav.home")}</Link>
      </p>
    </section>
  );
}

const NAV: { href: string; key: Parameters<ReturnType<typeof useI18n>["t"]>[0] }[] = [
  { href: "/write", key: "nav.write" },
  { href: "/explore", key: "nav.explore" },
  { href: "/family", key: "nav.family" },
  { href: "/network", key: "nav.network" },
  { href: "/verify", key: "nav.verify" },
  { href: "/join", key: "nav.join" },
  { href: "/about", key: "nav.about" },
];

export default function App() {
  const { t, locale, setLocale } = useI18n();
  const loc = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const first = useRef(true);

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    mainRef.current?.focus();
  }, [loc.pathname]);

  let page: JSX.Element = <NotFound />;
  for (const r of routes) {
    const p = match(r.pattern, loc.pathname);
    if (p) {
      page = r.render(p);
      break;
    }
  }

  const changeTheme = (v: Theme) => {
    setTheme(v);
    try {
      if (v === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, v);
    } catch {
      /* storage unavailable */
    }
  };

  return (
    <>
      <a className="skip-link" href="#main">
        {t("nav.skip")}
      </a>
      <header className="site-header no-print">
        <div className="header-inner">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-name">{t("app.name")}</span>
            <span className="brand-tagline">{t("app.tagline")}</span>
          </Link>
          <div className="header-controls">
            <label className="compact-select">
              <span className="visually-hidden">{t("lang.label")}</span>
              <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)} aria-label={t("lang.label")}>
                {LOCALES.map((l) => (
                  <option key={l} value={l} lang={l}>
                    {LOCALE_NAMES[l]}
                  </option>
                ))}
              </select>
            </label>
            <label className="compact-select">
              <span className="visually-hidden">{t("theme.label")}</span>
              <select value={theme} onChange={(e) => changeTheme(e.target.value as Theme)} aria-label={t("theme.label")}>
                <option value="system">{t("theme.system")}</option>
                <option value="light">{t("theme.light")}</option>
                <option value="dark">{t("theme.dark")}</option>
              </select>
            </label>
          </div>
        </div>
        <nav aria-label={t("nav.primary")} className="site-nav">
          <ul>
            {NAV.map((n) => (
              <li key={n.href}>
                <Link href={n.href} aria-current={loc.pathname === n.href || (n.href !== "/" && loc.pathname.startsWith(`${n.href}/`)) ? "page" : undefined}>
                  {t(n.key)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main id="main" ref={mainRef} tabIndex={-1}>
        <Suspense fallback={<div className="page"><Loading /></div>}>{page}</Suspense>
      </main>
      <footer className="site-footer no-print">
        <p className="motto">{t("app.motto")}</p>
        <p>{t("footer.statement")}</p>
        <p className="muted">{t("footer.text")}</p>
        <ul className="footer-links">
          <li>
            <Link href="/privacy">{t("nav.privacy")}</Link>
          </li>
          <li>
            <Link href="/receipt">{t("nav.receipt")}</Link>
          </li>
          <li>
            <Link href="/join#guardian">{t("nav.guardians")}</Link>
          </li>
          {config.repositoryUrl && (
            <li>
              <a href={config.repositoryUrl} rel="noopener noreferrer">
                {t("footer.repo")}
              </a>
            </li>
          )}
        </ul>
      </footer>
    </>
  );
}

