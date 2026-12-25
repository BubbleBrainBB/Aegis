import { PreviewCard } from '@base-ui-components/react/preview-card';
import { useEffect, useMemo } from 'react';
import { isBotAvatarColor, isBotAvatarShape, type BotInfo } from '../../shared/bots';
import type { FollowUpProposalView } from '../../shared/follow-up';
import { ensureBotsLoaded, useBotStore } from '../store/useBotStore';
import type { AgentProvider, SessionView } from '../types';
import { AgentIcon } from './ComposerAgentControls';
import { BotAvatar } from './bots/BotAvatar';

/** Index assignments once for the list, including completed tasks. */
export function useTaskListBots(
  enabled: boolean,
  proposals: Record<string, FollowUpProposalView>,
  parents: ReadonlyMap<string, string>,
) {
  const bots = useBotStore((state) => enabled ? state.bots : null);
  const tasks = useBotStore((state) => enabled ? state.tasks : null);
  useEffect(() => {
    if (enabled) ensureBotsLoaded();
  }, [enabled]);

  return useMemo(() => {
    if (!bots?.length || !tasks) return;
    const visible = bots.filter((bot) =>
      bot.name?.trim() && isBotAvatarShape(bot.avatarShape) && isBotAvatarColor(bot.avatarColor)
    );
    const byId = new Map(visible.map((bot) => [bot.id, bot]));
    const conversations = new Set(bots.map((bot) => bot.sessionId));
    const assigned = new Map(tasks.map((task) => [task.sessionId, task.botId]));
    // Local delegations survive removal of the recipient's bot_tasks row.
    // Only an exact assignment from this Mac can identify a remote task.
    for (const { childSessionId, botId } of Object.values(proposals)) {
      if (childSessionId && botId && !assigned.has(childSessionId) && !childSessionId.startsWith('rh-')) {
        assigned.set(childSessionId, botId);
      }
    }
    // Walk each attached branch once from its bot's conversation. Crossing
    // a delegation would mislabel the recipient's children with the requester.
    const children = new Map<string, string[]>();
    for (const [child, parent] of parents) {
      if (assigned.has(child) || conversations.has(child) || child.startsWith('rh-')) continue;
      const siblings = children.get(parent);
      if (siblings) siblings.push(child);
      else children.set(parent, [child]);
    }
    for (const bot of visible) {
      const pending = [bot.sessionId];
      while (pending.length) {
        const parent = pending.pop()!;
        for (const child of children.get(parent) ?? []) {
          assigned.set(child, bot.id);
          pending.push(child);
        }
      }
    }

    return (session: SessionView): BotInfo | undefined => {
      const { id, device } = session;
      if (conversations.has(id)) return;
      // The host bridge prefixes an opaque session id, which need not be a
      // UUID. Keep the full key and reject inconsistent device metadata.
      if (device && !id.startsWith(`rh-${device.id}-`)) return;
      const assignedId = assigned.get(id);
      return assignedId ? byId.get(assignedId) : undefined;
    };
  }, [bots, tasks, proposals, parents]);
}

export function TaskBotAvatar({ bot, agent, onHoverChange, showPreview }: {
  bot: BotInfo;
  agent: { id: AgentProvider; label: string };
  onHoverChange: (hovered: boolean) => void;
  showPreview: boolean;
}) {
  // Display or a bot update can remove the trigger without a pointerleave.
  useEffect(() => () => onHoverChange(false), [onHoverChange]);

  return (
    <PreviewCard.Root>
      <PreviewCard.Trigger
        delay={200}
        closeDelay={0}
        render={
          <span
            data-task-provider
            data-task-bot={bot.id}
            aria-label={`${bot.name} · ${agent.label}`}
            className="flex shrink-0 items-center"
            onPointerEnter={() => onHoverChange(true)}
            onPointerLeave={() => onHoverChange(false)}
          >
            <BotAvatar shape="circle" color={bot.avatarColor} size={16} />
          </span>
        }
      />
      {showPreview && (
        <PreviewCard.Portal>
          <PreviewCard.Positioner side="top" sideOffset={12} collisionPadding={12} className="pointer-events-none z-[95]">
            <PreviewCard.Popup
              data-task-bot-preview
              className="pointer-events-none flex min-w-[168px] max-w-[244px] items-center gap-2.5 rounded-[var(--popover-radius)] border border-[var(--popover-border)] bg-[var(--popover-bg)] px-3 py-2 text-left shadow-[var(--popover-shadow-lg)] outline-none"
            >
              <BotAvatar shape="circle" color={bot.avatarColor} size={32} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium leading-5 text-[var(--text-primary)]">{bot.name}</div>
                <div className="flex items-center gap-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  <span className="flex [&>*]:h-3.5 [&>*]:w-3.5"><AgentIcon provider={agent.id} /></span>
                  {agent.label}
                </div>
              </div>
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      )}
    </PreviewCard.Root>
  );
}
