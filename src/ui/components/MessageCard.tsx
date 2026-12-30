import type { DirectoryReference } from '../../shared/directory-references';
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { stripContentReferences } from '../utils/content-references';
import { stripLeakedContextTags } from '../utils/leaked-context-tags';
import { DesignCommentPromptRow } from './design/DesignCommentPromptRow';
import { SubSessionBriefCard } from './follow-up/SubSessionPromptRows';
import { isDeliveredResultLabel } from '../../shared/follow-up';
import { BOT_CREATED_LABEL } from '../../shared/bots';
import { mainBotHandoffTarget, mainBotWaitTitles } from '../../shared/main-bot';
import { CODEX_THREAD_RESET_NOTICE } from '../../shared/codex-thread-reset';
import { WaitOverRow } from './main-bot/MainBotWaits';
import { DesignSelectionTag, DesignStyleTag } from './design/DesignSelectionChip';
import { useDesignStore } from '../store/useDesignStore';
import { AlertTriangle, ChevronRight, Copy, Check, History, Lightbulb, Pencil, RotateCcw, TargetArrow, Workflow } from './icons';
import { parseGoalInput, supportsGoalUI, isClaudeGoalClearObjective } from '../../shared/session-goal';
import type { ThreadGoal } from '../../shared/session-goal';
import { WORKFLOW_REPORT_SUFFIX } from '../../shared/workflow';
import { formatDurationLabel } from '../utils/format-duration';
import { cn } from '@/ui/lib/utils';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import { AttachmentChips } from './AttachmentChips';
import { AttachmentPreviewGrid } from './AttachmentPreviewGrid';
import { openSessionSource, SessionSourcesHostContext } from '../lib/image-studio';
import { StructuredResponse } from './StructuredResponse';
import { splitWorkflowResult } from '../utils/workflow-result';
import { SelectedClaudeCommandChip } from './SelectedClaudeCommandChip';
import { SelectedClaudeSkillChip } from './SelectedClaudeSkillChip';
import {
  GenericSlashChip,
  extractGenericSlashPrompt,
  type PromptPrefixDisplay,
} from './PromptPrefixChip';
import { ToolExecutionBatch } from './ToolExecutionBatch';
import { BackgroundTaskEndedRow } from './BackgroundTaskEndedRow';
import { getContentBlocks, isAnyToolUseBlockType } from '../utils/message-content';
import { buildProviderSlashCommands, getSessionSlashCommands, parseSelectedSlashCommandPrompt } from '../utils/claude-slash';
import type { ClaudeSkillSummary } from '../types';
import { getSessionSkillNames, mergeClaudeSkills, normalizeSkillToken, parseSelectedSkillPrompt } from '../utils/claude-skills';
import { useProviderSlashSkills } from '../hooks/useProviderSlashSkills';
import type {
  StreamMessage,
  Attachment,
  ContentBlock,
  ToolStatus,
} from '../types';
import type { DesignSelectionRef } from '../../shared/types';
import type { ReviewComment } from '../../shared/review-comments';
import { ReviewCommentPills } from './ReviewComments';
import { openReviewComment } from '../store/useReviewCommentStore';
import { TaskReferenceText } from './TaskReference';
import { isImeComposing } from '../utils/ime';

type UserPromptPrefixDisplay = PromptPrefixDisplay;

// 工具结果块类型
type ToolResultBlock = ContentBlock & { type: 'tool_result' };


interface MessageCardProps {
  message: StreamMessage;
  sessionId?: string | null;
  toolStatusMap: Map<string, ToolStatus>;
  toolResultsMap: Map<string, ToolResultBlock>;
  /** Subagent messages keyed by Task tool_use id — nests them under Task rows. */
  subagentMessagesByParent?: Map<string, StreamMessage[]>;
  assistantPresentation?: 'answer' | 'progress';
  assistantFooter?: ReactNode;
  hideAssistantCopyBar?: boolean;
  completedGoals?: ThreadGoal[];
  userPromptActions?: {
    canEditAndRetry: boolean;
    isSessionRunning: boolean;
    onResend: (prompt: string, attachments?: Attachment[], directoryReferences?: DirectoryReference[]) => void;
    onRewind?: () => void;
  };
  /** Drawn under the user's own message, before its hover actions: the tasks the main bot started for it. */
  userPromptFooter?: ReactNode;
  /** The style this design message went with, when it is the first with one or the style changed here. */
  designStyleLabel?: string;
}

export function MessageCard({
  message,
  sessionId,
  toolStatusMap,
  toolResultsMap,
  subagentMessagesByParent,
  assistantPresentation = 'answer',
  assistantFooter,
  hideAssistantCopyBar = false,
  completedGoals,
  userPromptActions,
  userPromptFooter,
  designStyleLabel,
}: MessageCardProps) {
  switch (message.type) {
    case 'user_prompt':
      // Prompts the workflow engine sent are not the user's words.
      if (message.workflowPrompt === 'event') {
        // What a new bot was told to make it greet: its greeting says enough.
        if (message.prompt === BOT_CREATED_LABEL) return null;
        return message.prompt.endsWith(WORKFLOW_REPORT_SUFFIX) ? null : <WorkflowEventRow text={message.prompt} />;
      }
      if (message.workflowPrompt === 'task') return <WorkflowTaskRow text={message.prompt} />;
      if (message.workflowPrompt === 'follow-up') {
        // A result coming back adds no row: the card that sent the work out
        // already shows how it stands, and the answer says what came back.
        // Internal main-bot agent handoffs never render in chat either.
        if (isDeliveredResultLabel(message.prompt) || mainBotHandoffTarget(message.prompt) !== null) return null;
        // A wait of the main bot that ended: Aegis woke it, and says for what.
        const waited = mainBotWaitTitles(message.prompt);
        if (waited) return <WaitOverRow titles={waited} />;
        return <FollowUpPromptChip text={message.prompt} />;
      }
      if (message.workflowPrompt === 'sub-session') return <SubSessionBriefCard text={message.prompt} sessionId={sessionId ?? undefined} createdAt={message.createdAt} />;
      // A comment sent from a design thread links back to it on the canvas.
      if (message.design && sessionId) {
        return (
          <DesignCommentPromptRow
            prompt={message.prompt}
            design={message.design}
            sessionId={sessionId}
            attachments={message.attachments}
          />
        );
      }
      return (
        <UserPromptCard
          prompt={message.prompt}
          attachments={message.attachments}
          directoryReferences={message.directoryReferences}
          designSelection={message.designSelection}
          designStyleLabel={designStyleLabel}
          reviewComments={message.reviewComments}
          createdAt={message.createdAt}
          actions={userPromptActions}
          sessionId={sessionId}
          footer={userPromptFooter}
        />
      );

    case 'system':
      if (message.subtype === 'codex_thread_reset') {
        return (
          <div role="status" title={message.reason} className="my-3 flex items-start gap-2 text-[13px] leading-5 text-[var(--text-secondary)]">
            <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 flex-none text-[var(--warning)]" />
            <span>{CODEX_THREAD_RESET_NOTICE}</span>
          </div>
        );
      }
      if (message.subtype === 'background_task_ended') {
        return <BackgroundTaskEndedRow sessionId={sessionId} outcome={message.outcome} />;
      }
      if (message.subtype === 'context_refreshed') return <ContextRefreshedRow automatic={message.trigger === 'auto'} />;
      return null;

    case 'assistant':
      return (
        <AssistantCard
          message={message}
          toolStatusMap={toolStatusMap}
          toolResultsMap={toolResultsMap}
          subagentMessagesByParent={subagentMessagesByParent}
          presentation={assistantPresentation}
          footer={assistantFooter}
          hideCopyBar={hideAssistantCopyBar}
          completedGoals={completedGoals}
        />
      );

    case 'proposed_plan':
      return <ProposedPlanCard planMarkdown={message.planMarkdown} />;

    case 'user':
      // user 消息里的 tool_result 已经被工作流批次吸收，单独渲染没意义
      return null;

    case 'result':
      // Hide session summary (duration/cost/tokens) to avoid confusing pricing across providers.
      return null;

    case 'stream_event':
      // stream_event 消息在 App.tsx 中单独处理 partial streaming
      return null;

    default:
      return null;
  }
}

/** One period of the wavy rule, as a mask: the rule takes its colour from the theme. */
const WAVE_MASK = `url("data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='14' height='6'><path d='M0 3 Q3.5 -0.4 7 3 T14 3' fill='none' stroke='black' stroke-width='1.1' stroke-linecap='round'/></svg>",
)}")`;

function WavyRule({ from }: { from: 'left' | 'right' }) {
  return (
    <span
      aria-hidden="true"
      className="h-[6px] min-w-0 flex-1"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--accent) 38%, transparent)',
        maskImage: WAVE_MASK,
        WebkitMaskImage: WAVE_MASK,
        maskRepeat: 'repeat-x',
        WebkitMaskRepeat: 'repeat-x',
        maskSize: '14px 6px',
        WebkitMaskSize: '14px 6px',
        maskPosition: `${from} center`,
        WebkitMaskPosition: `${from} center`,
      }}
    />
  );
}

/**
 * Where the main bot's agent started on an empty thread: it has nothing of
 * what is above. A wavy rule with "New" in it; why is in the tooltip.
 */
function ContextRefreshedRow({ automatic }: { automatic: boolean }) {
  const why = `${automatic ? 'The context was nearly full, so Aegis started from a fresh one here.' : 'Aegis starts from a fresh context here.'} It keeps its notes and what it handed out, not the conversation above.`;
  return (
    <div role="separator" aria-label={why} title={why} className="my-5 flex items-center gap-2.5" data-context-refreshed={automatic ? 'auto' : 'manual'}>
      <WavyRule from="left" />
      <span className="flex-shrink-0 rounded-full bg-[var(--accent-light)] px-2 py-0.5 text-[10.5px] font-semibold leading-4 tracking-[0.06em] text-[var(--accent)]">New</span>
      <WavyRule from="right" />
    </div>
  );
}

function ProposedPlanCard({ planMarkdown }: { planMarkdown: string }) {
  return (
    <div className="my-3 flex justify-start">
      <div className="w-full max-w-[760px] rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--bg-secondary)] p-4 shadow-sm">
        <div className="mb-3 flex min-w-0 items-center gap-2">
          <span className="rounded-md bg-[var(--accent-light)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
            Plan
          </span>
          <span className="min-w-0 truncate text-sm font-medium text-[var(--text-primary)]">
            Proposed plan
          </span>
        </div>
        <StructuredResponse content={planMarkdown} />
      </div>
    </div>
  );
}

// 用户 prompt 卡片
function UserPromptCard({
  prompt,
  attachments,
  directoryReferences,
  designSelection,
  designStyleLabel,
  reviewComments,
  createdAt,
  actions,
  sessionId,
  footer,
}: {
  prompt: string;
  attachments?: Attachment[];
  directoryReferences?: DirectoryReference[];
  designSelection?: DesignSelectionRef;
  designStyleLabel?: string;
  reviewComments?: ReviewComment[];
  createdAt?: number;
  actions?: {
    canEditAndRetry: boolean;
    isSessionRunning: boolean;
    onResend: (prompt: string, attachments?: Attachment[], directoryReferences?: DirectoryReference[]) => void;
    /** Claude + Bubble: rewind conversation/files back to before this message. */
    onRewind?: () => void;
  };
  sessionId?: string | null;
  footer?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(prompt);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sourcesHost = useContext(SessionSourcesHostContext);
  const {
    activeSessionId,
    activeWorkspace,
    claudeUserSkills,
    claudeProjectSkills,
  } = useAppStore(
    useShallow((s) => ({
      activeSessionId: s.activeSessionId,
      activeWorkspace: s.activeWorkspace,
      claudeUserSkills: s.claudeUserSkills,
      claudeProjectSkills: s.claudeProjectSkills,
    }))
  );

  const currentSessionId = sessionId ?? activeSessionId;
  const activeSession = useAppStore((s) => (currentSessionId ? s.sessions[currentSessionId] ?? null : null));
  // Goal prompts retain their command token in history for replay. Present
  // the objective in the bubble and the mode as metadata beneath it.
  const goalInput = parseGoalInput(prompt, false);
  const sentAsGoal = supportsGoalUI(activeSession?.provider) && goalInput.isGoal &&
    !(activeSession?.provider === 'claude' && isClaudeGoalClearObjective(goalInput.objective));
  const displayPrompt = sentAsGoal ? goalInput.objective : prompt;
  const activeSessionMessages = activeSession?.messages || [];
  // Same shared catalog the composer chips use (codex/kimi/qoder), so a
  // token that rendered as a skill chip while typing keeps that look after
  // sending instead of degrading to the generic command style.
  const providerSlashSkills = useProviderSlashSkills(activeSession?.provider, activeSession?.cwd);
  const availableSkills = useMemo(
    () => mergeClaudeSkills(
      mergeClaudeSkills(
        claudeUserSkills,
        claudeProjectSkills,
        getSessionSkillNames(activeSessionMessages)
      ),
      providerSlashSkills
    ),
    [activeSessionMessages, claudeProjectSkills, claudeUserSkills, providerSlashSkills]
  );
  const availableCommands = useMemo(
    () => buildProviderSlashCommands(activeSession?.provider || 'claude', getSessionSlashCommands(activeSessionMessages)),
    [activeSession?.provider, activeSessionMessages]
  );
  const promptPrefixDisplay = useMemo<UserPromptPrefixDisplay | null>(() => {
    if (sentAsGoal) return null;
    // Kimi skill invocations are literal `/skill:<name>` tokens; render them
    // with the same skill chip the composer showed (never the generic
    // command style), even when the catalog fetch hasn't landed yet.
    const kimiToken = prompt.trimStart().match(/^\/skill:(\S+)([\s\S]*)$/);
    if (kimiToken) {
      const normalized = normalizeSkillToken(kimiToken[1]);
      const skill =
        availableSkills.find((item) => normalizeSkillToken(item.name) === normalized) ||
        ({
          name: kimiToken[1],
          title: kimiToken[1],
          path: '',
          source: 'user',
        } satisfies ClaudeSkillSummary);
      return {
        kind: 'skill',
        skill,
        remainder: kimiToken[2].replace(/^\s+/, ''),
      };
    }

    const skillState = parseSelectedSkillPrompt(prompt, availableSkills, ['/', '$']);
    const commandState = parseSelectedSlashCommandPrompt(prompt, availableCommands);
    // Codex builtin commands win over same-named skills on `/` tokens —
    // mirrors the composer's routing so both surfaces show the same chip.
    const skillWins =
      skillState &&
      !(activeSession?.provider === 'codex' && skillState.prefix === '/' && commandState);
    if (skillState && skillWins) {
      return {
        kind: 'skill',
        skill: skillState.skill,
        remainder: skillState.remainder,
      };
    }

    if (commandState) {
      return {
        kind: 'command',
        command: commandState.command,
        remainder: commandState.remainder,
      };
    }

    const genericState = extractGenericSlashPrompt(prompt);
    if (genericState) {
      return {
        kind: 'generic',
        name: genericState.name,
        prefix: genericState.prefix,
        remainder: genericState.remainder,
      };
    }

    return null;
  }, [activeSession?.provider, availableCommands, availableSkills, prompt, sentAsGoal]);

  useEffect(() => {
    if (!isEditing) {
      return;
    }

    const raf = requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });

    return () => {
      cancelAnimationFrame(raf);
    };
  }, [isEditing]);

  const canEditAndRetry = !!actions?.canEditAndRetry && !actions?.isSessionRunning;
  const hasVisiblePrompt = !!displayPrompt.trim();

  const copyTitle = copied ? 'Copied' : 'Copy';
  const editTitle = actions?.isSessionRunning
    ? 'Stop the session to edit'
    : actions?.canEditAndRetry
      ? 'Edit'
      : 'Only the latest message can be edited';
  const retryTitle = actions?.isSessionRunning
    ? 'Stop the session to retry'
    : actions?.canEditAndRetry
      ? 'Retry'
      : 'Only the latest message can be retried';

  const timestampLabel =
    typeof createdAt === 'number'
      ? new Date(createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleRetry = () => {
    if (!canEditAndRetry) return;
    actions?.onResend(prompt, attachments, directoryReferences);
  };

  const handleEdit = () => {
    if (!canEditAndRetry) return;
    setDraft(prompt);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setDraft(prompt);
  };

  const handleSaveAndRetry = () => {
    const nextPrompt = draft.trim();
    if (!nextPrompt) return;
    actions?.onResend(nextPrompt, attachments, directoryReferences);
    setIsEditing(false);
  };

  const imageAttachments = (attachments || []).filter((a) => a.kind === 'image');
  const fileAttachments = (attachments || []).filter((a) => a.kind !== 'image');
  // The preview lives in the chat workspace's right panel, for the session of
  // the main pane: a conversation hosted elsewhere keeps plain pills.
  const openAttachment = currentSessionId && sourcesHost && activeWorkspace === 'chat'
    ? (attachment: Attachment) => openSessionSource(currentSessionId, attachment)
    : undefined;

  return (
    <div className="flex justify-end my-3">
      <div className="max-w-[78%] flex flex-col items-end group">
        {(!!attachments?.length || !!directoryReferences?.length) && (
          <div className="w-full flex flex-col items-end gap-2 mb-1">
            <AttachmentPreviewGrid attachments={imageAttachments} />
            {(fileAttachments.length > 0 || !!directoryReferences?.length) && (
              <div className="flex min-w-0 max-w-full justify-end">
                <AttachmentChips attachments={fileAttachments} directoryReferences={directoryReferences} variant="message" onOpen={openAttachment} />
              </div>
            )}
          </div>
        )}
        {(designSelection || designStyleLabel) && (
          <div className="mb-1 flex min-w-0 max-w-full flex-wrap justify-end gap-1">
            {designStyleLabel ? <DesignStyleTag label={designStyleLabel} /> : null}
            {designSelection ? (
              <DesignSelectionTag
                label={designSelection.label}
                onOpen={currentSessionId ? () => useDesignStore.getState().requestFocus({
                  sessionId: currentSessionId,
                  documentId: designSelection.documentId,
                  boardId: designSelection.boardIds[0],
                }) : undefined}
              />
            ) : null}
          </div>
        )}
        {reviewComments && reviewComments.length > 0 && (
          <div className="mb-1 flex w-full min-w-0 justify-end">
            <ReviewCommentPills
              comments={reviewComments}
              onOpen={currentSessionId && activeWorkspace === 'chat' ? openReviewComment : undefined}
            />
          </div>
        )}
        {(isEditing || hasVisiblePrompt || promptPrefixDisplay) && (
          <div
            className={`${isEditing ? 'w-full px-4 py-3 rounded-[var(--radius-2xl)]' : 'max-w-full px-5 py-2.5 rounded-[var(--radius-xl)]'}`}
            style={{
              background: 'var(--user-bubble-bg)',
              color: 'var(--user-bubble-text)',
              boxShadow: 'var(--user-bubble-shadow)',
            }}
          >
            {isEditing ? (
              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={Math.min(8, Math.max(2, draft.split('\n').length))}
                className="w-full min-w-[320px] bg-transparent text-[13px] text-inherit leading-7 outline-none resize-none whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                onKeyDown={(e) => {
                  if (isImeComposing(e)) return;
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    handleCancelEdit();
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSaveAndRetry();
                  }
                }}
              />
            ) : (
              <div className="text-[13px] leading-[1.5] text-inherit">
                {promptPrefixDisplay && (
                  <div className="mr-2 inline-flex align-middle">
                    {promptPrefixDisplay.kind === 'skill' ? (
                      <SelectedClaudeSkillChip skill={promptPrefixDisplay.skill} compact />
                    ) : promptPrefixDisplay.kind === 'command' ? (
                      <SelectedClaudeCommandChip command={promptPrefixDisplay.command} compact />
                    ) : (
                      <GenericSlashChip
                        name={promptPrefixDisplay.name}
                        prefix={promptPrefixDisplay.prefix}
                        compact
                      />
                    )}
                  </div>
                )}

                {(!promptPrefixDisplay || promptPrefixDisplay.remainder) && (
                  <span className="user-message-content whitespace-pre-wrap break-words [overflow-wrap:anywhere] align-middle">
                    <TaskReferenceText text={promptPrefixDisplay ? promptPrefixDisplay.remainder : displayPrompt} />
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {footer ? <div className="mt-1 flex max-w-full flex-wrap justify-end gap-x-1 gap-y-0.5">{footer}</div> : null}

        {/* The sent mode remains visible alongside the hover-only actions. */}
        <div className="mt-1 min-h-6 max-w-full flex items-center justify-end gap-3 text-xs text-[var(--text-muted)]">
          <div
            className={`min-w-0 h-6 flex items-center justify-end gap-3 transition-opacity ${
              isEditing
                ? 'opacity-100 pointer-events-auto'
                : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'
            }`}
          >
            {timestampLabel && <span className="tabular-nums">{timestampLabel}</span>}

            {isEditing ? (
              <div className="flex items-center gap-2">
                <button
                  onClick={handleCancelEdit}
                  className="inline-flex items-center rounded-[var(--radius-xl)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
                  title="Cancel"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveAndRetry}
                  disabled={!draft.trim()}
                  className="inline-flex items-center gap-1.5 rounded-[var(--radius-xl)] border border-[var(--border)] bg-[var(--accent-light)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-sm transition-colors hover:border-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Send"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Send
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                {actions?.onRewind ? (
                  <IconButton
                    onClick={() => actions.onRewind?.()}
                    title={actions.isSessionRunning ? 'Stop the session to rewind' : 'Rewind to before this message'}
                    ariaLabel="Rewind to before this message"
                    disabled={actions.isSessionRunning}
                  >
                    <History className="w-3.5 h-3.5" />
                  </IconButton>
                ) : null}
                <IconButton
                  onClick={handleRetry}
                  title={retryTitle}
                  ariaLabel="Retry"
                  disabled={!actions || !canEditAndRetry}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </IconButton>
                <IconButton
                  onClick={handleEdit}
                  title={editTitle}
                  ariaLabel="Edit"
                  disabled={!actions || !canEditAndRetry}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </IconButton>
                <IconButton onClick={handleCopy} title={copyTitle} ariaLabel="Copy">
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </IconButton>
              </div>
            )}
          </div>
          {sentAsGoal && !isEditing && (
            <span className="inline-flex shrink-0 items-center gap-2 pr-1 font-normal leading-5 select-none">
              <TargetArrow className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>Sent as goal</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function IconButton({
  children,
  onClick,
  title,
  ariaLabel,
  disabled,
  className,
}: {
  children: ReactNode;
  onClick: () => void;
  title: string;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      disabled={disabled}
      className={cn(
        'p-1 rounded transition-colors text-[var(--text-muted)]/60 hover:text-[var(--text-secondary)] disabled:opacity-50 disabled:cursor-not-allowed',
        className
      )}
    >
      {children}
    </button>
  );
}



type AssistantMessage = StreamMessage & { type: 'assistant' };

export function getAssistantMarkdownToCopy(message: StreamMessage): string {
  if (message.type !== 'assistant') {
    return '';
  }

  return getContentBlocks(message.message.content as unknown)
    .filter(
      (block): block is ContentBlock & { type: 'text' } =>
        block.type === 'text' && Boolean(block.text?.trim())
    )
    .map((block) => block.text)
    .join('\n\n');
}

export function AssistantCopyAction({
  text,
  className,
  inline = false,
  completedGoals = [],
}: {
  text: string;
  className?: string;
  inline?: boolean;
  completedGoals?: ThreadGoal[];
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!text) return;
    try {
      // Copy what the user sees: no hidden references or echoed context tags.
      await navigator.clipboard.writeText(stripLeakedContextTags(stripContentReferences(text)));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  if (!text.trim()) {
    return null;
  }

  return (
    <div
      className={cn(
        inline ? 'flex items-center justify-start' : 'mt-1 flex items-center justify-start',
        'opacity-0 pointer-events-none transition-opacity duration-150 group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto motion-reduce:transition-none',
        completedGoals.length > 0 && 'flex-wrap gap-y-1',
        className
      )}
    >
      <IconButton
        onClick={handleCopy}
        title={copied ? 'Copied' : 'Copy as markdown'}
        ariaLabel="Copy as markdown"
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </IconButton>
      {completedGoals.map((goal) => <GoalCompletionBadge key={`${goal.createdAt}:${goal.objective}`} goal={goal} />)}
    </div>
  );
}

function GoalCompletionBadge({ goal }: { goal: ThreadGoal }) {
  const duration = Number.isFinite(goal.timeUsedSeconds) && goal.timeUsedSeconds > 0
    ? formatDurationLabel(Math.floor(goal.timeUsedSeconds) * 1000) : null;
  const details = [
    goal.displayObjective ?? goal.objective,
    goal.claude ? `${goal.claude.iterations} ${goal.claude.iterations === 1 ? 'check' : 'checks'}` : null,
    goal.claude?.lastReason ? `Last check: ${goal.claude.lastReason}` : null,
  ].filter(Boolean).join('\n\n');
  return (
    <span className="goal-completion-summary ml-1.5 inline-flex items-center gap-1.5 text-xs leading-5 text-[var(--text-muted)]" title={details}>
      <span className="h-3 border-l border-[var(--border)]" aria-hidden="true" />
      <TargetArrow className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{duration ? `Goal achieved in ${duration}` : 'Goal achieved'}</span>
    </span>
  );
}

// Assistant 消息卡片：trace 内容（thinking + tool_use）走 workstream，
// text 块走 markdown 渲染。
function AssistantCard({
  message,
  toolStatusMap,
  toolResultsMap,
  subagentMessagesByParent,
  presentation,
  footer,
  hideCopyBar,
  completedGoals,
}: {
  message: AssistantMessage;
  toolStatusMap: Map<string, ToolStatus>;
  toolResultsMap: Map<string, ToolResultBlock>;
  subagentMessagesByParent?: Map<string, StreamMessage[]>;
  presentation: 'answer' | 'progress';
  footer?: ReactNode;
  hideCopyBar?: boolean;
  completedGoals?: ThreadGoal[];
}) {
  const isStreaming = message.streaming === true;
  const isProgress = presentation === 'progress';
  const blocks = useMemo(
    () => getContentBlocks(message.message.content as unknown),
    [message.message.content]
  );
  const hasTrace = useMemo(
    () => blocks.some((block) => block.type === 'thinking' || isAnyToolUseBlockType(block.type)),
    [blocks]
  );
  const traceOnlyMessage = useMemo(
    () => ({
      ...message,
      message: {
        ...message.message,
        content: blocks.filter(
          (block) => block.type === 'thinking' || isAnyToolUseBlockType(block.type)
        ),
      },
    }),
    [blocks, message]
  );
  const textBlocks = useMemo(
    () =>
      blocks.filter(
        (block): block is ContentBlock & { type: 'text' } =>
          block.type === 'text' && Boolean(block.text?.trim())
      ),
    [blocks]
  );
  const memoryCitationBlocks = useMemo(
    () =>
      blocks.filter(
        (block): block is ContentBlock & { type: 'memory_citations' } =>
          block.type === 'memory_citations' && block.citations.length > 0
      ),
    [blocks]
  );

  // A workflow result block at the end of a reply is for the engine, not the reader.
  const textParts = useMemo(() => textBlocks.map((block) => splitWorkflowResult(block.text)), [textBlocks]);
  const markdownToCopy = useMemo(
    () => textParts.map((part) => part.body).filter(Boolean).join('\n\n'),
    [textParts]
  );

  const showCopyBar = !hideCopyBar && !isProgress && !isStreaming && markdownToCopy.length > 0;

  return (
    <div
      className={
        isProgress
          ? 'my-2 min-w-0 border-l-2 border-[var(--border)] py-0.5 pl-3 text-[13px] text-[var(--text-secondary)]'
          : 'my-3 min-w-0 group'
      }
    >
      {hasTrace ? (
        <ToolExecutionBatch
          messages={[traceOnlyMessage]}
          toolStatusMap={toolStatusMap}
          toolResultsMap={toolResultsMap}
          isSessionRunning={isStreaming}
          subagentMessagesByParent={subagentMessagesByParent}
        />
      ) : null}
      {textParts.map((part, idx) => (
        <div key={`text-${idx}`} className="min-w-0 overflow-x-auto">
          {part.body ? (
            <StructuredResponse
              content={part.body}
              streaming={isStreaming}
              className={isProgress ? 'assistant-progress-markdown' : ''}
            />
          ) : null}
          {part.result ? <WorkflowResultLine json={part.result} /> : null}
        </div>
      ))}
      {!isProgress && memoryCitationBlocks.map((block, idx) => (
        <MemoryCitationsBlock key={`memory-citations-${idx}`} block={block} />
      ))}
      {footer}
      {showCopyBar ? <AssistantCopyAction text={markdownToCopy} completedGoals={completedGoals} /> : null}
    </div>
  );
}

/** A step the workflow drove in this chat (its task, or the run's outcome): a notice, not a user message. */
function WorkflowEventRow({ text }: { text: string }) {
  return (
    <div className="my-4 flex justify-center" data-workflow-event>
      <span className="inline-flex max-w-full items-center gap-1.5 text-[12px] leading-5 text-[var(--text-muted)]">
        <Workflow className="h-3.5 w-3.5 flex-shrink-0 text-[var(--accent)]" />
        <span className="min-w-0 truncate">{text}</span>
      </span>
    </div>
  );
}

/**
 * A follow-up task the user chose to run in this conversation: no row of its
 * own, just a small chip above the reply naming what the reply works on.
 * (Results that come back draw nothing: see isDeliveredResultLabel.)
 */
function FollowUpPromptChip({ text }: { text: string }) {
  const label = /^Follow-up task: ([\s\S]*)$/.exec(text)?.[1] ?? text;
  const Icon = Lightbulb;
  return (
    <div className="mb-1.5 mt-4 flex" data-follow-up-prompt>
      <span
        className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full bg-[var(--bg-secondary)] pl-[7px] pr-[9px] text-[11.5px] text-[var(--text-secondary)]"
        title={text}
      >
        <Icon className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{label}</span>
      </span>
    </div>
  );
}

/** A member session's brief from the workflow: one line, expandable to the full task. */
function WorkflowTaskRow({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="my-3 text-[12px] text-[var(--text-muted)]" data-workflow-task>
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="inline-flex items-center gap-1.5 py-1 leading-5 transition-colors hover:text-[var(--text-secondary)]"
        aria-expanded={expanded}
      >
        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-90' : ''}`} />
        <Workflow className="h-3.5 w-3.5 text-[var(--accent)]" />
        <span>Task from workflow</span>
      </button>
      {expanded ? (
        <div className="mt-1 max-h-96 overflow-auto rounded-md bg-[var(--bg-secondary)] px-3 py-2 text-[12px] leading-5 text-[var(--text-secondary)]">
          <StructuredResponse content={text} streaming={false} />
        </div>
      ) : null}
    </div>
  );
}

/** The structured result a reply handed to the workflow engine, collapsed to one line. */
function WorkflowResultLine({ json }: { json: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="mt-2 max-w-[760px] text-[12px] text-[var(--text-muted)]" data-workflow-result>
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="inline-flex items-center gap-1.5 py-1 text-[12px] leading-5 text-[var(--text-muted)] transition-colors hover:text-[var(--text-secondary)]"
        aria-expanded={expanded}
      >
        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-90' : ''}`} />
        <span>Result sent to workflow</span>
      </button>
      {expanded ? (
        <pre className="mt-1 max-h-72 overflow-auto rounded-md bg-[var(--bg-secondary)] p-2 font-mono text-[11px] leading-4 text-[var(--text-secondary)]">
          {json}
        </pre>
      ) : null}
    </div>
  );
}

function MemoryCitationsBlock({
  block,
}: {
  block: ContentBlock & { type: 'memory_citations' };
}) {
  const [expanded, setExpanded] = useState(false);
  const openProjectFileInRightPanel = useAppStore((s) => s.openProjectFileInRightPanel);
  const count = block.citations.length;

  const openCitation = (citation: (ContentBlock & { type: 'memory_citations' })['citations'][number]) => {
    if (!citation.source.trim()) return;
    const normalized = citation.source.replace(/\\/g, '/');
    openProjectFileInRightPanel({
      cwd: normalized.replace(/\/[^/]*$/, '') || '/',
      path: citation.source,
      external: true,
      lineStart: citation.lineStart,
      lineEnd: citation.lineEnd,
    });
  };

  return (
    <div className="mt-3 max-w-[760px] text-[12px] text-[var(--text-muted)]">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="inline-flex items-center gap-1.5 py-1 text-[12px] leading-5 text-[var(--text-muted)] transition-colors hover:text-[var(--text-secondary)]"
        aria-expanded={expanded}
      >
        <ChevronRight
          className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-90' : ''}`}
        />
        <span>
          {count} memory citation{count === 1 ? '' : 's'}
        </span>
      </button>
      {expanded ? (
        <div className="mt-3 space-y-3 pl-3">
          {block.citations.map((citation, index) => {
            const lineLabel =
              typeof citation.lineStart === 'number'
                ? `line${citation.lineEnd && citation.lineEnd !== citation.lineStart ? 's' : ''} ${
                    citation.lineEnd && citation.lineEnd !== citation.lineStart
                      ? `${citation.lineStart}-${citation.lineEnd}`
                      : citation.lineStart
                  }`
                : '';
            const sourceName = citation.source.split('/').filter(Boolean).pop() || citation.source;
            return (
              <div key={`${citation.source}-${citation.lineStart ?? 'all'}-${index}`}>
                <div className="flex min-w-0 flex-wrap items-baseline gap-1.5">
                  <button
                    type="button"
                    onClick={() => openCitation(citation)}
                    className="font-medium text-[var(--accent)] hover:underline"
                    title={citation.source}
                  >
                    {sourceName}
                  </button>
                  {lineLabel ? (
                    <button
                      type="button"
                      onClick={() => openCitation(citation)}
                      className="text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:underline"
                    >
                      {lineLabel}
                    </button>
                  ) : null}
                </div>
                {citation.note ? (
                  <div className="mt-0.5 text-[var(--text-muted)]/85">{citation.note}</div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
