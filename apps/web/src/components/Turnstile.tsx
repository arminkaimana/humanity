import { useEffect, useRef } from "react";

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id?: string): void;
  remove(id?: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SCRIPT;
      s.async = true;
      s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile unavailable")));
      s.onerror = () => {
        loading = null;
        reject(new Error("Turnstile could not be loaded"));
      };
      document.head.appendChild(s);
    });
  }
  return loading;
}

/** Cloudflare Turnstile widget, rendered only when a site key is configured. */
export function Turnstile({ siteKey, language, onToken, resetSignal }: { siteKey: string; language: string; onToken: (token: string | null) => void; resetSignal: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  const cb = useRef(onToken);
  cb.current = onToken;

  useEffect(() => {
    let cancelled = false;
    loadTurnstile().then(
      (api) => {
        if (cancelled || !ref.current) return;
        id.current = api.render(ref.current, {
          sitekey: siteKey,
          language,
          callback: (token: string) => cb.current(token),
          "expired-callback": () => cb.current(null),
          "error-callback": () => cb.current(null),
        });
      },
      () => cb.current(null),
    );
    return () => {
      cancelled = true;
      if (id.current && window.turnstile) window.turnstile.remove(id.current);
      id.current = null;
    };
  }, [siteKey, language]);

  useEffect(() => {
    if (resetSignal > 0 && id.current && window.turnstile) {
      window.turnstile.reset(id.current);
      cb.current(null);
    }
  }, [resetSignal]);

  return <div ref={ref} className="turnstile" />;
}
