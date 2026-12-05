import { useBotStore } from '../../store/useBotStore';
import { Clock } from '../icons';
import { BotAvatar } from './BotAvatar';

/**
 * Above the first message of a task a bot does that the person did not type
 * there: who gave the bot the task, Aegis or the automation that started it
 * at its time. Nothing for any other task (one another bot asked for opens
 * with that bot's brief, which says so itself).
 */
export function BotTaskGiverLine({ sessionId }: { sessionId: string }) {
  const task = useBotStore((state) => state.tasks.find((entry) => entry.sessionId === sessionId) ?? null);
  const bot = useBotStore((state) => (task ? (state.bots.find((entry) => entry.id === task.botId) ?? null) : null));
  if (!task || !bot || (task.givenBy !== 'aegis' && task.givenBy !== 'automation')) return null;
  const byAutomation = task.givenBy === 'automation';
  return (
    <div className="mb-1.5 flex justify-end pr-1.5" data-bot-task-giver-line={task.givenBy}>
      <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
        {byAutomation ? <Clock className="h-[13px] w-[13px] shrink-0" /> : <BotAvatar shape="circle" color="black" size={14} />}
        <span className="truncate font-medium text-[var(--text-secondary)]">{byAutomation ? (task.automationName ?? 'An automation') : 'Aegis'}</span>
        <span className="shrink-0">gave {bot.name} this task</span>
      </span>
    </div>
  );
}
