import { createContext, useContext } from "react";

export type Tab = "chats" | "notes" | "write" | "read" | "guardian" | "settings";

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
  /** A letter link opened from outside the app (humanity://letter/…), consumed by the letters pane. */
  letterRef: string | null;
  /** Text of a note being turned into a letter, consumed by the letters pane. */
  letterSeed: string | null;
  setLetterSeed(text: string | null): void;
  setLetterRef(ref: string | null): void;
  /** A contact link opened from outside the app (humanity://contact/…), consumed by Chats. */
  contactRef: string | null;
  setContactRef(ref: string | null): void;
  /** A chat to open, from a tapped notification; consumed by Chats. */
  chatRef: string | null;
  setChatRef(id: string | null): void;
}

export const NavContext = createContext<Nav | null>(null);

export function useNav(): Nav {
  const n = useContext(NavContext);
  if (!n) throw new Error("NavContext missing");
  return n;
}
