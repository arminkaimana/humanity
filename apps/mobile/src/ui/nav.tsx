import { createContext, useContext } from "react";

export type Tab = "notes" | "write" | "read" | "guardian" | "settings";

export interface Nav {
  tab: Tab;
  go(tab: Tab): void;
  /** Text handed from Write to a new private note ("Keep it private instead"); consumed by Notes. */
  noteSeed: string | null;
  setNoteSeed(text: string | null): void;
}

export const NavContext = createContext<Nav | null>(null);

export function useNav(): Nav {
  const n = useContext(NavContext);
  if (!n) throw new Error("NavContext missing");
  return n;
}
