const visiblePaint = (v: string | undefined) => !!v && !["none", "transparent", "rgba(0, 0, 0, 0)"].includes(v);

/**
 * Whether a layer draws a box of its own: a fill, a background image or a
 * border (a button always does). Such a layer reads as a block even when all
 * it holds is text: a badge, a chip, a button. It gets the fill and border
 * tools, and its handles size the box instead of only wrapping the text.
 */
export function paintsOwnBox(styles: Readonly<Record<string, string>> | undefined, tag?: string): boolean {
  if (tag === "button") return true;
  if (!styles) return false;
  return (
    visiblePaint(styles["background-color"]) ||
    visiblePaint(styles["background-image"]) ||
    parseFloat(styles["border-top-width"] ?? "") > 0
  );
}
