/** How far a comment card stands from the next one, and from the top of the page. */
export const COMMENT_CARD_GAP = 8;
export const COMMENT_CARD_EDGE = 12;

/**
 * Where comment cards in the margin go: each beside its passage (`want`), the
 * open one exactly there, the others moved up or down as far as needed to
 * stay clear of it and of each other. No card goes above the top of the page:
 * there the open one gives way too.
 */
export function stackCommentCards(
  cards: Array<{ id: string; want: number; height: number }>,
  activeId: string | null,
  gap = COMMENT_CARD_GAP,
  floor = COMMENT_CARD_EDGE,
): Record<string, number> {
  const sorted = [...cards].sort((a, b) => a.want - b.want);
  const tops = sorted.map((card) => card.want);
  const active = sorted.findIndex((card) => card.id === activeId);
  for (let index = active - 1; index >= 0; index -= 1) {
    tops[index] = Math.min(tops[index], tops[index + 1] - sorted[index].height - gap);
  }
  if (tops.length) tops[0] = Math.max(tops[0], floor);
  for (let index = 1; index < sorted.length; index += 1) {
    tops[index] = Math.max(tops[index], tops[index - 1] + sorted[index - 1].height + gap);
  }
  return Object.fromEntries(sorted.map((card, index) => [card.id, Math.round(tops[index])]));
}
