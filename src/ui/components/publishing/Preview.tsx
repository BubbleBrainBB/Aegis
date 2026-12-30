import { useLayoutEffect, useRef, useState } from 'react';
import { type Platform, type Ratio, type Template } from '../../../shared/publishing';
import { element, wechat, type Prepared } from './article';
import { makeCards, type Card } from './cards';
import { Pager } from './controls';

export function useLayout(article: Prepared, k: Platform, theme: Template, ratio: Ratio) {
  const [layout, setLayout] = useState<{ cards: Card[]; paper: HTMLElement | null; error: string }>({
    cards: [],
    paper: null,
    error: '',
  });
  // Pagination needs a real layout pass. Keep measurement out of React render.
  useLayoutEffect(() => {
    try {
      const cards = k === 'rednote' ? makeCards(article, theme, ratio) : [];
      const paper = k === 'wechat' ? wechat(article, theme) : null;
      setLayout({ cards, paper, error: '' });
    } catch (e) {
      setLayout({ cards: [], paper: null, error: String(e) });
    }
  }, [article, k, theme, ratio]);
  return layout;
}

export function Sheet({ node, zoom, wide = false }: { node: HTMLElement; zoom?: number; wide?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const parent = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const card = !!node.style.height;
  const width = card ? 300 : 375;
  const height = parseFloat(node.style.height);
  useLayoutEffect(() => {
    const el = host.current!,
      container = parent.current!;
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    const content = node.cloneNode(true) as HTMLElement;
    let resetLabel: ReturnType<typeof setTimeout> | undefined;
    if (card) {
      content.style.transformOrigin = '0 0';
      content.style.transform = 'scale(var(--scale-card))';
    } else {
      const reset = document.createElement('style');
      reset.textContent = `
        #article>*:first-child{padding-top:0!important;background:transparent!important}
        #head::before{content:"";position:absolute;inset:-6px -10px 10px -10px;border-radius:8px;background:rgba(0,0,0,.035);opacity:0}
        #head:hover::before{opacity:1}
        #head button{position:absolute;right:-4px;bottom:-4px;opacity:0;pointer-events:none;height:22px;padding:0 8px;
          border-radius:6px;background:#fff;border:1px solid #D9D9DC;box-shadow:0 1px 3px rgba(0,0,0,.08);
          font:12px -apple-system,BlinkMacSystemFont,sans-serif;color:#1D1D1F;cursor:default}
        #head:hover button,#head button:focus-visible{opacity:1;pointer-events:auto}
        #head button:active{background:#F2F2F4}`;
      const head = content.querySelector('#head')!;
      const title = head.querySelector('h1')!.textContent!;
      const copy = element('button', '', 'Copy title');
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(title);
          copy.textContent = 'Copied';
        } catch {
          copy.textContent = 'Copy failed';
        }
        clearTimeout(resetLabel);
        resetLabel = setTimeout(() => (copy.textContent = 'Copy title'), 1200);
      };
      head.append(copy);
      content.append(reset);
    }
    root.replaceChildren(content);
    const fit = () =>
      setScale(
        Math.min(
          (container.clientWidth - 16) / width,
          card ? (container.clientHeight - 12) / height : 1,
          card ? (wide ? 2 : 1.8) : 1,
        ),
      );
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    fit();
    return () => {
      observer.disconnect();
      clearTimeout(resetLabel);
    };
  }, [node, card, width, height, wide]);
  const factor = zoom ?? Math.max(scale, 0.1);
  return (
    <div
      className={'pub-sheet ' + (card ? 'pub-card' : 'pub-paper')}
      ref={parent}
      onClick={(e) => {
        if (e.nativeEvent.composedPath().some((n) => n instanceof HTMLAnchorElement)) e.preventDefault();
      }}
    >
      <div
        ref={host}
        style={
          card
            ? ({
                width: width * factor,
                height: height * factor,
                overflow: 'hidden',
                '--scale-card': factor,
              } as React.CSSProperties)
            : { width, zoom: factor }
        }
      />
    </div>
  );
}

export function CanvasPreview({
  layout,
  index,
  change,
  wide,
  zoom,
}: {
  layout: ReturnType<typeof useLayout>;
  index: number;
  change: (i: number) => void;
  wide?: boolean;
  zoom?: number;
}) {
  const { paper, cards, error } = layout;
  const current = Math.min(index, cards.length - 1);
  if (!error && !paper && !cards.length) return null;
  return (
    <div className="pub-canvas">
      {error ? (
        <div role="alert">{error}</div>
      ) : paper ? (
        <Sheet node={paper} wide={wide} zoom={zoom} />
      ) : (
        <>
          <Sheet node={cards[current].node} wide={wide} zoom={zoom} />
          <Pager index={current} change={change} total={cards.length} />
        </>
      )}
    </div>
  );
}
