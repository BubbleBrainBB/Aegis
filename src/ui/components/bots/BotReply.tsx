import type { ReactNode } from 'react';
import type { BotInfo } from '../../../shared/bots';
import { MAIN_BOT_NAME } from '../../../shared/main-bot';
import type { ReportTask } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';
import { useBotStore } from '../../store/useBotStore';
import type { BotReply } from '../../utils/bot-replies';
import { taskNumberLabel } from '../../utils/task-mentions';
import { openTaskBeside } from '../../utils/task-state';
import { ChevronRight } from '../icons';
import { MainBotTaskNumber } from '../main-bot/MainBotTaskChip';
import { BotAvatar } from './BotAvatar';

export const manager = { name: MAIN_BOT_NAME, avatarColor: 'black', avatarShape: 'circle' } as const;
type Author = Pick<BotInfo, 'name' | 'avatarColor' | 'avatarShape'>;

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function ReplyAuthor({ author, reply }: { author: Author; reply: BotReply }) {
  // A batch has a single speaker only when every source names the same bot.
  const botId = reply.sources[0]?.botId;
  const singleBot = botId && reply.sources.every((source) => source.botId === botId);
  const origin = useBotStore((state) => (singleBot ? state.bots.find((bot) => bot.id === botId) : undefined));
  const snapshot = useAppStore((state) =>
    singleBot ? state.sessions[reply.sources[0].sessionId]?.replyBot : undefined,
  );
  const loading = useBotStore((state) => !state.loaded);
  const speaker =
    origin ?? (snapshot?.id === botId && singleBot ? snapshot : undefined) ?? (singleBot && loading ? null : author);
  const date = reply.at && Number.isFinite(reply.at) ? new Date(reply.at) : null;
  return (
    <div className={reply.sources.length ? 'mt-3 border-t border-[var(--border)] pt-3' : 'mt-3'}>
      <div
        className="flex h-5 min-w-0 items-center gap-2.5 text-[13px] leading-5"
        data-reply-author={speaker?.name ?? ''}
      >
        {speaker ? (
          <BotAvatar shape={speaker.avatarShape} color={speaker.avatarColor} size={20} />
        ) : (
          <span aria-hidden="true" className="size-5 shrink-0 rounded-full bg-[var(--sidebar-item-active)]" />
        )}
        <span className="truncate font-semibold text-[var(--text-primary)]">{speaker?.name}</span>
        {date && !isNaN(date.getTime()) && (
          <time
            className="shrink-0 text-xs font-normal tabular-nums text-[var(--text-muted)]"
            dateTime={date.toISOString()}
            title={date.toLocaleString()}
          >
            {time.format(date)}
          </time>
        )}
      </div>
    </div>
  );
}

export function ReplyBody({ signed, children }: { signed: boolean; children: ReactNode }) {
  return signed ? <div className="ml-[30px] min-w-0 [&>.group]:mt-2">{children}</div> : <>{children}</>;
}

// The hover copy action (22px + 4px) and optional task link (26px + 8px)
// occupy space after commit. Reserve it while following a live reply at the
// bottom of a scrolled pane, without mounting inert buttons.
export function ReplyActionSpace({ sources, hideCopy = false }: { sources?: ReportTask[]; hideCopy?: boolean }) {
  // A turn ending in task rows has no copy bar between its prose and actions.
  if (hideCopy) return sources?.length ? <div aria-hidden className="h-[34px]" /> : null;
  return <div aria-hidden className={sources?.length ? 'h-[60px]' : 'h-[26px]'} />;
}

function TaskSource({ task }: { task: ReportTask }) {
  const session = useAppStore((state) => state.sessions[task.sessionId]);
  const title = session?.title?.trim() || task.title;
  const number = taskNumberLabel(session);
  return (
    <button
      type="button"
      data-report-task={task.sessionId}
      disabled={!session}
      title={[title, number].filter(Boolean).join(' ')}
      onClick={(event) => openTaskBeside(task.sessionId, event)}
      className="inline-flex h-[26px] max-w-full items-center gap-1.5 rounded-lg bg-[var(--sidebar-item-hover)] px-2 text-[12.5px] text-[var(--text-secondary)] enabled:hover:bg-[var(--sidebar-item-active)] disabled:cursor-default"
    >
      <span className="truncate">{title}</span>
      <MainBotTaskNumber label={number} />
      {session && <ChevronRight size={13} aria-hidden="true" />}
    </button>
  );
}

export function ReplySources({ tasks }: { tasks: ReportTask[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {tasks.map((task) => (
        <TaskSource key={task.sessionId} task={task} />
      ))}
    </div>
  );
}
