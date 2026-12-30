import type { Block } from '../deck';
export function layoutCards(
  input: {
    deck: { blocks: Block[] };
    template: string;
    ratio: string;
    pageNumbers: boolean;
    author: { name: string; handle: string };
    endCard: { on: boolean; line: string };
  },
  root: ShadowRoot,
  images: Map<string, { w: number; h: number }>,
): string[];
