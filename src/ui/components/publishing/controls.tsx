import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from '../icons';
import { platformName, templates, type Platform, type Ratio } from '../../../shared/publishing';
import { usePublishing } from './preferences';
import oa from './oa.png';
import red from './red.png';

export function PlatformLabel({ platform: k }: { platform: Platform }) {
  return (
    <span className="pub-platform">
      <img alt="" src={k === 'wechat' ? oa : red} />
      {platformName[k]}
    </span>
  );
}

export function ThemeSelect({
  platform: k,
  value,
  onChange,
}: {
  platform: Platform;
  value: string;
  onChange: (id: string) => void;
}) {
  const { prefs } = usePublishing();
  // Native macOS selects can match :focus-visible even after a mouse selection.
  const [pointerFocus, setPointerFocus] = useState(false);
  return (
    <div className="pub-select" data-pointer-focus={pointerFocus || undefined}>
      <select
        aria-label={platformName[k] + ' template'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPointerDown={() => setPointerFocus(true)}
        onKeyDown={() => setPointerFocus(false)}
        onBlur={() => setPointerFocus(false)}
      >
        {templates(prefs, k).map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </div>
  );
}

export function Aspect({ onError }: { onError: (error: string) => void }) {
  const { prefs, update } = usePublishing();
  return (
    <div className="pub-tabs" role="group" aria-label="Image ratio">
      {(['3:4', '1:1'] as Ratio[]).map((r) => (
        <button
          key={r}
          aria-pressed={prefs.ratio === r}
          onClick={() => {
            try {
              update({ ...prefs, ratio: r });
            } catch (e) {
              onError(String(e));
            }
          }}
        >
          {r}
        </button>
      ))}
    </div>
  );
}

export function Modal({
  label,
  onBack,
  small,
  workspace,
  children,
}: {
  label: string;
  onBack: () => void;
  small?: boolean;
  workspace?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      aria-label={label}
      ref={ref}
      className={workspace ? 'pub-dialog pub-full pub-workspace no-drag' : 'pub-dialog pub-ui no-drag ' + (small ? 'pub-manager' : 'pub-full')}
      onCancel={(e) => {
        e.preventDefault();
        onBack();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (small && e.target === ref.current) onBack();
      }}
    >
      {children}
    </dialog>
  );
}

export function Pager({ index, total, change }: { index: number; total: number; change: (i: number) => void }) {
  return (
    <div className="pub-pager">
      <button className="pub-icon" aria-label="Previous page" disabled={index === 0} onClick={() => change(index - 1)}>
        <ChevronLeft size={16} />
      </button>
      <span>
        {String(index + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
      </span>
      <button
        className="pub-icon"
        aria-label="Next page"
        disabled={index + 1 >= total}
        onClick={() => change(index + 1)}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
