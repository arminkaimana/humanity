/**
 * Design tokens. Palette of SPECIFICATION Section 6.1 and its tints only. Text tokens meet WCAG 2.2 AA (4.5:1) on
 * every surface they are used on; borders and indicators meet 3:1 (non-text contrast). Gold is a fill or a rule,
 * never text on ivory; `accentText` is the gold that may be used for words.
 */
import { Platform } from "react-native";

export const PALETTE = { space: "#080C12", archive: "#172333", ivory: "#F4F0E8", gold: "#C4A76D", slate: "#8290A0" } as const;

export interface Theme {
  dark: boolean;
  bg: string;
  /** Quiet, sunk areas (search field, skeletons). */
  surface1: string;
  /** Raised groups, sheets. */
  surface2: string;
  text: string;
  text2: string;
  text3: string;
  hairline: string;
  /** Input and control borders (3:1). */
  border: string;
  accent: string;
  accentText: string;
  onAccent: string;
  /** Selected states: tab indicator, checked boxes (3:1). */
  indicator: string;
  onIndicator: string;
  trackOn: string;
  danger: string;
  bannerBg: string;
  bannerText: string;
  bannerLabel: string;
}

export const LIGHT: Theme = {
  dark: false,
  bg: PALETTE.ivory,
  surface1: "#ECE6DA",
  surface2: "#FBF9F4",
  text: PALETTE.space,
  text2: "#3E4A59",
  text3: "#5A6574",
  hairline: "#D9D1C1",
  border: "#9A8F78",
  accent: PALETTE.gold,
  accentText: "#7A6332",
  onAccent: PALETTE.space,
  indicator: PALETTE.space,
  onIndicator: PALETTE.ivory,
  trackOn: PALETTE.archive,
  danger: "#9A2E22",
  bannerBg: PALETTE.archive,
  bannerText: PALETTE.ivory,
  bannerLabel: PALETTE.gold,
};

export const DARK: Theme = {
  dark: true,
  bg: PALETTE.space,
  surface1: "#101823",
  surface2: PALETTE.archive,
  text: PALETTE.ivory,
  text2: "#B4BDC8",
  text3: PALETTE.slate,
  hairline: "#233246",
  border: "#4A5D78",
  accent: PALETTE.gold,
  accentText: PALETTE.gold,
  onAccent: PALETTE.space,
  indicator: PALETTE.gold,
  onIndicator: PALETTE.space,
  trackOn: PALETTE.slate,
  danger: "#E0A39A",
  bannerBg: PALETTE.archive,
  bannerText: PALETTE.ivory,
  bannerLabel: PALETTE.gold,
};

/** 4-based spacing scale. */
export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export const RADIUS = { control: 10, group: 12, button: 12 } as const;

/**
 * Serif for titles and memory text: Source Serif 4 (Adobe, SIL Open Font License 1.1), bundled in assets/fonts and
 * loaded before the first screen. Three optical sizes: Text for reading, Subhead for titles, Display for the large
 * screen titles. Lining numerals by default, so "0" never reads as "o"; covers Latin, Cyrillic and Greek. Family
 * names equal the PostScript names, so the same names work in Expo Go (loaded at run time) and in native builds
 * (embedded by the expo-font config plugin). For scripts the font lacks, the system falls back per glyph.
 */
export const FONT_FILES = {
  "SourceSerif4-Regular": require("../../assets/fonts/SourceSerif4-Regular.ttf"),
  "SourceSerif4Subhead-Semibold": require("../../assets/fonts/SourceSerif4Subhead-Semibold.ttf"),
  "SourceSerif4Display-Semibold": require("../../assets/fonts/SourceSerif4Display-Semibold.ttf"),
} as const;
export const SERIF = "SourceSerif4-Regular";
const SERIF_SUBHEAD = "SourceSerif4Subhead-Semibold";
const SERIF_DISPLAY = "SourceSerif4Display-Semibold";
export const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

export const TYPE = {
  display: { fontFamily: SERIF_DISPLAY, fontSize: 32, lineHeight: 38, letterSpacing: -0.3, fontVariant: ["lining-nums" as const] },
  title: { fontFamily: SERIF_SUBHEAD, fontSize: 22, lineHeight: 28, fontVariant: ["lining-nums" as const] },
  label: { fontSize: 13, lineHeight: 18, fontWeight: "600" as const },
  body: { fontSize: 17, lineHeight: 24 },
  secondary: { fontSize: 15, lineHeight: 21 },
  meta: { fontSize: 13, lineHeight: 18, fontVariant: ["tabular-nums" as const] },
  memory: { fontFamily: SERIF, fontSize: 19, lineHeight: 30, fontVariant: ["lining-nums" as const] },
  mono: { fontFamily: MONO, fontSize: 12, lineHeight: 18 },
} as const;

const RTL_LANGUAGES = new Set(["ar", "he", "fa", "ur", "yi", "ps", "sd", "ug", "dv"]);
/** Direction of a memory's text from its language, never from the interface language. */
export function directionOf(language: string): "rtl" | "ltr" {
  return RTL_LANGUAGES.has(language.split("-")[0]!.toLowerCase()) ? "rtl" : "ltr";
}
