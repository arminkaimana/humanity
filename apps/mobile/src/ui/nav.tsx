import { createContext, useContext } from "react";

export type Tab = "notes" | "write" | "read" | "guardian" | "settings";

export interface NoteSeed {
  text: string;
  from: "write" | "share";
}

export interface Nav {
  tab: Tab;
  go(tab: Tab): void;
  /**
   * Text that opens as a new private note, consumed by Notes: handed from Write ("Keep it private instead") or shared
   * into the app from another app's share menu.
   */
  noteSeed: NoteSeed | null;
  setNoteSeed(seed: NoteSeed | null): void;
}

export const NavContext = createContext<Nav | null>(null);

export function useNav(): Nav {
  const n = useContext(NavContext);
  if (!n) throw new Error("NavContext missing");
  return n;
}
