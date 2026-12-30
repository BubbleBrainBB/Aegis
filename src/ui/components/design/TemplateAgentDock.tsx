import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { composerEnterAction } from '../../../shared/app-preferences';
import {
  parseTemplateStyle,
  type Platform,
  type TemplateRequest,
  type TemplateStyle,
  type TemplateTurn,
} from '../../../shared/publishing';
import { useClaudeModelConfig } from '../../hooks/useClaudeModelConfig';
import { useCodexModelConfig } from '../../hooks/useCodexModelConfig';
import { useAppPreferences } from '../../store/useAppPreferences';
import { buildClaudeModelOptions, formatClaudeModelLabel, loadPreferredClaudeModel } from '../../utils/claude-model';
import { loadPreferredProvider } from '../../utils/provider';
import { getDefaultClaudeReasoningEffort } from '../../utils/claude-reasoning';
import type { ClaudeReasoningEffort } from '../../types';
import { ComposerAgentModelPicker } from '../ComposerAgentControls';
import { ComposerPromptEditor, type ComposerPromptEditorHandle } from '../ComposerPromptEditor';
import { ArrowUp, ChevronUp, Minus, Square, SquarePen } from '../icons';
import { ProviderIcon } from '../AgentModelPicker';
import { DockSnapTargets, useDockDrag, type DockCorner } from './DesignChrome';

type Model = Pick<TemplateRequest, 'provider' | 'model' | 'effort' | 'fast'>;
type Message = Model & {
  id: string;
  instruction: string;
  result?: TemplateTurn;
  error?: string;
};

function useModels() {
  const claude = useClaudeModelConfig();
  const codex = useCodexModelConfig();
  const [provider, setProvider] = useState(loadPreferredProvider);
  const [claudeId, setClaudeId] = useState(loadPreferredClaudeModel);
  const [codexId, setCodexId] = useState<string>();
  const [claudeEffort, setClaudeEffort] = useState<ClaudeReasoningEffort>();
  const [codexEffort, setCodexEffort] = useState<string>();
  const [fast, setFast] = useState(false);
  const options = buildClaudeModelOptions(claude, claude.options.length ? [] : ['haiku', 'sonnet', 'opus']);
  const claudeModels = options.map((value) => ({
    key: 'claude:' + value,
    value,
    label: formatClaudeModelLabel(value, claude.listed),
  }));
  const codexModels = codex.availableModels.filter((m) => m.enabled !== false);
  const claudeChoice = claudeModels.find((m) => m.value === (claudeId || claude.defaultModel)) ?? claudeModels[0];
  const codexChoice = codexModels.find((m) => m.name === (codexId || codex.defaultModel)) ?? codexModels[0];
  const selected: Model =
    provider === 'codex'
      ? {
          provider: 'codex',
          model: codexChoice?.name ?? 'default',
          effort: codexEffort ?? codexChoice?.defaultReasoningEffort ?? undefined,
          fast: fast && !!codexChoice?.supportsFastMode,
        }
      : {
          provider: 'claude',
          model: claudeChoice.value,
          effort: claudeEffort ?? getDefaultClaudeReasoningEffort(claudeChoice.value),
        };
  return {
    selected,
    picker: {
      agentProvider: selected.provider,
      modelValue: selected.model,
      modelLabel: provider === 'codex' ? codexChoice?.label || codexChoice?.name || 'Default' : claudeChoice.label,
      modelValueByProvider: { claude: claudeChoice.value, codex: codexChoice?.name ?? 'default' },
      allAgentModelOptions: {
        claude: claudeModels,
        codex: [{ key: 'codex:default', value: 'default', label: 'Default' }],
      },
      codexModels: codexModels.length ? codexModels : undefined,
      claudeReasoningEffort: claudeEffort ?? getDefaultClaudeReasoningEffort(claudeChoice.value),
      codexReasoningEffort: codexEffort ?? codexChoice?.defaultReasoningEffort,
      codexFastMode: fast && !!codexChoice?.supportsFastMode,
      onAgentChange: setProvider,
      onClaudeReasoningEffortChange: (value: ClaudeReasoningEffort) => {
        setProvider('claude');
        setClaudeEffort(value);
      },
      onCodexReasoningEffortChange: (value: string) => {
        setProvider('codex');
        setCodexEffort(value);
      },
      onCodexFastModeChange: (value: boolean) => {
        setProvider('codex');
        setFast(value);
      },
      onModelChange: (option: { value: string }, agent = provider) => {
        setProvider(agent);
        if (agent === 'codex') {
          setCodexId(option.value);
          setCodexEffort(undefined);
          setFast(false);
        } else {
          setClaudeId(option.value);
          setClaudeEffort(undefined);
        }
      },
    },
  };
}

export function TemplateAgentDock({
  platform,
  style,
  commit,
  working,
  setWorking,
  hidden,
  stage,
  corner,
  setCorner,
}: {
  corner: DockCorner;
  setCorner: (corner: DockCorner) => void;
  stage: RefObject<HTMLDivElement | null>;
  platform: Platform;
  style: TemplateStyle;
  commit: (style: TemplateStyle) => void;
  working: boolean;
  setWorking: (working: boolean) => void;
  hidden: boolean;
}) {
  const { dock, drag, dragHandlers, position } = useDockDrag(stage, corner, setCorner);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState('');
  const [cursor, setCursor] = useState(0);
  const editor = useRef<ComposerPromptEditorHandle>(null);
  const log = useRef<HTMLDivElement>(null);
  const active = useRef<string | null>(null);
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  const { selected, picker } = useModels();
  const enterBehavior = useAppPreferences((s) => s.enterBehavior);
  const draft = !messages.length;
  const next = messages.find((m) => !m.result && !m.error);

  useLayoutEffect(() => {
    if (open && !hidden) editor.current?.focus();
  }, [open, hidden, draft]);
  useLayoutEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, messages]);

  function stop() {
    const id = active.current;
    active.current = null;
    if (id) void window.electron.pages.cancelTemplate(id).catch(() => {});
  }
  useLayoutEffect(() => stop, []);

  // Process follow-ups in order, starting each with the last committed preview.
  // A stopped request cannot commit, even if its provider races cancellation.
  useEffect(() => {
    if (!next || active.current) return;
    const { id, instruction, provider, model, effort, fast } = next;
    active.current = id;
    const finish = (patch: Partial<Message>) => {
      active.current = null;
      setMessages((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    };
    const history = messages.flatMap((item) => (item.result ? [item.result] : [])).slice(-12);
    void window.electron.pages
      .adjustTemplate({ id, platform, provider, model, effort, fast, style, history, instruction })
      .then((result) => {
        if (active.current !== id) return;
        commit(parseTemplateStyle(result.style));
        finish({ result });
      })
      .catch((error) => {
        if (active.current !== id) return;
        const reason = error instanceof Error ? error.message : String(error);
        finish({
          error: reason.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') || 'Request failed.',
        });
      });
  }, [next, messages, platform, style, commit]);
  useLayoutEffect(() => {
    setWorking(!!next);
  }, [next, setWorking]);

  function send() {
    const instruction = prompt.trim();
    if (!instruction || instruction.length > 2000 || hidden) return;
    const message = { id: crypto.randomUUID(), instruction, ...selected };
    setMessages((items) => [...items, message]);
    setPrompt('');
    setCursor(0);
    editor.current?.focus();
  }

  return (
    <div
      className="pub-template-chat"
      hidden={hidden}
      onKeyDownCapture={(event) => {
        // Base UI consumes Escape before it bubbles. Keep the native dialog open.
        if (event.key === 'Escape' && (portal?.querySelector('[role=menu]') || event.nativeEvent.isComposing))
          event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open && !event.defaultPrevented && !event.nativeEvent.isComposing) {
          event.preventDefault();
          setOpen(false);
        }
      }}
    >
      <div ref={setPortal} className="absolute" />
      {drag && <DockSnapTargets />}
      <div
        ref={dock}
        role="complementary"
        aria-label="Template conversation"
        data-design-dock={open ? (draft ? 'composer' : 'chat') : 'pill'}
        data-design-dock-corner={corner}
        className={
          'design-dock absolute z-30 flex flex-col overflow-hidden ' +
          (open ? 'rounded-[16px]' : 'rounded-full') +
          (drag ? ' is-dragging' : '')
        }
        style={position}
      >
        {open ? (
          <div
            className="design-dock-handle flex h-9 shrink-0 items-center gap-1 border-b border-[var(--panel-soft-divider)] pl-2 pr-1.5"
            {...dragHandlers}
            onPointerDown={(event) => {
              // On small stages the open composer occupies a fixed row below the board.
              if (
                event.currentTarget.parentElement?.offsetParent === stage.current &&
                getComputedStyle(event.currentTarget.parentElement).position === 'absolute'
              )
                dragHandlers.onPointerDown(event);
            }}
          >
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center">
              <ProviderIcon provider={selected.provider} />
            </span>
            <span className="min-w-0 flex-1 truncate px-1 text-[12.5px] font-medium">
              {draft ? 'New chat' : 'Ask Agent'}
            </span>
            {!draft && (
              <button
                type="button"
                aria-label="New chat"
                title="New chat"
                disabled={working}
                onClick={() => {
                  setMessages([]);
                  setPrompt('');
                  setCursor(0);
                }}
              >
                <SquarePen size={14} />
              </button>
            )}
            <button type="button" aria-label="Minimize" title="Minimize" onClick={() => setOpen(false)}>
              <Minus size={14} />
            </button>
          </div>
        ) : (
          <div className="design-dock-handle flex items-center gap-2 py-1.5 pl-2 pr-2" {...dragHandlers}>
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center">
              <ProviderIcon provider={selected.provider} />
            </span>
            <span className="flex flex-col text-[12.5px]">
              <span className="font-medium">Ask Agent</span>
              <span className="text-[var(--text-muted)]">{working ? 'Working…' : 'Ready'}</span>
            </span>
            <button type="button" aria-label="Ask Agent" title="Ask Agent" onClick={() => setOpen(true)}>
              <ChevronUp size={14} />
            </button>
          </div>
        )}
        <div className={open ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          {!draft && (
            <div
              ref={log}
              role="log"
              aria-label="Template messages"
              className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[14px] leading-[1.6] select-text"
            >
              {messages.map((message) => (
                <div key={message.id} className="mb-5 space-y-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <div
                    className="ml-auto w-fit max-w-full rounded-[var(--radius-xl)] px-5 py-2.5"
                    style={{
                      background: 'var(--user-bubble-bg)',
                      color: 'var(--user-bubble-text)',
                      boxShadow: 'var(--user-bubble-shadow)',
                    }}
                  >
                    {message.instruction}
                  </div>
                  {message.error ? (
                    <div role="alert" className="text-[var(--text-secondary)]">
                      {message.error}
                    </div>
                  ) : message.result ? (
                    <div>{message.result.reply}</div>
                  ) : (
                    <div role="status" className="text-[13px] text-[var(--text-muted)]">
                      {message === next ? 'Working…' : 'Queued'}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className={draft ? 'design-dock-composer' : 'shrink-0 px-3 pb-3'}>
            <div className="aegis-composer-surface rounded-[22px] border transition-[border-color,box-shadow] duration-200">
              <ComposerPromptEditor
                ref={editor}
                value={prompt}
                cursorIndex={cursor}
                onChange={(text, index) => {
                  setPrompt(text);
                  setCursor(index);
                }}
                onKeyDown={(event) => {
                  if (
                    !event.nativeEvent.isComposing &&
                    event.keyCode !== 229 &&
                    composerEnterAction(event, prompt, enterBehavior).send
                  ) {
                    event.preventDefault();
                    send();
                  }
                }}
                placeholder={working ? 'Ask for follow-up changes' : 'Describe a template change…'}
                className="w-full bg-transparent px-4 pt-3 pb-1 text-[14px] outline-none resize-none min-h-[56px] max-h-[200px] disabled:opacity-50"
              />
              {prompt.trim().length > 2000 && (
                <div role="alert" className="px-4 text-xs">
                  Use up to 2,000 characters.
                </div>
              )}
              <div className="aegis-composer-toolbar flex justify-end items-center gap-2 px-2.5 pb-2">
                <ComposerAgentModelPicker
                  {...picker}
                  allowedAgents={['claude', 'codex']}
                  portalContainer={portal}
                  disabled={working}
                />
                {working && !prompt.trim() ? (
                  <button
                    type="button"
                    aria-label="Stop"
                    title="Stop"
                    className="pub-chat-send"
                    onClick={() => {
                      stop();
                      setMessages((items) =>
                        items.map((item) => (item.result || item.error ? item : { ...item, error: 'Stopped' })),
                      );
                    }}
                  >
                    <Square className="h-2.5 w-2.5" fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="pub-chat-send"
                    title="Send"
                    aria-label="Send"
                    disabled={!prompt.trim() || prompt.trim().length > 2000}
                    onClick={send}
                  >
                    <ArrowUp size={20} strokeWidth={2.5} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
