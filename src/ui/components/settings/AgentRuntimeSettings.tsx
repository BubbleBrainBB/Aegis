import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { loadAgentDirectory, useAgentDirectory } from '../../hooks/useAgentReadiness';
import { useAgentSetupStore, type AgentSetupStep } from '../../store/useAgentSetupStore';
import { useAppStore } from '../../store/useAppStore';
import type { AgentProvider, AgentRuntimeEntry } from '../../types';
import { setAgentShown, showAllAgents, useHiddenAgents } from '../../utils/composer-agents';
import { PROVIDERS } from '../../utils/provider';
import { AgentProviderLogo } from '../AgentProviderLogo';
import { Check, ChevronDown, ExternalLink } from '../icons';
import { AgentCommand, AgentField, AgentRetryButton } from './AgentConfigPrimitives';
import { agentRowState, type AgentRowState } from './agent-row-state';
import { AntigravitySettingsPanel, AntigravityUsageNotes, forgetAntigravityReadings, renderAgentText } from './AntigravitySettingsPanel';
import { BubbleProviderSettings } from './BubbleProviderSettings';
import { DeepseekKeyPanel } from './DeepseekProviderSettings';
import './provider-settings.css';

/** What a Settings search asked for: an agent's row, or a provider inside Bubble's. */
function revealedAgent(target?: { id?: string; label: string }): AgentProvider | null {
  if (!target) return null;
  if (target.id?.startsWith('Bubble:')) return 'bubble';
  const agent = PROVIDERS.find(({ label }) => label === target.label)?.id;
  return agent === 'bubble' || agent === 'deepseek' || agent === 'antigravity' ? agent : null;
}

/**
 * Settings → Providers: one line per agent. The checkbox decides whether the
 * composer's agent menu lists it; the rest of the line is its connection, set
 * up in place under the line. Neither side changes the other.
 */
export function AgentRuntimeSettings({ revealTarget }: { revealTarget?: { id?: string; label: string } }) {
  const directory = useAgentDirectory();
  const hidden = useHiddenAgents();
  const { busy, failures, install, check, refresh } = useAgentSetupStore();
  const [directoryFailed, setDirectoryFailed] = useState(false);
  const revealed = revealedAgent(revealTarget);
  const [openId, setOpenId] = useState<AgentProvider | null>(revealed);
  // A row the user opened, or one that opened by failing, scrolls into view. A
  // search scrolls to its own match.
  const [followed, setFollowed] = useState<AgentProvider | null>(null);
  const openRow = useRef<HTMLDivElement>(null);
  const latestOpenId = useRef(openId);
  latestOpenId.current = openId;

  useEffect(() => {
    loadAgentDirectory(true).catch(() => setDirectoryFailed(true));
  }, []);

  useEffect(() => {
    if (!revealed) return;
    setOpenId(revealed);
    setFollowed(null);
  }, [revealed, revealTarget]);

  const rows = PROVIDERS.map((agent) => {
    const entry = directory?.entries.find((item) => item.provider === agent.id);
    return { ...agent, entry, state: agentRowState(agent, { entry, busy: busy[agent.id], failure: failures[agent.id], directoryFailed }) };
  });
  const shownCount = PROVIDERS.length - hidden.size;

  // A row with nothing left to set up closes.
  const openable = rows.some((row) => row.id === openId && row.state.action?.does === 'open');
  useEffect(() => {
    if (openId && !openable) setOpenId(null);
  }, [openId, openable]);

  useKeepInView(openRow, openable && openId === followed ? openId : null);

  const toggleOpen = (id: AgentProvider) => {
    const next = openId === id ? null : id;
    setOpenId(next);
    setFollowed(next);
  };

  const run = async (id: AgentProvider, step: () => Promise<boolean>) => {
    if (await step()) return;
    // A failure opens its own row, unless another one is in use.
    if (latestOpenId.current && latestOpenId.current !== id) return;
    setOpenId(id);
    setFollowed(id);
  };
  const runCheck = (id: AgentProvider) => void run(id, async () => {
    const answered = await check(id);
    if (id === 'antigravity') forgetAntigravityReadings();
    return answered;
  });
  const runInstall = (entry: AgentRuntimeEntry) => void run(entry.provider, () => install(entry));

  const toggleShown = (id: AgentProvider) => {
    if (hidden.has(id)) {
      setAgentShown(id, true);
    } else if (shownCount > 1) {
      setAgentShown(id, false);
      useAppStore.getState().moveUnsentDraftsOffAgent(id);
    }
  };

  return <section className="agents-table" aria-label="Agents">
    <div className="agents-head">
      <div data-settings-label="Show in Composer">
        <span>Show in Composer</span>
        {hidden.size > 0 && <button type="button" className="agents-show-all" onClick={showAllAgents}>Show all</button>}
      </div>
      <div className="agents-head-connection">Connection</div>
    </div>
    {rows.map(({ id, label, entry, state }) => {
      const shown = !hidden.has(id);
      const open = openId === id && state.action?.does === 'open';
      return <div
        key={id}
        ref={open ? openRow : undefined}
        className={`agent-item${open ? ' is-open' : ''}`}
        data-agent={id}
        data-settings-label={label}
        data-settings-id={`Agents:${label}`}
      >
        <div className={`agent-line${state.tone === 'ready' ? '' : ' has-status'}`}>
          <button
            type="button"
            role="checkbox"
            className="agent-pick"
            aria-label={`Show ${label} in Composer`}
            aria-checked={shown}
            aria-disabled={shown && shownCount === 1}
            onClick={() => toggleShown(id)}
          >
            <span className="agent-check">{shown && <Check className="h-[11px] w-[11px]" strokeWidth={3} />}</span>
            <AgentProviderLogo provider={id} className="h-5 w-5" />
            <span className="agent-name">{label}</span>
          </button>
          <div className="agent-connection">
            <span className={`agent-status is-${state.tone}`} role="status">{state.status}</span>
            {state.action && <button
              type="button"
              className={`agent-btn ${state.action.quiet ? 'is-quiet' : 'is-outline'}`}
              aria-label={`${state.action.label}, ${label}`}
              aria-expanded={state.action.does === 'open' ? open : undefined}
              onClick={() => (state.action?.does === 'install' && entry ? runInstall(entry) : toggleOpen(id))}
            >
              {state.action.label}{state.action.chevron && <ChevronDown className="h-3 w-3" />}
            </button>}
          </div>
        </div>
        {open && <div className="agent-config">
          <AgentSetup label={label} state={state} busy={busy[id]} onCheck={() => runCheck(id)} onInstall={() => entry && runInstall(entry)} />
          {id === 'antigravity' && entry?.state === 'ready' && <AgentField label="Version">
            <span className="agent-field-value">{entry.version ? `agy ${entry.version}` : entry.summary}</span>
            <AgentRetryButton step="check" busy={busy[id]} onClick={() => runCheck(id)} />
          </AgentField>}
          {id === 'antigravity' && <AntigravitySettingsPanel entry={entry} onChanged={() => void refresh('antigravity')} />}
          {id === 'deepseek' && entry?.state !== 'not_installed' && <DeepseekKeyPanel onClose={() => setOpenId(null)} onChanged={() => void refresh('deepseek')} />}
          {id === 'bubble' && <BubbleProviderSettings revealTarget={revealTarget?.id} onChanged={() => void refresh('bubble')} />}
          {state.docsUrl && <AgentField label="Setup guide">
            <button type="button" className="agent-btn is-flush agent-guide" onClick={() => void window.electron.openExternalUrl(state.docsUrl!)}>
              <span>{state.docsUrl.replace(/^https?:\/\/|\/$/g, '')}</span><ExternalLink className="h-3 w-3" />
            </button>
          </AgentField>}
          {id === 'antigravity' && <AntigravityUsageNotes />}
        </div>}
      </div>;
    })}
  </section>;
}

/** Why the agent does not work, and what the user can do about it. */
function AgentSetup({ label, state, busy, onCheck, onInstall }: {
  label: string;
  state: AgentRowState;
  busy?: AgentSetupStep;
  onCheck: () => void;
  onInstall: () => void;
}) {
  const { error, command, note } = state;
  const checkAgain = error?.retry !== 'check' && <AgentRetryButton step="check" busy={busy} onClick={onCheck} />;
  return <>
    {error && <AgentField label="Error">
      <span className="agent-field-value">
        {renderAgentText(error.message)}
        {error.detail && <span className="agent-error-detail">{renderAgentText(error.detail)}</span>}
      </span>
      <AgentRetryButton step={error.retry} busy={busy} onClick={error.retry === 'install' ? onInstall : onCheck} />
    </AgentField>}
    {command && <AgentField label="Run in Terminal">
      <AgentCommand command={command} label={`${label} command`} />
      {checkAgain}
    </AgentField>}
    {note && <AgentField label="Setup">
      <span className="agent-field-value">{renderAgentText(note)}</span>
      {checkAgain}
    </AgentField>}
  </>;
}

/**
 * Scrolls the pane until the open row shows whole, or from its top when it is
 * taller than the pane. Its contents arrive after it opens, so this goes on
 * until the user does something in the pane.
 */
function useKeepInView(row: RefObject<HTMLDivElement | null>, openId: AgentProvider | null) {
  const show = useCallback(() => {
    const element = row.current;
    const pane = element?.closest<HTMLElement>('.aegis-settings-panel');
    if (!element || !pane) return;
    const box = element.getBoundingClientRect();
    const view = pane.getBoundingClientRect();
    const head = pane.querySelector('.agents-head')?.getBoundingClientRect().height ?? 0;
    const over = Math.min(box.bottom - view.bottom + 16, box.top - view.top - head - 8);
    if (over > 0) pane.scrollTop += over;
  }, [row]);

  useLayoutEffect(() => {
    const element = row.current;
    const pane = element?.closest<HTMLElement>('.aegis-settings-panel');
    if (!openId || !element || !pane) return;
    show();
    const observer = new ResizeObserver(show);
    observer.observe(element);
    const stop = () => observer.disconnect();
    const events = ['wheel', 'pointerdown', 'keydown'] as const;
    // The click that opened the row is over by the time these listen.
    events.forEach((name) => pane.addEventListener(name, stop, { passive: true }));
    return () => {
      stop();
      events.forEach((name) => pane.removeEventListener(name, stop));
    };
  }, [openId, row, show]);
}
