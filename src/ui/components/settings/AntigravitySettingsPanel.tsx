import { useCallback, useEffect, useState } from 'react';
import { ANTIGRAVITY_USAGE_NOTES } from '../../../shared/human-driven-providers';
import { refreshAntigravityModelConfig } from '../../hooks/useAntigravityModelConfig';
import { invalidatePlanUsage } from '../../hooks/usePlanUsage';
import type { AgentRuntimeEntry, AntigravityModelConfig, AntigravityRuntimeStatus } from '../../types';
import { ChevronDown } from '../icons';
import { AgentField } from './AgentConfigPrimitives';

/** `code` spans in agent texts are written with backticks. */
export function renderAgentText(text: string) {
  return text.split(/(`[^`]+`)/).map((part, index) =>
    part.startsWith('`') && part.endsWith('`') ? <code key={index}>{part.slice(1, -1)}</code> : part
  );
}

function names(entries: Array<{ label: string }>): string {
  return entries.map((entry) => entry.label).join(', ');
}

/** Everything that was read from agy before is out of date. */
export function forgetAntigravityReadings(): void {
  refreshAntigravityModelConfig();
  invalidatePlanUsage('antigravity');
}

/**
 * Antigravity's own settings in its row: the executable Aegis runs, and what
 * agy offers over ACP. Installing, signing in and checking are the row's.
 */
export function AntigravitySettingsPanel({ entry, onChanged }: { entry?: AgentRuntimeEntry; onChanged: () => void }) {
  const [status, setStatus] = useState<AntigravityRuntimeStatus | null>(null);
  const [catalog, setCatalog] = useState<AntigravityModelConfig | null>(null);
  const [pathDraft, setPathDraft] = useState<string | null>(null);
  const [pathError, setPathError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const ready = entry?.state === 'ready';
  // Read again whenever the row was checked again.
  useEffect(() => {
    let cancelled = false;
    window.electron.getAntigravityRuntimeStatus(false).then((next) => {
      if (!cancelled) setStatus(next);
    }).catch(() => {});
    if (!ready) {
      setCatalog(null);
    } else {
      window.electron.getAntigravityModelConfig().then((next) => {
        if (!cancelled) setCatalog(next);
      }).catch(() => {
        if (!cancelled) setCatalog(null);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [ready, entry?.checkedAt]);

  const savePath = useCallback(async (value: string) => {
    setSaving(true);
    setPathError(null);
    try {
      const result = await window.electron.setAntigravityCliPath(value.trim() || null);
      if (!result.ok) {
        setPathError(result.message);
        return;
      }
      setStatus(result.status);
      setPathDraft(null);
      forgetAntigravityReadings();
      onChanged();
    } catch (error) {
      setPathError(error instanceof Error ? error.message : 'Could not save the path.');
    } finally {
      setSaving(false);
    }
  }, [onChanged]);

  const override = status?.cliPathOverride ?? '';
  const path = pathDraft ?? override;
  const canSave = status !== null && !saving && path.trim() !== override;

  return <div className="agent-fields" data-testid="antigravity-settings-panel">
    <AgentField label="Executable" htmlFor="antigravity-cli-path">
      <input
        id="antigravity-cli-path"
        className="agent-input is-mono"
        type="text"
        spellCheck={false}
        autoComplete="off"
        placeholder={status?.cliPath || '/path/to/agy'}
        value={path}
        aria-invalid={pathError !== null}
        onChange={(event) => {
          setPathDraft(event.target.value);
          setPathError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && canSave) void savePath(path);
        }}
      />
      <span className="agent-field-buttons">
        {override && <button type="button" className="agent-btn" onClick={() => void savePath('')} disabled={saving}>Detect</button>}
        <button type="button" className="agent-btn is-solid" onClick={() => void savePath(path)} disabled={!canSave}>Save</button>
      </span>
    </AgentField>
    {pathError && <p className="agent-field-error" role="alert">{pathError}</p>}
    {catalog && catalog.availableModels.length > 0 && <AgentField label="Models"><span className="agent-field-value">{names(catalog.availableModels)}</span></AgentField>}
    {catalog && catalog.modes.length > 0 && <AgentField label="Modes"><span className="agent-field-value">{names(catalog.modes)}</span></AgentField>}
  </div>;
}

export function AntigravityUsageNotes() {
  const [open, setOpen] = useState(false);
  return <div>
    <button type="button" className="agent-btn is-flush" aria-expanded={open} onClick={() => setOpen(!open)}>
      How Aegis uses Antigravity<ChevronDown className="h-3 w-3" />
    </button>
    {open && <ul className="agent-notes" data-testid="antigravity-usage-notes">
      {ANTIGRAVITY_USAGE_NOTES.map((note) => <li key={note}>{renderAgentText(note)}</li>)}
    </ul>}
  </div>;
}
