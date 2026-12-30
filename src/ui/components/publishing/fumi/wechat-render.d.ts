export function renderArticle(
  markdown: string,
  options: { inputPath: string; theme: string },
  theme: { styles: Record<string, string> },
  image: (source: string) => string,
): { html: string; title: string };
