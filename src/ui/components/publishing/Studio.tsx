import { useEffect, useRef, useState } from 'react';
import { platformName, platforms, selected, templates, type Platform, type Template } from '../../../shared/publishing';
import { ChevronLeft, Copy, Download, Palette, Pencil, Settings, X } from '../icons';
import { TemplateEditor } from '../design/TemplateEditor';
import { prepare, type Prepared, type Article } from './article';
import { saveCanvas } from './canvas';
import { renderCard } from './cards';
import { usePublishing } from './preferences';
import { Aspect, Modal, PlatformLabel, ThemeSelect } from './controls';
import { CanvasPreview, useLayout } from './Preview';

type Props = {
  platform: Platform;
  article?: Article;
  manage: boolean;
  activePageId?: string | null;
  onBack: () => void;
  onSettings: () => void;
};

async function currentArticle(active?: string | null): Promise<Article> {
  const id =
    active ??
    (await window.electron.pages.list()).filter((p) => p.title).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
  if (!id) throw new Error('Create a page to preview its layout.');
  const [doc, files] = await Promise.all([
    window.electron.pages.read(id),
    window.electron.pages.files(id).catch(() => null),
  ]);
  if (!doc) throw new Error('Page unavailable.');
  return { title: doc.title, date: doc.updatedAt, content: doc.content, files };
}

export default function Studio(props: Props) {
  const { article, activePageId } = props;
  // Keep Reader mounted when retrying images for the same article. Its caption,
  // template choice and reading position may all contain unsaved edits.
  const [loaded, setLoaded] = useState<Pick<Props, 'article' | 'activePageId'> & { data: Prepared }>();
  const data = loaded && loaded.article === article && loaded.activePageId === activePageId ? loaded.data : undefined;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    setError('');
    setLoading(true);
    (async () => {
      const source = article ?? (await currentArticle(activePageId));
      await document.fonts.ready;
      const prepared = await prepare(source, signal);
      if (!signal.aborted) setLoaded({ article, activePageId, data: prepared });
    })()
      .catch((e) => {
        if (!signal.aborted) setError(String(e));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [article, activePageId, attempt]);
  const retry = () => setAttempt((n) => n + 1);
  if (!data)
    return (
      <Modal label="Publishing" small onBack={props.onBack}>
        <header>
          <strong>Publishing</strong>
          <button aria-label="Close" className="pub-icon" onClick={props.onBack}>
            <X size={16} />
          </button>
        </header>
        <div className="pub-loading">
          {error || 'Preparing preview…'}
          {error && (
            <button className="pub-button" onClick={retry}>
              Retry
            </button>
          )}
        </div>
      </Modal>
    );
  return <Reader {...props} data={data} retry={retry} loading={loading} loadError={error} />;
}

// Native macOS fullscreen does not match the renderer's display-mode media query.
export function useWindowControlsInset(active: boolean) {
  const [fullScreen, setFullScreen] = useState(false);
  const mac = active && /Mac/.test(navigator.platform);
  useEffect(() => {
    if (!mac) return;
    let pending = true;
    const unsubscribe = window.electron.onWindowShellState?.((state) => {
      pending = false;
      setFullScreen(state.fullScreen);
    });
    void window.electron
      .getWindowShellState?.()
      .then((state) => {
        if (pending) setFullScreen(state.fullScreen);
      })
      .catch(() => undefined);
    return () => {
      pending = false;
      unsubscribe?.();
    };
  }, [mac]);
  return mac && !fullScreen;
}

function Reader({
  article,
  platform,
  manage,
  data,
  onBack,
  onSettings,
  retry,
  loading,
  loadError,
}: Props & { data: Prepared; retry: () => void; loading: boolean; loadError: string }) {
  const { prefs } = usePublishing();
  const [k, setK] = useState(platform);
  const [choices, setChoices] = useState({ ...prefs.selected });
  // Native macOS selects can match :focus-visible even after a mouse selection.
  const [pointerFocus, setPointerFocus] = useState(false);
  const [index, setIndex] = useState(0);
  const [manager, setManager] = useState(false);
  const [editing, setEditing] = useState(false);
  const windowControlsInset = useWindowControlsInset(!manage || editing);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const nav = useRef<HTMLElement>(null);
  // Refresh the generated text after missing images load, but never replace a draft.
  const [captionDraft, setCaptionDraft] = useState<string>();
  const note = captionDraft ?? data.text;
  const theme = templates(prefs, k).find((t) => t.id === choices[k]) ?? selected(prefs, k);
  const layout = useLayout(data, k, theme, prefs.ratio);
  const { cards, paper } = layout;
  const current = Math.max(0, Math.min(index, cards.length - 1));
  useEffect(() => {
    nav.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  }, [current, cards]);
  const disabled = !!layout.error || !!data.missing.length || busy;
  function choose(id: string) {
    setChoices((prev) => ({ ...prev, [k]: id }));
    setStatus('');
    setError('');
  }
  function saved(t: Template) {
    setEditing(false);
    if (!manage && !manager) choose(t.id);
    setStatus('Saved · ' + t.name);
  }
  useEffect(() => {
    if (!status) return;
    if (busy) return;
    const timer = setTimeout(() => setStatus(''), 3000);
    return () => clearTimeout(timer);
  }, [status, busy]);
  useEffect(() => {
    if (editing || !cards.length) return;
    const flip = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLInputElement
      )
        return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        setIndex(Math.max(0, Math.min(cards.length - 1, current + (e.key === 'ArrowLeft' ? -1 : 1))));
      }
    };
    document.addEventListener('keydown', flip, true);
    return () => document.removeEventListener('keydown', flip, true);
  }, [cards, current, editing]);
  async function run(fn: () => Promise<string>, exportsLayout: boolean) {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await fn();
      // A cancelled folder picker, failed copy, caption-only copy or passive
      // preview is not a completed layout export.
      if (result && article?.pageId && exportsLayout) {
        try {
          await saveCanvas({
            pageId: article.pageId, platform: k, template: theme, index: current,
            ratio: prefs.ratio, source: data.source,
          }, layout);
        } catch (e) {
          setError(result + ' · Canvas not saved: ' + String(e));
          return;
        }
      }
      setStatus(result);
    } catch (e) {
      setStatus('');
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    if (k === 'rednote') {
      await navigator.clipboard.writeText(note);
      return 'Caption copied';
    }
    if (!paper) throw new Error('Preview not ready.');
    const result = await window.electron.writeWechatClipboardHtml({
      html: paper.querySelector('#article > section')!.outerHTML,
    });
    if (!result.ok) throw new Error(result.error || 'Clipboard unavailable.');
    return 'Formatting copied';
  }
  async function exportImages() {
    const images: Uint8Array[] = [];
    let bytes = 0;
    for (const card of cards) {
      setStatus('Rendering ' + (images.length + 1) + ' / ' + cards.length);
      const image = await renderCard(card);
      bytes += image.byteLength;
      if (bytes > 256 * 1024 * 1024) throw new Error('Export exceeds 256 MB.');
      images.push(image);
    }
    setStatus('Choose a folder…');
    const folder = await window.electron.pages.exportCards(data.title, images);
    return folder ? 'Saved ' + images.length + ' images to ' + folder : '';
  }
  const notice = (
    <>
      {data.missing.length > 0 ? (
        <div className="pub-notice" role="alert">
          {loadError || `${data.missing.length} image(s) unavailable.`}{' '}
          <button disabled={loading} onClick={retry}>
            {loading ? 'Retrying…' : 'Retry'}
          </button>
        </div>
      ) : error ? (
        <div role="alert" className="pub-notice">
          {error}
        </div>
      ) : status ? (
        <div role="status" className="pub-notice">
          {status}
        </div>
      ) : null}
    </>
  );
  const back = () => {
    if (!busy) onBack();
  };
  const managerBack = () => (manager ? setManager(false) : onBack());
  const view = (
    <Modal small label="Manage templates" onBack={managerBack}>
      <header>
        <strong>{theme.name}</strong>
        <PlatformLabel platform={k} />
        <button aria-label="Edit template" className="pub-icon pub-pencil" onClick={() => setEditing(true)}>
          <Pencil size={16} strokeWidth={1.65} />
          <span role="tooltip">Edit template</span>
        </button>
        <button className="pub-icon" aria-label="Close" onClick={managerBack}>
          <X size={16} strokeWidth={1.65} />
        </button>
      </header>
      <CanvasPreview layout={layout} index={current} change={setIndex} wide />
      {notice}
    </Modal>
  );
  return (
    <>
      {!manage && (
        <Modal label="Export" onBack={back}>
          <header className="pub-export-bar drag-region">
            <div className={windowControlsInset ? 'pub-line window-controls-inset' : 'pub-line'}>
              <button disabled={busy} className="pub-plain no-drag" onClick={back}>
                <ChevronLeft size={16} />
                Pages
              </button>
              <span className="pub-muted">/</span>
              <span className="pub-title" title={data.title}>
                {data.title}
              </span>
            </div>
            <div className="pub-tabs no-drag">
              {platforms
                .filter((p) => prefs.enabled[p])
                .map((p) => (
                  <button
                    disabled={busy}
                    key={p}
                    aria-label={platformName[p]}
                    title={platformName[p]}
                    aria-pressed={p === k}
                    onClick={() => {
                      setK(p);
                      setStatus('');
                      setError('');
                    }}
                  >
                    <PlatformLabel platform={p} />
                  </button>
                ))}
            </div>
            <button disabled={busy} className="pub-plain no-drag" onClick={onSettings}>
              <Settings size={14} />
              Publishing settings
            </button>
          </header>
          <main>
            {!!cards.length && (
              <nav ref={nav}>
                <strong>Pages · {cards.length}</strong>
                {cards.map((card, i) => (
                  <button key={i} aria-current={i === current} onClick={() => setIndex(i)}>
                    <small>{String(i + 1).padStart(2, '0')}</small>
                    <span>{card.label}</span>
                  </button>
                ))}
              </nav>
            )}
            <div className="pub-stage">
              <div className="pub-muted">
                {paper
                  ? 'Mobile preview · 375 px'
                  : (cards[current]?.label ?? 'Preview') + ' · 1080 × ' + (prefs.ratio === '3:4' ? 1440 : 1080) + ' px'}
              </div>
              <CanvasPreview layout={layout} index={current} change={setIndex} />
            </div>
            <aside>
              <section>
                <div className="pub-line">
                  <strong>Template</strong>
                  <button disabled={busy} className="pub-plain" onClick={() => setManager(true)}>
                    Manage templates
                  </button>
                </div>
                <fieldset
                  disabled={busy}
                  className="pub-template-picker"
                  data-pointer-focus={pointerFocus || undefined}
                  onPointerDown={() => setPointerFocus(true)}
                  onKeyDown={() => setPointerFocus(false)}
                  onBlur={() => setPointerFocus(false)}
                >
                  <ThemeSelect platform={k} value={theme.id} onChange={choose} />
                </fieldset>
                <button className="pub-button" disabled={busy} onClick={() => setEditing(true)}>
                  <Palette size={15} />
                  Edit in Design Space
                </button>
              </section>
              <section>
                <strong>{k === 'wechat' ? 'Formatting' : 'Image settings'}</strong>
                {k === 'rednote' && (
                  <div className="pub-line">
                    Ratio
                    <fieldset disabled={busy}>
                      <Aspect onError={setError} />
                    </fieldset>
                  </div>
                )}
                <div className="pub-line">
                  Body
                  <span>
                    {theme.style.font === 'sans' ? 'Sans' : 'Serif'} · {theme.style.size} px
                  </span>
                </div>
                <div className="pub-line">
                  Accent
                  <span>
                    <i style={{ background: theme.style.color }} />
                    {theme.style.color.toUpperCase()}
                  </span>
                </div>
                <div className="pub-line">
                  Spacing<span>{theme.style.spacing} px</span>
                </div>
              </section>
              {k === 'rednote' && (
                <section className="pub-caption">
                  <strong>Caption</strong>
                  <textarea aria-label="Caption" value={note} onChange={(e) => setCaptionDraft(e.target.value)} />
                </section>
              )}
              <section className="pub-actions">
                {data.videos > 0 && (
                  <p className="pub-muted">Videos appear as text. Attach the originals separately.</p>
                )}
                <button
                  className={'pub-button ' + (paper ? 'pub-primary' : '')}
                  disabled={busy || (k === 'wechat' ? disabled : !note.trim())}
                  onClick={() => run(copy, k === 'wechat')}
                >
                  <Copy size={15} />
                  {k === 'wechat' ? 'Copy formatting' : 'Copy caption'}
                </button>
                {k === 'rednote' && (
                  <button
                    className="pub-button pub-primary"
                    disabled={disabled || !cards.length}
                    onClick={() => run(exportImages, true)}
                  >
                    <Download size={15} />
                    Export {cards.length} images
                  </button>
                )}
              </section>
            </aside>
          </main>
          {notice}
        </Modal>
      )}
      {(manage || manager) && view}
      {editing && (
        <TemplateEditor
          key={k + theme.id}
          windowControlsInset={windowControlsInset}
          article={data}
          imageRetry={{ retry, loading, error: loadError }}
          pageId={article?.pageId}
          platform={k}
          template={theme}
          index={current}
          origin={manage || manager ? 'Manage templates' : 'Preview'}
          onBack={() => setEditing(false)}
          onSave={saved}
        />
      )}
    </>
  );
}
