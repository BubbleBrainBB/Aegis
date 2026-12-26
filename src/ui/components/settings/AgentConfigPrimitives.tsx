import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { AgentSetupStep } from '../../store/useAgentSetupStore';
import { Eye, EyeOff } from '../icons';

/** One labelled line inside an open agent row. */
export function AgentField({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return <div className="agent-field">
    {htmlFor ? <label className="agent-field-label" htmlFor={htmlFor}>{label}</label> : <span className="agent-field-label">{label}</span>}
    {children}
  </div>;
}

/** Stays focusable while it works, so a retry does not drop the keyboard focus. */
export function AgentRetryButton({ step, busy, onClick }: { step: AgentSetupStep; busy?: AgentSetupStep; onClick: () => void }) {
  const [label, busyLabel] = step === 'install' ? ['Install again', 'Installing…'] : ['Check again', 'Checking…'];
  return <button type="button" className="agent-btn is-outline is-retry" aria-disabled={busy !== undefined} onClick={busy ? undefined : onClick}>{busy === step ? busyLabel : label}</button>;
}

/** A command the user runs in their own terminal, with a copy button. */
export function AgentCommand({ command, label }: { command: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Failed to copy.');
    }
  };
  return <>
    <code className="agent-command">{command}</code>
    <button type="button" className="agent-btn is-copy" onClick={() => void copy()} aria-label={`Copy ${label}`}>{copied ? 'Copied' : 'Copy'}</button>
  </>;
}

/**
 * An API key with Cancel and Save. A key already stored is read back when the
 * field opens, masked, so it can be revealed or replaced.
 */
export function AgentKeyField({ label, showLabel = false, loadKey, canPin = false, busy, onSave, onCancel }: {
  /** What a screen reader calls the input. */
  label: string;
  showLabel?: boolean;
  loadKey: (() => Promise<string | null>) | null;
  /** The key read back is kept elsewhere: saving it as it is copies it into Aegis. */
  canPin?: boolean;
  busy: boolean;
  onSave: (key: string) => void;
  onCancel: () => void;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState('');
  const [stored, setStored] = useState('');
  const [reveal, setReveal] = useState(false);
  const edited = useRef(false);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    let cancelled = false;
    loadKey?.()
      .then((key) => {
        if (cancelled || !key) return;
        setStored(key);
        // Never over what was typed in the meantime.
        if (!edited.current) setDraft(key);
      })
      .catch(() => {
        // Leave the field empty; a replacement can still be typed.
      });
    return () => {
      cancelled = true;
    };
    // Read once when the field opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const key = draft.trim();
  const canSave = !busy && key !== '' && (canPin || key !== stored.trim());
  const field = <>
    <span className="agent-secret">
      <input
        ref={inputRef}
        id={inputId}
        className="agent-input"
        aria-label={label}
        type={reveal ? 'text' : 'password'}
        value={draft}
        onChange={(event) => {
          edited.current = true;
          setDraft(event.target.value);
        }}
        placeholder="Enter API key"
        autoComplete="off"
        spellCheck={false}
        disabled={busy}
      />
      <button type="button" onClick={() => setReveal((value) => !value)} aria-label={`${reveal ? 'Hide' : 'Show'} ${label}`}>
        {reveal ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </button>
    </span>
    <span className="agent-field-buttons">
      <button type="button" className="agent-btn" onClick={onCancel} disabled={busy}>Cancel</button>
      <button type="submit" className="agent-btn is-solid" disabled={!canSave}>{busy ? 'Saving…' : 'Save'}</button>
    </span>
  </>;
  return <form
    onSubmit={(event) => {
      event.preventDefault();
      if (canSave) onSave(key);
    }}
  >
    {showLabel ? <AgentField label="API key" htmlFor={inputId}>{field}</AgentField> : <div className="agent-field">{field}</div>}
  </form>;
}
