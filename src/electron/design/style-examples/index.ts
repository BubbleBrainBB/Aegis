import type { StyleExample, StyleExamplePair } from "./types";
import { warmPaper } from "./warm-paper";
import { quietSlate } from "./quiet-slate";
import { forestNight } from "./forest-night";
import { citrusPop } from "./citrus-pop";
import { editorialMono } from "./editorial-mono";
import { lavenderHaze } from "./lavender-haze";
import { swissGrid } from "./swiss-grid";
import { midnightInk } from "./midnight-ink";
import { terracotta } from "./terracotta";
import { mintFresh } from "./mint-fresh";

export type { StyleExample, StyleExamplePair };
export type StylePlatform = "web" | "mobile";
export const STYLE_PLATFORMS: readonly StylePlatform[] = ["web", "mobile"];

/** Each built-in style's own example screens, by style id. */
export const STYLE_EXAMPLES: Record<string, StyleExamplePair> = {
  "warm-paper": warmPaper,
  "quiet-slate": quietSlate,
  "forest-night": forestNight,
  "citrus-pop": citrusPop,
  "editorial-mono": editorialMono,
  "lavender-haze": lavenderHaze,
  "swiss-grid": swissGrid,
  "midnight-ink": midnightInk,
  terracotta,
  "mint-fresh": mintFresh,
};

/** The name design_resources knows a style's example by. */
export const styleExampleId = (platform: StylePlatform) => `example-${platform}`;

/** A style's example for a design_resources template name, if it is one. */
export function styleExampleFor(styleId: string, name: string | undefined): { platform: StylePlatform; example: StyleExample } | null {
  const platform = STYLE_PLATFORMS.find((p) => styleExampleId(p) === (name ?? "").toLowerCase());
  const example = platform && STYLE_EXAMPLES[styleId]?.[platform];
  return platform && example ? { platform, example } : null;
}
