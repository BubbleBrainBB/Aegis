import { Popover } from '@base-ui-components/react/popover';
import { useRef, useState, type ReactNode } from 'react';
import type { BotInfo } from '../../shared/bots';
import { useBotStore } from '../store/useBotStore';
import { newTaskInProject } from '../utils/project-actions';
import { openTask } from '../utils/task-state';
import type { TaskGroup } from '../utils/task-groups';
import { ChevronDown, ChevronRight, Plus, SquarePen, X } from './icons';
import { TaskOwnerMark } from './TaskBotAvatar';
import * as Dialog from './ui/dialog';

export type BotTaskTarget = { botId: string; project: string | null };

function BotDetails({ bot, tasks }: { bot: BotInfo; tasks: TaskGroup['tasks'] }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`About ${bot.name}`}
        className="flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-[var(--sidebar-item-hover)]"
      >
        <TaskOwnerMark bot={bot} size={19} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={6} collisionPadding={8} className="z-[9998]">
          <Popover.Popup
            aria-label={bot.name}
            data-task-bot-details
            className="popover-surface sidebar-scrollbar max-h-[var(--available-height)] w-[288px] max-w-[calc(100vw-16px)] overflow-y-auto p-2 text-left text-[13px] text-[var(--text-primary)]"
          >
            <button
              type="button"
              className="flex w-full items-center gap-2.5 rounded-md p-2 text-left hover:bg-[var(--sidebar-item-hover)]"
              aria-label={`Open conversation with ${bot.name}`}
              onClick={() => openTask(bot.sessionId)}
            >
              <TaskOwnerMark bot={bot} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium" title={bot.name}>{bot.name}</span>
                <span className="block truncate text-[12px] text-[var(--text-secondary)]">{bot.role}</span>
              </span>
              <ChevronRight className="size-4 text-[var(--text-muted)]" />
            </button>
            {bot.instructions && <p className="line-clamp-3 break-words px-2 text-[12px] text-[var(--text-secondary)]">{bot.instructions}</p>}
            <div className="mt-2 border-t border-[var(--border)] px-2 py-1.5 text-[12px] text-[var(--text-muted)]">
              Tasks in this view · {tasks.length}
            </div>
            <div className="sidebar-scrollbar max-h-48 overflow-y-auto">
              {open && tasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  className="block h-7 w-full truncate rounded-md px-2 text-left hover:bg-[var(--sidebar-item-hover)]"
                  onClick={() => openTask(task.id)}
                  title={task.title}
                >
                  {task.title}
                </button>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The avatar and + are independent of folding the group. */
export function TaskBotGroup({ group, count, expanded, onToggle, project, onNew }: {
  group: TaskGroup;
  count: ReactNode;
  expanded?: boolean;
  onToggle?: () => void;
  project: string | null;
  onNew: (target: BotTaskTarget) => void;
}) {
  const { bot, label } = group;
  const newTask = () => {
    if (!bot) return newTaskInProject(project ?? '');
    // A remote group's path may also exist on this Mac. Never infer a local
    // project from a remote task, a chat folder, or a bot's previous work.
    const local = project && group.tasks.some((task) =>
      !task.device && !task.id.startsWith('rh-') && !task.isChat &&
      (task.projectCwd?.trim() || task.cwd?.trim()) === project
    );
    onNew({ botId: bot.id, project: local ? project : null });
  };
  const name = <><span className="truncate font-medium" title={label}>{label}</span>{count}</>;
  return (
    <>
      {bot ? <BotDetails bot={bot} tasks={group.tasks} /> : <TaskOwnerMark size={18} />}
      {onToggle ? (
        <button type="button" aria-expanded={expanded} onClick={onToggle} className="flex h-full min-w-0 flex-1 items-center gap-2">
          {name}
          <ChevronRight className={`size-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </button>
      ) : <span className="flex min-w-0 flex-1 items-center gap-2">{name}</span>}
      <button
        type="button"
        className="flex size-6 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
        aria-label={bot ? `New task for ${label}` : 'New task without a bot'}
        onClick={newTask}
      >
        <Plus className="size-4" />
      </button>
    </>
  );
}

export function BotTaskDialog({ target, onClose }: { target: BotTaskTarget; onClose: () => void }) {
  const bots = useBotStore((state) => state.bots);
  const [botId, setBotId] = useState(target.botId);
  const [prompt, setPrompt] = useState('');
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  // Chromium can match :focus-visible on a mouse-focused native select.
  // Track input in this dialog without moving focus or changing native key handling.
  const [keyboardFocus, setKeyboardFocus] = useState(true);
  const bot = bots.find((entry) => entry.id === botId);
  const disabled = !bot || !prompt.trim() || pending;
  const submit = async () => {
    if (disabled) return;
    setPending(true);
    setError('');
    try {
      const result = await window.electron.bots.startTask({ botId, prompt: prompt.trim(), project: target.project });
      if (result.ok) onClose();
      else setError(result.error);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[9998] bg-black/25" />
        <Dialog.Content
          data-task-bot-draft
          initialFocus={promptRef}
          onPointerDownCapture={() => setKeyboardFocus(false)}
          onKeyDownCapture={(event) => {
            if (event.key !== 'Tab' && !(event.target instanceof HTMLSelectElement)) return;
            if (!['Shift', 'Meta', 'Control', 'Alt'].includes(event.key)) setKeyboardFocus(true);
          }}
          className="fixed left-1/2 top-[16vh] z-[9999] max-h-[80vh] w-[750px] max-w-[calc(100vw-24px)] -translate-x-1/2 overflow-y-auto rounded-[21px] bg-[var(--app-chrome-bg)] px-1.5 pb-1.5 text-[12px] font-medium text-[var(--text-primary)] shadow-[var(--popover-shadow-lg)]"
        >
          <div className="flex h-11 items-center justify-between px-1">
            <Dialog.Title className="inline-flex h-[26px] items-center gap-1.5 rounded-full border border-[var(--popover-border)] bg-[var(--popover-bg)] px-2.5 text-[13px] font-medium tracking-normal shadow-xs">
              <SquarePen aria-hidden className="size-3.5" /> New task
            </Dialog.Title>
            <Dialog.Close aria-label="Close" disabled={pending} className="flex size-7 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)]">
              <X className="size-4" />
            </Dialog.Close>
          </div>
          <div className="rounded-[15px] border border-[var(--popover-border)] bg-[var(--popover-bg)]">
            <textarea
              ref={promptRef}
              aria-label="Task description" placeholder="What should this bot do?"
              value={prompt} disabled={pending} onChange={(event) => setPrompt(event.target.value)}
              className="sidebar-scrollbar mt-4 block field-sizing-content max-h-[min(40vh,80vh-150px)] min-h-[min(112px,25vh)] w-full resize-none bg-transparent px-[18px] pb-4 text-[15px] leading-6 font-normal outline-hidden placeholder:text-[18px] placeholder:font-semibold placeholder:text-[var(--text-secondary)]/80"
            />
            {error && <p role="alert" className="wrap-anywhere px-[18px] pb-2 text-[var(--error)]">{error}</p>}
            <div className="flex flex-wrap items-center gap-3 px-3 pt-2 pb-3">
              <label
                className={`relative inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-[var(--popover-border)] px-2 text-[var(--text-secondary)] shadow-xs hover:bg-[var(--sidebar-item-hover)] ${
                  keyboardFocus ? 'focus-within:border-[var(--text-secondary)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)]' : ''
                }`}
              >
                <TaskOwnerMark bot={bot} size={14} />
                <span aria-hidden className="truncate">{bot?.name ?? 'Unavailable bot'}</span>
                <ChevronDown aria-hidden className="size-3 shrink-0" />
                <select
                  aria-label="Bot" title={bot?.name} value={botId} disabled={pending}
                  onChange={(event) => setBotId(event.target.value)}
                  className="absolute inset-0 size-full cursor-pointer opacity-0 outline-hidden disabled:cursor-default"
                >
                  {!bot && <option value={botId} disabled>Unavailable bot</option>}
                  {bots.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <div className="ml-auto flex items-center gap-1.5">
                <button type="button" disabled={pending} onClick={onClose} className="h-6 rounded-full px-2.5 text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)]">Cancel</button>
                <button type="button" disabled={disabled} onClick={submit} className="h-6 rounded-full bg-[var(--accent)] px-3 text-[var(--accent-foreground)] enabled:hover:bg-[var(--accent-hover)] disabled:opacity-50">Start task</button>
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
