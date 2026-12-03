import { useEffect } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { ensureBotsLoaded, useBotOfSession, useBotStore } from '../../store/useBotStore';
import { openTask } from '../../utils/task-state';
import { ChevronRight, Clock } from '../icons';
import { TraceLine } from '../TraceLine';
import type { BotRoutineInfo } from '../../../shared/bots';

const NONE: BotRoutineInfo[] = [];

function moment(at: number | undefined): string {
  return at ? new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
}

/**
 * Where a routine's finding came into a bot's conversation: one line per
 * routine, which opens that run. The bot's answer below it says what was found.
 */
export function BotRoutineLine({ names, sessionId, at }: { names: string[]; sessionId: string | null; at?: number }) {
  const bot = useBotOfSession(sessionId);
  const routines = useBotStore((state) => (bot ? (state.routines[bot.id] ?? NONE) : NONE));
  useEffect(() => {
    ensureBotsLoaded();
    if (bot) void useBotStore.getState().loadDetails(bot.id);
  }, [bot?.id]);
  return (
    <div className="mb-1 mt-4" data-bot-routine-line>
      {names.map((name) => {
        // The label is all the conversation keeps: the run that can be opened is that routine's latest.
        const run = routines.find((routine) => routine.name === name)?.lastRunSessionId ?? null;
        const openable = Boolean(run && useAppStore.getState().sessions[run]);
        return (
          <TraceLine
            key={name}
            as={openable ? 'button' : 'div'}
            icon={<Clock />}
            title={<>Ran <span className="text-[var(--text-secondary)]">{name}</span></>}
            meta={[moment(at), 'read only'].filter(Boolean).join(' · ')}
            trail={openable ? <ChevronRight /> : undefined}
            onClick={openable ? () => openTask(run!) : undefined}
          />
        );
      })}
    </div>
  );
}
