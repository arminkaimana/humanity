import { useCallback, useEffect, useRef, useState } from "react";

export type Load<T> = { state: "loading" } | { state: "ok"; value: T } | { state: "error"; error: unknown };

/** Runs an async loader when `deps` change and exposes its state. Stale results are discarded. */
export function useLoad<T>(fn: () => Promise<T>, deps: readonly unknown[] = []): Load<T> & { reload: () => void } {
  const [s, setS] = useState<Load<T>>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let alive = true;
    setS({ state: "loading" });
    fnRef.current().then(
      (value) => alive && setS({ state: "ok", value }),
      (error) => alive && setS({ state: "error", error }),
    );
    return () => {
      alive = false;
    };
   
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { ...s, reload };
}
