/** Palette of SPECIFICATION Section 6.1, in a light and a dark theme with WCAG 2.2 AA contrast for text. */
export const PALETTE = { space: "#080C12", archive: "#172333", ivory: "#F4F0E8", gold: "#C4A76D", slate: "#8290A0" } as const;

export interface Theme {
  dark: boolean;
  bg: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  onAccent: string;
  danger: string;
  warningBg: string;
}

export const DARK: Theme = {
  dark: true,
  bg: PALETTE.space,
  surface: PALETTE.archive,
  text: PALETTE.ivory,
  muted: PALETTE.slate,
  border: "#2A3A50",
  accent: PALETTE.gold,
  onAccent: PALETTE.space,
  danger: "#E0A39A",
  warningBg: "#2B2618",
};

export const LIGHT: Theme = {
  dark: false,
  bg: PALETTE.ivory,
  surface: "#FBF9F4",
  text: PALETTE.space,
  // Slate itself is too light for small text on ivory; this darker slate keeps AA contrast.
  muted: "#4F5B6A",
  border: "#D8D0BF",
  accent: PALETTE.gold,
  onAccent: PALETTE.space,
  danger: "#9A2E22",
  warningBg: "#EFE4C8",
};

export const SPACE = 16;
