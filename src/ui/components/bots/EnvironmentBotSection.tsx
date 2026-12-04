import { useEffect } from 'react';
import { toast } from 'sonner';
import { describeBotRoutineSchedule, type BotInfo, type BotNoteInfo, type BotRoutineInfo } from '../../../shared/bots';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { useAppStore } from '../../store/useAppStore';
import { useBotStore } from '../../store/useBotStore';
import type { SessionView } from '../../types';
import { formatAge } from '../../utils/sidebar-view';
import { openTask } from '../../utils/task-state';
import { Clock, FileText, LoaderCircle, MoreHorizontal, Plus } from '../icons';
import { confirmDialog } from '../ui/confirm-dialog';
import * as DropdownMenu from '../ui/dropdown-menu';
import { BotAvatar } from './BotAvatar';
import { openEditBotDialog } from './BotDialog';
import { openRoutineDialog } from './RoutineDialog';

const HEAD = 'flex items-baseline gap-1.5 px-2 py-1 text-[12px] font-medium text-[var(--text-secondary)]';
const MENU_BUTTON =
  'mt-0.5 inline-flex h-7 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] opacity-0 hover:bg-[var(--sidebar-item-hover)] focus-visible:opacity-100 group-hover/row:opacity-100 data-[popup-open]:opacity-100';

const EMPTY_ROUTINES: BotRoutineInfo[] = [];
const EMPTY_NOTES: BotNoteInfo[] = [];

/** How a routine stands, in a few words under its name. */
function routineStanding(routine: BotRoutineInfo, now: number): { text: string; warn: boolean } {
  if (routine.running) return { text: 'Running now', warn: false };
  if (!routine.enabled) return { text: routine.pausedReason ?? 'Paused', warn: Boolean(routine.pausedReason) };
  const age = routine.lastRunAt ? formatAge(routine.lastRunAt, Math.max(now, routine.lastRunAt)) : '';
  const ago = age === 'now' ? 'just now' : `${age} ago`;
  if (routine.lastOutcome === 'failed') return { text: `Could not run: ${routine.lastError ?? 'unknown reason'}`, warn: true };
  if (routine.lastOutcome === 'reported') return { text: `Read only · found something ${ago}`, warn: false };
  if (routine.lastOutcome === 'nothing') return { text: `Read only · nothing new ${ago}`, warn: false };
  return { text: 'Read only · not run yet', warn: false };
}

async function act<T extends { ok: boolean; error?: string }>(run: Promise<T>, botId: string): Promise<void> {
  try {
    const result = await run;
    if (!result.ok && result.error) toast.error(result.error);
  } catch (failure) {
    toast.error(failure instanceof Error ? failure.message : String(failure));
  }
  await useBotStore.getState().loadDetails(botId);
}

function RoutineRow({ bot, routine, now, onNavigate }: { bot: BotInfo; routine: BotRoutineInfo; now: number; onNavigate: () => void }) {
  const standing = routineStanding(routine, now);
  const openRun = () => {
    if (!routine.lastRunSessionId || !useAppStore.getState().sessions[routine.lastRunSessionId]) return;
    openTask(routine.lastRunSessionId);
    onNavigate();
  };
  const remove = async () => {
    const confirmed = await confirmDialog({
      title: `Remove ${routine.name}?`,
      description: `${bot.name} stops running it. What it found so far stays in the conversation.`,
      confirmLabel: 'Remove routine',
    });
    if (confirmed) await act(window.electron.bots.removeRoutine(routine.id), bot.id);
  };
  return (
    <div className="group/row flex items-start" data-bot-routine={routine.id}>
      <button
        type="button"
        className={`environment-summary-row min-w-0 flex-1 !items-start ${routine.lastRunSessionId ? '' : '!cursor-default'}`}
        title={`${routine.name}\n${routine.prompt}`}
        onClick={openRun}
      >
        {routine.running ? (
          <LoaderCircle className="mt-[3px] h-3.5 w-3.5 shrink-0 animate-spin text-[var(--text-muted)]" />
        ) : (
          <Clock className="mt-[3px] h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className={`min-w-0 flex-1 truncate ${routine.enabled ? '' : 'text-[var(--text-muted)]'}`}>{routine.name}</span>
            <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">{describeBotRoutineSchedule(routine.schedule)}</span>
          </span>
          <span className={`min-w-0 truncate text-[12px] leading-4 ${standing.warn ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`} data-bot-routine-standing>
            {standing.text}
          </span>
        </span>
      </button>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button type="button" aria-label={`${routine.name} options`} className={MENU_BUTTON}>
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content data-environment-hub-layer align="end" sideOffset={4}>
            <DropdownMenu.Item disabled={routine.running} onSelect={() => void act(window.electron.bots.runRoutine(routine.id), bot.id)}>Run now</DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => openRoutineDialog(bot, routine)}>Edit…</DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => void act(window.electron.bots.enableRoutine(routine.id, !routine.enabled), bot.id)}>
              {routine.enabled ? 'Pause' : 'Resume'}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => void remove()}>Remove</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

/**
 * What a task a bot does has at the top of its Environment card: which bot
 * does it, and who gave it. Nothing for any other task.
 */
export function EnvironmentBotTaskSection({ sessionId, onNavigate }: { sessionId: string; onNavigate: () => void }) {
  const task = useBotStore((state) => state.tasks.find((entry) => entry.sessionId === sessionId) ?? null);
  const bot = useBotStore((state) => (task ? (state.bots.find((entry) => entry.id === task.botId) ?? null) : null));
  const asker = useBotStore((state) => (task?.givenBy === 'bot' ? (state.bots.find((entry) => entry.id === task.askedByBotId) ?? null) : null));
  const mainBotSessionId = useAppStore((state) => state.mainBotSessionId);
  if (!task || !bot) return null;
  const giverSession = task.givenBy === 'aegis' ? mainBotSessionId : asker?.sessionId ?? null;
  const ROW = 'flex min-h-7 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] leading-5';
  const giver = (
    <>
      <span className="min-w-0 flex-1 text-[var(--text-secondary)]">Given by</span>
      {task.givenBy === 'aegis' ? <BotAvatar shape="circle" color="black" size={14} /> : asker ? <BotAvatar shape={asker.avatarShape} color={asker.avatarColor} size={14} /> : null}
      <span className="shrink-0 text-[var(--text-primary)]">{task.givenBy === 'aegis' ? 'Aegis' : task.givenBy === 'bot' ? (asker?.name ?? 'Another bot') : 'You'}</span>
    </>
  );
  return (
    <section className="environment-summary-section px-1.5" aria-label="Bot" data-bot-task-card={bot.id}>
      <div className={HEAD}><span>Task</span></div>
      <button type="button" className={`${ROW} hover:bg-[var(--sidebar-item-hover)]`} data-bot-task-done-by onClick={() => { openTask(bot.sessionId); onNavigate(); }}>
        <span className="min-w-0 flex-1 text-[var(--text-secondary)]">Done by</span>
        <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={14} />
        <span className="shrink-0 text-[var(--text-primary)]">{bot.name}</span>
        {bot.role ? <span className="shrink-0 text-[12px] text-[var(--text-muted)]">{bot.role}</span> : null}
      </button>
      {giverSession ? (
        <button type="button" className={`${ROW} hover:bg-[var(--sidebar-item-hover)]`} data-bot-task-given-by onClick={() => { openTask(giverSession); onNavigate(); }}>{giver}</button>
      ) : (
        <div className={ROW} data-bot-task-given-by>{giver}</div>
      )}
    </section>
  );
}

/**
 * What a bot's conversation has at the top of its Environment card: who it
 * is and what it is for, its routines and its notes. Its tasks are not
 * listed here (the sidebar hangs them under the bot), nor the agent it runs
 * on (the composer names it).
 */
export function EnvironmentBotSection({ bot, session, open, onNavigate }: { bot: BotInfo; session: SessionView; open: boolean; onNavigate: () => void }) {
  const routines = useBotStore((state) => state.routines[bot.id] ?? EMPTY_ROUTINES);
  const notes = useBotStore((state) => state.notes[bot.id] ?? EMPTY_NOTES);
  const now = useMinuteClock();
  // Its notes are files its agent edits: read again whenever a turn of it ends.
  useEffect(() => {
    if (open && session.status !== 'running') void useBotStore.getState().loadDetails(bot.id);
  }, [bot.id, open, session.status]);

  const notesFolder = `${bot.folder.replace(/[\\/]+$/, '')}/notes`;
  const openNote = (note: BotNoteInfo) => {
    void window.electron.getProjectTree(notesFolder)
      .then((tree) => {
        const file = tree?.children?.find((child) => child.kind === 'file' && child.name === `${note.name}.md`);
        if (!tree || !file) throw new Error('missing');
        useAppStore.getState().setProjectTree(notesFolder, tree);
        useAppStore.getState().openProjectFileInRightPanel({ cwd: notesFolder, path: file.path });
        onNavigate();
      })
      .catch(() => toast.error('Could not open that note.'));
  };

  return (
    <>
      <section className="environment-summary-section px-1.5" aria-label="Bot" data-bot-card={bot.id}>
        <div className="group/row flex items-center gap-2.5 px-2 py-1">
          <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={32} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[13px] font-medium leading-[18px] text-[var(--text-primary)]">{bot.name}</span>
            <span className="truncate text-[12px] leading-4 text-[var(--text-muted)]" data-bot-card-role>{bot.role || 'Bot'}</span>
          </div>
          <button type="button" aria-label="Edit bot" title="Edit bot" className={`${MENU_BUTTON} !mt-0`} onClick={() => openEditBotDialog(bot)}>
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>
      <section className="environment-summary-section px-1.5" aria-label="What it is for" data-bot-duty>
        <div className={HEAD}><span>What it is for</span></div>
        {bot.instructions ? (
          <p className="m-0 line-clamp-6 whitespace-pre-wrap px-2 pb-1 text-[13px] leading-5 text-[var(--text-primary)]" title={bot.instructions}>{bot.instructions}</p>
        ) : (
          <button type="button" className="environment-summary-row text-[var(--text-muted)]" onClick={() => openEditBotDialog(bot)}>
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span>Say what it is for</span>
          </button>
        )}
      </section>
      <section className="environment-summary-section px-1.5" aria-label="Routines" data-bot-routines>
        <div className={HEAD}>
          <span>Routines</span>
          {routines.length ? <span className="font-normal text-[var(--text-muted)]">· {routines.length}</span> : null}
        </div>
        {routines.map((routine) => <RoutineRow key={routine.id} bot={bot} routine={routine} now={now} onNavigate={onNavigate} />)}
        <button type="button" className="environment-summary-row text-[var(--text-muted)]" data-bot-add-routine onClick={() => openRoutineDialog(bot)}>
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span>Add routine</span>
        </button>
      </section>
      <section className="environment-summary-section px-1.5" aria-label="Notes" data-bot-notes>
        <div className={HEAD}>
          <span>Notes</span>
          {notes.length ? <span className="font-normal text-[var(--text-muted)]">· {notes.length}</span> : null}
        </div>
        {notes.length === 0 ? (
          <div className="px-2 py-1 text-[12px] text-[var(--text-muted)]">None yet. {bot.name} writes them as it learns how you work.</div>
        ) : notes.map((note) => (
          <button key={note.name} type="button" className="environment-summary-row !items-start" title={note.description} onClick={() => openNote(note)}>
            <FileText className="mt-[3px] h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate">{note.name}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">{formatAge(note.updatedAt, Math.max(now, note.updatedAt))}</span>
              </span>
              <span className="min-w-0 truncate text-[12px] leading-4 text-[var(--text-muted)]">{note.description}</span>
            </span>
          </button>
        ))}
      </section>
    </>
  );
}
