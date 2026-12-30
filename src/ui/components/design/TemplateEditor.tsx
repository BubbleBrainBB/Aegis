import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  builtins,
  parseTemplateStyle,
  type PublishingWrite,
  platformName,
  saveTemplate,
  type Platform,
  type Template,
  type TemplateStyle,
} from '../../../shared/publishing';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { ArrowLeft, Redo2, Undo2, X } from '../icons';
import type { Prepared } from '../publishing/article';
import { saveCanvas } from '../publishing/canvas';
import { useLayout } from '../publishing/Preview';
import { Modal } from '../publishing/controls';
import { usePublishing } from '../publishing/preferences';
import { Section, Row, Icons, icon } from './InspectorControls';
import { ColorSwatch } from './ColorSwatch';
import { TemplateAgentDock } from './TemplateAgentDock';
import { TemplateCanvas } from './TemplateCanvas';
import { InspectorResizer, useInspectorWidth } from './InspectorResizer';
import { DesignToolButton, type DockCorner } from './DesignChrome';
import './design.css';
import './design-claude.css';

interface Props {
  article: Prepared;
  pageId?: string;
  ratio?: PublishingWrite['ratio'];
  expected?: PublishingWrite['expected'];
  platform: Platform;
  template: Template;
  index: number;
  origin: string;
  windowControlsInset: boolean;
  imageRetry?: { retry: () => void; loading: boolean; error: string };
  onBack: () => void;
  onSave: (template: Template) => void;
}

// A Design Space document restricted to publishing tokens. The editable
// model contains no page content or executable HTML, including in Code mode.
export function TemplateEditor({
  article,
  pageId,
  ratio: savedRatio,
  expected,
  platform: k,
  template,
  index,
  origin,
  windowControlsInset,
  imageRetry,
  onBack,
  onSave,
}: Props) {
  const [corner, setCorner] = useState<DockCorner>('br');
  const stage = useRef<HTMLDivElement>(null);
  const [inspector, setInspector] = useState(true);
  // Start at the viewer's Design width. Template resizes stay local to this editor.
  const [width, resize] = useInspectorWidth();
  const { prefs, update } = usePublishing();
  const [history, setHistory] = useState([template.style]);
  const [cursor, setCursor] = useState(0);
  const [card, setCard] = useState(index);
  const [asking, setWorking] = useState(false);
  const [saving, setSaving] = useState(false);
  const working = asking || saving;
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState('');
  const confirmContainer = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const style = history[cursor];
  const draft = useMemo(() => ({ ...template, style }), [template, style]);
  const ratio = savedRatio ?? prefs.ratio;
  const layout = useLayout(article, k, draft, ratio);
  // A different article may have advanced the shared template since this
  // snapshot. Preserve both versions instead of replacing the newer style.
  const live = prefs.copies[k].find((t) => t.id === template.id);
  const copy = !live || (!!expected && JSON.stringify(live.style) !== JSON.stringify(template.style));
  const hasChanges = code !== null || JSON.stringify(style) !== JSON.stringify(template.style);
  function commit(change: Partial<TemplateStyle>) {
    const next = parseTemplateStyle({ ...style, ...change });
    if (JSON.stringify(style) === JSON.stringify(next)) return;
    setHistory([...history.slice(0, cursor + 1), next]);
    setCursor(cursor + 1);
    setError('');
  }
  function applyCode() {
    if (code === null) return;
    try {
      commit(parseTemplateStyle(JSON.parse(code)));
      setCode(null);
      setError('');
    } catch (e) {
      setError(String(e));
    }
  }
  // Settings saves style only. A Pages canvas must have every image before
  // either the template preference or the frozen source can be replaced.
  const missingImages = !!pageId && article.missing.length > 0;
  const cannotSave = working || code !== null || !!layout.error || missingImages;
  async function save() {
    if (cannotSave) return;
    setSaving(true);
    setError('');
    try {
      const before = usePublishing.getState().prefs;
      const target = copy ? builtins[k].find((t) => t.id === template.base)! : template;
      const { saved, preferences } = saveTemplate(before, k, target, style);
      update(preferences);
      if (pageId) {
        try {
          await saveCanvas(
            {
              pageId,
              platform: k,
              template: saved,
              ratio,
              index: n,
              source: article.source,
              expected: copy ? undefined : expected,
            },
            layout,
          );
        } catch (e) {
          if (usePublishing.getState().prefs === preferences) update(before);
          throw e;
        }
      }
      onSave(saved);
    } catch (e) {
      setInspector(true);
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }
  const back = () => {
    // Escape sends cancel to the native dialog even with the Base UI popup open.
    if (leaving) setLeaving(false);
    else if (!saving) hasChanges ? setLeaving(true) : onBack();
  };
  const n = Math.min(card, Math.max(0, layout.cards.length - 1));
  const backLabel = origin === 'Design' ? 'All designs' : origin;
  const canUndo = !working && code === null && cursor > 0;
  const canRedo = !working && code === null && cursor < history.length - 1;
  // The library's descendant button rules must not leak into the confirmation.
  return createPortal(
    <Modal workspace label="Design Space" onBack={back}>
      <div className="design-panel design-panel--titlebar">
        <header className={'design-toolbar pub-editor-bar' + (windowControlsInset ? ' window-controls-inset' : '')}>
          <button
            className="design-icon-button design-back-button"
            disabled={saving}
            onClick={back}
            title={backLabel}
            aria-label={backLabel}
          >
            <ArrowLeft size={15} />
          </button>
          <span
            className="design-title design-title-text pub-editor-title"
            title={template.name + ' · ' + platformName[k]}
          >
            {template.name}
          </span>
          <span className="design-meta">{platformName[k]}</span>
          <span className="design-spacer" />
          <button className="pub-save" disabled={cannotSave} onClick={save}>
            {saving ? 'Saving…' : copy ? 'Save a copy' : 'Save changes'}
          </button>
        </header>
      </div>
      <main
        className="design-panel design-editor-body"
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            !(event.metaKey || event.ctrlKey) ||
            event.key.toLowerCase() !== 'z' ||
            (event.target as Element).closest('input,textarea,[contenteditable],.pub-template-chat')
          )
            return;
          event.preventDefault();
          if (event.shiftKey ? canRedo : canUndo) setCursor(cursor + (event.shiftKey ? 1 : -1));
        }}
      >
        <div className="design-viewport pub-editor" ref={stage}>
          <TemplateCanvas
            layout={layout}
            index={n}
            change={setCard}
            dockLeft={corner.endsWith('l')}
            inspector={inspector}
            toggleInspector={() => setInspector(!inspector)}
            controls={
              <>
                <DesignToolButton
                  title="Undo"
                  aria-label="Undo"
                  disabled={!canUndo}
                  onClick={() => setCursor(cursor - 1)}
                >
                  <Undo2 size={16} stroke={1.5} />
                </DesignToolButton>
                <DesignToolButton
                  title="Redo"
                  aria-label="Redo"
                  disabled={!canRedo}
                  onClick={() => setCursor(cursor + 1)}
                >
                  <Redo2 size={16} stroke={1.5} />
                </DesignToolButton>
              </>
            }
          />
          <TemplateAgentDock
            stage={stage}
            corner={corner}
            setCorner={setCorner}
            platform={k}
            style={style}
            commit={commit}
            working={working}
            setWorking={setWorking}
            hidden={code !== null}
          />
        </div>
        {inspector && (
          <aside className="design-inspector pub-inspector" aria-label="Inspector" style={{ width }}>
            <InspectorResizer width={width} onPreview={resize} onCommit={resize} />
            <div className="design-tabs" role="tablist" aria-label="Inspector views">
              <button
                role="tab"
                aria-selected={code === null}
                disabled={working}
                onClick={() => {
                  setCode(null);
                  setError('');
                }}
              >
                Properties
              </button>
              <button
                role="tab"
                aria-selected={code !== null}
                disabled={working}
                onClick={() => {
                  if (code === null) setCode(JSON.stringify(style, null, 2));
                }}
              >
                Code
              </button>
              <button
                className="design-inspector-close"
                title="Close properties"
                aria-label="Close properties"
                onClick={() => setInspector(false)}
              >
                <X size={14} />
              </button>
            </div>
            <fieldset className="design-tab-body iv-body" disabled={working}>
              {code !== null ? (
                <Section title="Template JSON">
                  <textarea aria-label="Template JSON" value={code} onChange={(e) => setCode(e.target.value)} />
                  <button className="design-primary" onClick={applyCode}>
                    Apply
                  </button>
                </Section>
              ) : (
                <>
                  {layout.cards.length > 0 && (
                    <Section title="Pages">
                      <CardList cards={layout.cards} index={n} change={setCard} />
                    </Section>
                  )}
                  <Section title="Typography">
                    <Row label="Font">
                      <Icons
                        label="Font family"
                        value={style.font}
                        onChange={(font) => commit({ font })}
                        options={[
                          { value: 'sans', title: 'Sans', icon: 'Sans' },
                          { value: 'serif', title: 'Serif', icon: 'Serif' },
                        ]}
                      />
                    </Row>
                    <Row label="Size">
                      <Pixels
                        label="Font size"
                        min={12}
                        max={24}
                        value={style.size}
                        change={(size) => commit({ size })}
                      />
                    </Row>
                    <Row label="Align">
                      <Icons
                        label="Text alignment"
                        value={style.align}
                        onChange={(align) => commit({ align })}
                        options={[
                          { value: 'left', title: 'Left', icon: icon.textLeft },
                          { value: 'center', title: 'Center', icon: icon.textCenter },
                        ]}
                      />
                    </Row>
                    <Row label="Spacing">
                      <Pixels
                        label="Paragraph spacing"
                        min={8}
                        max={32}
                        value={style.spacing}
                        change={(spacing) => commit({ spacing })}
                      />
                    </Row>
                  </Section>
                  <Section title="Accent color">
                    <div className="iv-in">
                      <ColorSwatch value={style.color} label="Custom color" onCommit={(color) => commit({ color })} />
                      <input
                        aria-label="Accent hex"
                        key={style.color}
                        defaultValue={style.color.toUpperCase()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
                        }}
                        onBlur={(e) => {
                          const value = e.target.value.trim().replace(/^#/, '');
                          if (/^[0-9a-f]{6}$/i.test(value) && ('#' + value).toLowerCase() !== style.color.toLowerCase())
                            commit({ color: '#' + value.toLowerCase() });
                          else e.target.value = style.color.toUpperCase();
                        }}
                      />
                      {['#bb2424', '#b63d24', '#245573', '#246756', '#745182', '#191919'].map((color) => (
                        <button
                          key={color}
                          aria-label={color}
                          title={color}
                          className="pub-swatch"
                          style={{ background: color }}
                          aria-pressed={style.color.toLowerCase() === color}
                          onClick={() => commit({ color })}
                        />
                      ))}
                    </div>
                  </Section>
                </>
              )}
            </fieldset>
            {error && (
              <div className="design-error" role="alert">
                {error}
              </div>
            )}
          </aside>
        )}
      </main>
      {missingImages && (
        <div className="pub-notice" role="alert">
          {imageRetry ? (
            <>
              {imageRetry.error || `${article.missing.length} image(s) unavailable.`}{" "}
              <button disabled={imageRetry.loading} onClick={imageRetry.retry}>
                {imageRetry.loading ? 'Retrying…' : 'Retry'}
              </button>
            </>
          ) : 'This snapshot is missing images. Reopen the article in Pages to save a complete canvas.'}
        </div>
      )}
      {/* A body-level popup would be inert behind the native editor dialog. */}
      <div ref={confirmContainer} />
      <ConfirmDialog
        open={leaving}
        container={confirmContainer}
        focusCancel
        options={{
          title: 'Discard changes?',
          description: 'Your unsaved changes to this template will be lost.',
          cancelLabel: 'Keep editing',
          confirmLabel: 'Discard',
          tone: 'danger',
        }}
        onResolve={(discard) => {
          setLeaving(false);
          if (discard) onBack();
        }}
      />
    </Modal>,
    document.body,
  );
}

function Pixels({
  label,
  min,
  max,
  value,
  change,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  change: (value: number) => void;
}) {
  return (
    <div className="iv-in pub-pixels">
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        value={value}
        onChange={(event) => change(event.target.valueAsNumber)}
      />
      <input
        type="number"
        className="pub-value"
        aria-label={label + ' in pixels'}
        min={min}
        max={max}
        key={value}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (e.target.validity.valid && Number.isInteger(e.target.valueAsNumber)) change(e.target.valueAsNumber);
          else e.target.value = String(value);
        }}
      />
      <span className="iv-unit">px</span>
    </div>
  );
}

function CardList({
  cards,
  index,
  change,
}: {
  cards: { label: string }[];
  index: number;
  change: (index: number) => void;
}) {
  const current = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = current.current;
    const list = button?.parentElement;
    if (!button || !list) return;
    const top = button.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + button.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = top + button.offsetHeight - list.clientHeight;
  }, [index]);
  return (
    <div className="pub-page-list">
      {cards.map(({ label }, i) => (
        <button
          key={i}
          ref={i === index ? current : undefined}
          className="design-layer-row pub-page"
          aria-current={i === index}
          onClick={() => change(i)}
        >
          <span className="design-meta">{String(i + 1).padStart(2, '0')}</span>
          <span className="design-title-text">{label}</span>
        </button>
      ))}
    </div>
  );
}
