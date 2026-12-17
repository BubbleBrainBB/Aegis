import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AlertTriangle, Folder } from './icons';
import type { PermissionResult } from '../types';
import type { PermissionCardModel, PermissionChoice, PermissionSubject } from '../utils/permission-card';

interface PermissionCardProps {
  model: PermissionCardModel;
  /** Requests waiting behind this one (shown as 1/N when more than one). */
  pendingCount?: number;
  onSubmit: (result: PermissionResult) => void;
  /** Ends the whole turn; the request is declined first. */
  onStop?: () => void;
}

const ACCENT_TINT = 'color-mix(in srgb, var(--accent) 9%, transparent)';
/**
 * The card takes the composer's place, its Run button about where Send was:
 * keys and clicks in its first moments were meant for the composer and are
 * ignored.
 */
const INPUT_GUARD_MS = 400;
/** Six lines of the 12px / 1.6 command font plus the block's 8px padding. */
const COMMAND_CLAMP = 'calc(9.6em + 16px)';

/**
 * The permission card every agent shares, in the question card's family:
 * "{Agent} wants to …", the reason, the command or subject, numbered
 * choices and a footer. Number keys and arrows only select; Enter runs the
 * selection, so a stray digit typed into the vanished composer runs nothing.
 * A focused button keeps its own Enter: Tab to Stop turn or No and Enter
 * does that, never the selected row.
 */
export function PermissionCard({ model, pendingCount = 1, onSubmit, onStop }: PermissionCardProps) {
  const [selected, setSelected] = useState(model.defaultIndex);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const noteField = useRef<HTMLInputElement>(null);
  const rows = useRef<Array<HTMLButtonElement | null>>([]);
  const shownAt = useRef(Date.now());
  /** The current mouse press began in the first moments: its click is ignored too. */
  const earlyPress = useRef(false);
  const choice = model.choices[selected] ?? model.choices[0];
  const guarded = () => Date.now() - shownAt.current < INPUT_GUARD_MS;

  // Take focus only when nothing has it: that is the composer this card
  // replaced, just unmounted. Focus in another pane or editor stays put, so
  // Enter typed there never answers this card.
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) root.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (noteOpen) noteField.current?.focus();
  }, [noteOpen]);

  const submit = (picked: PermissionChoice) => {
    if (picked.takesNote) {
      const text = note.trim();
      onSubmit(text ? { ...picked.result, message: text } : picked.result);
      return;
    }
    onSubmit(picked.result);
  };

  const select = (index: number, focusRow = false) => {
    const next = model.choices[index];
    if (!next) return;
    setSelected(index);
    setNoteOpen(!!next.takesNote);
    // Focus follows the selection once it is on the rows, so Enter on the
    // focused row and the selected row are the same thing.
    if (focusRow && !next.takesNote) rows.current[index]?.focus({ preventScroll: true });
  };

  /** A click handler that ignores clicks meant for the composer. */
  const guardedClick = (action: () => void) => () => {
    if (guarded() || earlyPress.current) {
      earlyPress.current = false;
      return;
    }
    action();
  };

  const stop = () => {
    onSubmit(model.stopResult);
    onStop?.();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A held Enter can keep repeating after the next request takes focus.
    // Cancel the native button activation as well as the card shortcut.
    if (event.key === 'Enter' && event.repeat) {
      event.preventDefault();
      return;
    }
    // A key's own activation is never a leftover mouse press.
    earlyPress.current = false;
    if (event.nativeEvent.isComposing) return;
    if (guarded()) {
      // Also keeps a focused button from activating on these keys.
      if (event.key !== 'Tab') event.preventDefault();
      return;
    }
    const typing = event.target instanceof HTMLInputElement;
    const onButton = event.target instanceof HTMLButtonElement;
    const onRow = onButton && rows.current.includes(event.target as HTMLButtonElement);
    if (event.key === 'Enter' && !event.shiftKey) {
      // Enter runs the selection only from the card itself or the note
      // field. A focused button (a row, Stop turn, Show all, the primary)
      // runs its own action natively; anything else focused, such as a
      // scrolled command or file list, runs nothing.
      if (event.target !== root.current && event.target !== noteField.current) return;
      event.preventDefault();
      submit(choice);
      return;
    }
    if (event.key === 'Escape') {
      // Declines from anywhere, the note field included; a typed note goes
      // with it.
      event.preventDefault();
      const text = noteOpen && choice.takesNote ? note.trim() : '';
      onSubmit(text ? { ...choice.result, message: text } : model.declineResult);
      return;
    }
    if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (/^[1-9]$/.test(event.key)) {
      const index = Number(event.key) - 1;
      if (index < model.choices.length) {
        event.preventDefault();
        select(index, onRow);
      }
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      select((selected + step + model.choices.length) % model.choices.length, onRow);
    }
  };

  // A flagged request keeps its primary button neutral while it rests on No.
  const neutralPrimary = model.risky && choice.kind === 'reject';

  return (
    <div
      ref={root}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      // A press in the first moments neither focuses a row nor moves the
      // selection (focus moves on mousedown, before the guarded click).
      onMouseDown={(event) => {
        earlyPress.current = guarded();
        if (earlyPress.current) event.preventDefault();
      }}
      data-permission-card
      className="flex max-h-[min(60vh,440px)] flex-col overflow-hidden rounded-xl border border-[color-mix(in_srgb,var(--text-primary)_12%,transparent)] bg-[var(--bg-primary)] shadow-[0_8px_24px_rgba(15,23,42,0.08)] outline-none"
    >
      <div className="flex h-[38px] flex-none items-center gap-2 border-b border-[var(--border)] px-3.5 text-[12.5px] text-[var(--text-secondary)]">
        <span
          className="h-1.5 w-1.5 flex-none rounded-full"
          style={{ background: model.risky ? 'var(--error, #b4432a)' : 'var(--warning, #b26a00)' }}
          aria-hidden="true"
        />
        <span className="min-w-0 truncate" data-permission-title>
          <b className="font-semibold text-[var(--text-primary)]">{model.agent}</b> {model.action}
        </span>
        <span className="flex-1" />
        {pendingCount > 1 ? (
          <span className="rounded bg-[var(--bg-tertiary)] px-1.5 py-0.5 text-[10.5px] tabular-nums text-[var(--text-secondary)]">
            1/{pendingCount}
          </span>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto px-3.5 py-3">
        {model.allowOn ? (
          <p className="m-0 text-[13.5px] font-semibold leading-normal text-[var(--text-primary)]" data-permission-allow-on>
            Allow this on {model.allowOn}.
          </p>
        ) : null}
        {model.reason ? (
          <p className="m-0 text-[13.5px] font-semibold leading-normal text-[var(--text-primary)]" data-permission-reason>
            {model.reason}
          </p>
        ) : null}
        {model.risky ? (
          <div
            className="flex items-start gap-2 rounded-lg px-2.5 py-2 text-[12.5px] leading-normal"
            style={{ background: 'color-mix(in srgb, var(--error, #b4432a) 9%, transparent)', color: 'var(--error, #b4432a)' }}
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-none" />
            <span>{model.agent} flagged this request. Check it before you allow it.</span>
          </div>
        ) : null}
        {model.subject ? <Subject subject={model.subject} marker={model.marker} /> : null}
        {model.grants?.length ? (
          <div className="flex flex-col gap-0.5 text-[12px]" data-permission-grants>
            <span className="text-[11.5px] text-[var(--text-muted)]">Also asks for</span>
            {model.grants.map((grant) => (
              <span key={grant} className="break-all font-mono text-[11.5px] text-[var(--text-primary)]">
                {grant}
              </span>
            ))}
          </div>
        ) : null}

        <div
          className="-mx-1 flex flex-col gap-0.5"
          role="radiogroup"
          aria-label={`${model.agent} ${model.action}`}
        >
          {model.choices.map((option, index) => {
            const isSelected = index === selected;
            if (option.takesNote && noteOpen && isSelected) {
              return (
                <div
                  key={index}
                  className="flex min-h-[34px] items-center gap-2.5 rounded-[7px] px-2 py-[5px]"
                  style={{ background: ACCENT_TINT }}
                >
                  <KeyBadge selected label={String(index + 1)} />
                  <input
                    ref={noteField}
                    type="text"
                    data-permission-note
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder={`Tell ${model.agent} what to do instead (optional)`}
                    className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                  />
                </div>
              );
            }
            return (
              <button
                key={index}
                ref={(el) => {
                  rows.current[index] = el;
                }}
                type="button"
                role="radio"
                aria-checked={isSelected}
                data-permission-choice={index}
                data-permission-kind={option.kind}
                // Tabbing onto a row selects it, so the footer's button and
                // Enter agree with what has focus.
                onFocus={() => {
                  if (index !== selected) setSelected(index);
                }}
                onClick={guardedClick(() => {
                  // One click runs an answer; the note row opens its field.
                  if (option.takesNote) select(index);
                  else submit(option);
                })}
                className="flex min-h-[34px] w-full items-center gap-2.5 rounded-[7px] px-2 py-[5px] text-left text-[13px] transition-colors duration-100 hover:bg-[var(--bg-tertiary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]"
                style={isSelected ? { background: ACCENT_TINT } : undefined}
              >
                <KeyBadge selected={isSelected} label={String(index + 1)} />
                <span className="flex min-w-0 flex-col">
                  <span
                    className={
                      option.kind === 'reject'
                        ? 'text-[var(--text-secondary)]'
                        : 'font-medium text-[var(--text-primary)]'
                    }
                  >
                    {option.label}
                  </span>
                  {option.description ? (
                    <span className="text-[12px] leading-[1.45] text-[var(--text-muted)]">{option.description}</span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex h-11 flex-none items-center gap-2 border-t border-[var(--border)] pl-3.5 pr-2.5 text-[12.5px]">
        <button
          type="button"
          data-permission-stop
          onClick={guardedClick(stop)}
          className="h-7 rounded-[7px] px-2.5 text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
        >
          Stop turn
        </button>
        <span className="flex-1" />
        <span className="hidden text-[11.5px] text-[var(--text-muted)] sm:inline">Esc to decline</span>
        <button
          type="button"
          data-permission-primary
          onClick={guardedClick(() => submit(choice))}
          className="inline-flex h-7 items-center gap-1.5 rounded-[7px] px-3 font-medium transition-opacity hover:opacity-90"
          style={
            neutralPrimary
              ? { background: 'var(--text-primary)', color: 'var(--bg-primary)' }
              : { background: 'var(--accent)', color: 'var(--accent-foreground)' }
          }
        >
          {choice.primaryLabel}
          <span aria-hidden="true" className="text-[10.5px] opacity-70">↵</span>
        </button>
      </div>
    </div>
  );
}

function KeyBadge({ selected, label }: { selected: boolean; label: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-[18px] w-[18px] flex-none items-center justify-center rounded-[5px] border text-[10.5px] font-medium tabular-nums"
      style={
        selected
          ? { background: 'var(--accent)', borderColor: 'var(--accent)', color: 'var(--accent-foreground)' }
          : { borderColor: 'color-mix(in srgb, var(--text-primary) 16%, transparent)', color: 'var(--text-muted)' }
      }
    >
      {label}
    </span>
  );
}

const BOX = 'rounded-lg border border-[var(--border)] bg-[color-mix(in_srgb,var(--text-primary)_3.5%,transparent)]';

function Subject({ subject, marker }: { subject: PermissionSubject; marker?: string }) {
  const markerProps = marker ? { [`data-${marker}`]: '' } : {};
  if (subject.kind === 'command') return <CommandBlock command={subject.command} cwd={subject.cwd} />;
  if (subject.kind === 'code') {
    return (
      <pre
        {...markerProps}
        data-permission-subject="code"
        className={`${BOX} m-0 max-h-32 overflow-auto whitespace-pre-wrap px-[11px] py-2 font-mono text-[12px] leading-[1.6] text-[var(--text-primary)] [overflow-wrap:anywhere]`}
      >
        {subject.text}
      </pre>
    );
  }
  if (subject.kind === 'text') {
    return (
      <p
        {...markerProps}
        data-permission-subject="text"
        className={`${BOX} m-0 max-h-48 overflow-auto whitespace-pre-wrap break-words px-[11px] py-2 text-[13px] leading-normal text-[var(--text-primary)]`}
      >
        {subject.text}
      </p>
    );
  }
  return (
    <div {...markerProps} data-permission-subject="details" className={`${BOX} flex flex-col gap-2 px-[11px] py-2 text-[12px]`}>
      {subject.text ? <p className="m-0 text-[13px] text-[var(--text-primary)]">{subject.text}</p> : null}
      {subject.lines.length > 0 ? (
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {subject.lines.map((line) => (
            <div key={line.label} className="contents">
              <dt className="text-[var(--text-muted)]">{line.label}</dt>
              <dd className="m-0 break-all font-mono text-[11.5px] text-[var(--text-primary)]">{line.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {subject.code ? (
        <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[11.5px] text-[var(--text-primary)]">
          {subject.code}
        </pre>
      ) : null}
    </div>
  );
}

function CommandBlock({ command, cwd }: { command: string; cwd?: string }) {
  const code = useRef<HTMLPreElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const lineCount = command.split('\n').length;

  // Measured again whenever the block's width changes: a narrower pane
  // wraps a short command past six lines.
  useLayoutEffect(() => {
    const el = code.current;
    if (!el || expanded) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [command, expanded]);

  return (
    <div className={`${BOX} flex flex-col`} data-permission-subject="command">
      <pre
        ref={code}
        data-permission-command
        className="m-0 overflow-hidden whitespace-pre-wrap px-[11px] py-2 font-mono text-[12px] leading-[1.6] text-[var(--text-primary)] [overflow-wrap:anywhere]"
        style={
          expanded
            ? { maxHeight: 240, overflowY: 'auto' }
            : overflows
              ? { maxHeight: COMMAND_CLAMP, WebkitMaskImage: 'linear-gradient(#000 70%, transparent)' }
              : { maxHeight: COMMAND_CLAMP }
        }
      >
        <span className="select-none text-[var(--text-muted)]">$ </span>
        {command}
      </pre>
      {cwd || overflows || expanded ? (
        <div className="flex items-center gap-1.5 border-t border-[var(--border)] px-[11px] py-[5px] font-mono text-[11.5px] text-[var(--text-muted)]">
          {cwd ? (
            <>
              <Folder className="h-[13px] w-[13px] flex-none" />
              <span className="min-w-0 truncate" title={cwd} data-permission-cwd>
                {cwd}
              </span>
            </>
          ) : null}
          <span className="flex-1" />
          {overflows || expanded ? (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className="flex-none font-sans text-[11.5px] font-medium text-[var(--accent)] hover:underline"
            >
              {expanded ? 'Show less' : lineCount > 6 ? `Show all ${lineCount} lines` : 'Show all'}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
