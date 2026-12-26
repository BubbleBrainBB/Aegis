import { REMOTE_DIRECTORY_ERROR, type DirectoryReference } from '../../shared/directory-references';
import { composerEnterAction } from '../../shared/app-preferences';
import { useAppPreferences } from '../store/useAppPreferences';
import { focusComposerFromSurface } from '../utils/composer-surface-focus';
import { deepseekImageInputError } from '../../shared/deepseek-images';
import { useSessionGoal } from '../hooks/useSessionGoal';
import { GoalModePill } from './SessionGoal';
import { buildGoalObjective, parseGoalInput, supportsGoalUI, isClaudeGoalClearObjective } from '../../shared/session-goal';
import { useAttachmentImport } from '../hooks/useAttachmentImport';
import {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
} from 'react';
import { toast } from 'sonner';
import { getSessionReferenceCapabilityError, supportsSessionReferences } from '../../shared/session-links';
import { useAppStore } from '../store/useAppStore';
import { sendEvent } from '../hooks/useIPC';
import type { Attachment } from '../types';
import { AttachmentChips } from './AttachmentChips';
import { ClaudeSkillMenu } from './ClaudeSkillMenu';
import { ProjectFileMentionMenu } from './ProjectFileMentionMenu';
import { TaskMentionMenu } from './TaskMentionMenu';
import { ComposerPromptEditor, type ComposerPromptEditorHandle } from './ComposerPromptEditor';
import { ComposerAgentModelPicker } from './ComposerAgentControls';
import { RemoteModelControl, RemotePermissionControl, useRemoteSelection } from './RemoteAgentPicker';
import { useRemoteTarget } from '../hooks/useRemoteHosts';
import {
  PermissionModePicker,
  BUBBLE_PERMISSION_MODE_OPTIONS,
  CLAUDE_PERMISSION_MODE_OPTIONS,
  CODEX_PERMISSION_MODE_OPTIONS,
  DEEPSEEK_PERMISSION_MODE_OPTIONS,
  DEVIN_PERMISSION_MODE_OPTIONS,
  MIMO_PERMISSION_MODE_OPTIONS,
  MINIMAX_PERMISSION_MODE_OPTIONS,
  KIMI_PERMISSION_MODE_OPTIONS,
  OPENCODE_PERMISSION_MODE_OPTIONS,
  QODER_PERMISSION_MODE_OPTIONS,
} from './PermissionModePicker';
import { ClaudePlanModePill } from './ClaudePlanModePill';
import { DeepseekAgentPresetPicker } from './DeepseekAgentPresetPicker';
import { NewThreadLanding } from './NewThreadLanding';
import { NewThreadProjectHeading } from './NewThreadProjectHeading';
import { buildNewThreadStarterSuggestions, NewThreadStarterSuggestions } from './NewThreadStarterSuggestions';
import { ComposerContextPills } from './ComposerContextPills';
import { useComposerAgentSelection } from '../hooks/useComposerAgentSelection';
import { recheckAntigravityModelConfig } from '../hooks/useAntigravityModelConfig';
import { useComposerCapabilityMenu } from '../hooks/useClaudeSkillAutocomplete';
import { useProjectFileMentions } from '../hooks/useProjectFileMentions';
import { useTaskMentions } from '../hooks/useTaskMentions';
import { localReferenceError } from '../utils/task-mentions';
import { DEFAULT_WORKSPACE_CHANNEL_ID } from '../../shared/types';
import { buildCodexReferencePayload } from '../utils/codex-composer';
import { insertProjectFileMention, type ProjectFileSuggestion } from '../utils/project-file-mentions';
import { buildPromptWithProjectFileMentions } from '../utils/project-file-mention-context';
import { removeSelectedSlashCommandPrompt } from '../utils/claude-slash';
import { acquireStart, isStartLocked, markStartSent, releaseUnsentStart, startLeaseFor, useStartLease } from '../utils/start-lease';
import { NEW_TASK_DRAFT, clearDraftComposer, readDraftComposer, saveDraftComposer, type DraftComposerContent } from '../utils/draft-composer';

const NEW_SESSION_COMPOSER = 'new-session';

function isImeComposingEvent(
  event: ReactKeyboardEvent,
  isComposingRef: MutableRefObject<boolean>
): boolean {
  return (
    isComposingRef.current ||
    event.nativeEvent.isComposing === true ||
    (event.nativeEvent as KeyboardEvent).keyCode === 229
  );
}

export function NewSessionView() {
  const enterBehavior = useAppPreferences(s => s.enterBehavior);
  const {
    pendingStart: startPending,
    projectCwd,
    activeChannelByProject,
    setPendingStart,
    setProjectCwd,
    setShowSettings,
    setActiveSettingsTab,
  } = useAppStore();
  // This page has no conversation behind it yet: what is typed here and not
  // sent is its own, kept while a task or a bot is on screen and back with the page.
  const [prompt, setPrompt] = useState(() => readDraftComposer(NEW_TASK_DRAFT)?.prompt ?? '');
  const [attachments, setAttachments] = useState<Attachment[]>(() => readDraftComposer(NEW_TASK_DRAFT)?.attachments ?? []);
  const [directoryReferences, setDirectoryReferences] = useState<DirectoryReference[]>(() => readDraftComposer(NEW_TASK_DRAFT)?.directoryReferences ?? []);
  const hasAttachments = attachments.length > 0 || directoryReferences.length > 0;
  // 启动模式 pill：worktree = 提交时先建隔离 worktree
  const [startMode, setStartMode] = useState<'local' | 'worktree'>('local');
  // "No project" holds only while this page is open; New Task keeps the last project.
  const [noProject, setNoProject] = useState(false);
  // A message shown again after a failed start keeps the folder it was going
  // to, without changing the last project for new messages.
  const [cwdOverride, setCwdOverride] = useState<string | null>(null);
  const [cursorIndex, setCursorIndex] = useState(() => prompt.length);
  const editorRef = useRef<ComposerPromptEditorHandle | null>(null);
  const isComposingRef = useRef(false);
  // Set once the message became a conversation: what the page still shows of it is no draft.
  const startedRef = useRef(false);
  useEffect(() => {
    startedRef.current = false;
    const unsent: DraftComposerContent = { prompt, attachments, directoryReferences };
    const keep = () => {
      // A start in progress (or failed) holds its own text.
      if (startedRef.current || startLeaseFor(NEW_SESSION_COMPOSER)) clearDraftComposer(NEW_TASK_DRAFT);
      else saveDraftComposer(NEW_TASK_DRAFT, unsent);
    };
    keep();
    return keep;
  }, [prompt, attachments, directoryReferences]);
  // The message stays here, locked, until its conversation exists; a failed
  // start just unlocks it. Shown again if this page was away meanwhile.
  const startLocked = useStartLease(NEW_SESSION_COMPOSER, {
    show: (sent) => {
      setPrompt(sent.prompt);
      setCursorIndex(sent.prompt.length);
      setAttachments(sent.attachments);
      setDirectoryReferences(sent.directoryReferences ?? []);
      if (sent.goal) sessionGoal.setDraft(true);
      if (sent.destination) {
        setNoProject(!sent.destination.cwd);
        setCwdOverride(sent.destination.cwd);
        setStartMode(sent.destination.startMode);
      }
    },
    onCreated: () => {
      startedRef.current = true;
      clearDraftComposer(NEW_TASK_DRAFT);
      setPrompt('');
      setCursorIndex(0);
      setAttachments([]);
      setDirectoryReferences([]);
    },
  });
  const pendingStart = startPending || startLocked;
  const cwd = noProject ? '' : cwdOverride || projectCwd || '';
  const remoteTarget = useRemoteTarget(cwd);
  const attachmentImport = useAttachmentImport(cwd, pendingStart, (created) => {
    setAttachments(previous => {
      const paths = new Set(previous.map(attachment => attachment.path));
      return [...previous, ...created.filter(attachment => {
        if (paths.has(attachment.path)) return false;
        paths.add(attachment.path); return true;
      })];
    });
  }, !!remoteTarget, setDirectoryReferences);
  const hasSelectedCwd = cwd.trim().length > 0;
  const remoteSelection = useRemoteSelection(cwd, remoteTarget?.catalog ?? [], undefined);
  const agentSelection = useComposerAgentSelection({ selectionKey: '__new_session__' });
  const modelSetupRequired = Boolean(agentSelection.modelSetup);
  const sessionGoal = useSessionGoal(undefined, supportsGoalUI(agentSelection.provider));
  const capabilityMenu = useComposerCapabilityMenu({
    enabled: true,
    enableSkills: true,
    provider: agentSelection.provider,
    prompt,
    cursorIndex,
    projectPath: cwd || undefined,
    setPrompt,
    setCursorIndex,
    onCommandSelect: (command, nextPrompt) => {
      if (command.name === 'goal' && supportsGoalUI(agentSelection.provider)) {
        if (agentSelection.provider === 'claude') agentSelection.setClaudeExecutionMode('execute');
        else if (agentSelection.provider === 'codex') agentSelection.setCodexExecutionMode('execute');
        sessionGoal.setDraft(true);
        const next = removeSelectedSlashCommandPrompt(nextPrompt, command.name);
        setPrompt(next.prompt);
        setCursorIndex(next.cursorIndex);
        return true;
      }

      if (command.name !== 'plan') {
        return false;
      }

      sessionGoal.setDraft(false);
      if (agentSelection.provider === 'claude') {
        agentSelection.setClaudeExecutionMode('plan');
      } else if (agentSelection.provider === 'codex') {
        agentSelection.setCodexExecutionMode('plan');
      } else if (agentSelection.provider === 'bubble') {
        agentSelection.setBubbleExecutionMode('plan');
      } else {
        return false;
      }
      const next = removeSelectedSlashCommandPrompt(nextPrompt, command.name);
      setPrompt(next.prompt);
      setCursorIndex(next.cursorIndex);
      return true;
    },
  });
  const projectFileMentions = useProjectFileMentions({
    allowAgents: !remoteTarget,
    cwd,
    prompt,
    cursorIndex,
  });
  const taskMentions = useTaskMentions({
    prompt,
    cursorIndex,
    // One menu has the input at a time: a file or command token keeps it. And
    // not for a project on another Mac, which could not read a task from this one.
    enabled: supportsSessionReferences(agentSelection.provider) && !remoteTarget && !projectFileMentions.hasMentionQuery && !capabilityMenu.hasSlashQuery,
    onInsert: (next) => {
      setPrompt(next.prompt);
      setCursorIndex(next.cursorIndex);
      window.requestAnimationFrame(() => {
        editorRef.current?.focus();
        editorRef.current?.setCursorIndex(next.cursorIndex);
      });
    },
  });

  const buildDispatchPrompt = async (dispatchCwd = cwd): Promise<string | null> => {
    const selectedSkillPrompt =
      capabilityMenu.selectedSkill && agentSelection.provider === 'codex'
        ? capabilityMenu.selectedSkillRemainder.trim()
        : prompt.trim();

    return buildPromptWithProjectFileMentions({
      cwd: dispatchCwd,
      prompt: selectedSkillPrompt,
      ignoredMentionPaths: [],
    });
  };


  const openModelSetup = useCallback(() => {
    const setup = agentSelection.modelSetup;
    if (!setup) {
      return;
    }
    setActiveSettingsTab(setup.settingsTab);
    setShowSettings(true);
  }, [agentSelection.modelSetup, setActiveSettingsTab, setShowSettings]);

  const handleStart = async () => {
    if (isStartLocked(NEW_SESSION_COMPOSER)) return;
    if (remoteTarget && directoryReferences.length) { toast.error(REMOTE_DIRECTORY_ERROR); return; }
    const goalInput = parseGoalInput(prompt, sessionGoal.drafting);
    const isGoal = supportsGoalUI(agentSelection.provider) && goalInput.isGoal;
    if (isGoal && (agentSelection.provider === 'claude' || agentSelection.provider === 'kimi') && isClaudeGoalClearObjective(goalInput.objective) && !hasAttachments) {
      sessionGoal.setDraft(false);
      setPrompt(''); setCursorIndex(0);
      return;
    }
    if (isGoal && !goalInput.objective && !hasAttachments) {
      sessionGoal.setDraft(true);
      if (agentSelection.provider === 'claude') agentSelection.setClaudeExecutionMode('execute');
      else if (agentSelection.provider === 'codex') agentSelection.setCodexExecutionMode('execute');
      setPrompt(''); setCursorIndex(0);
      window.requestAnimationFrame(() => editorRef.current?.focus());
      return;
    }

    if (attachmentImport.pending.current > 0) return;
    if (!prompt.trim() && !hasAttachments) return;
    if (agentSelection.provider === 'deepseek') {
      const imageError = deepseekImageInputError(attachments, agentSelection.model, agentSelection.deepseekModelConfig);
      if (imageError) { toast.error(imageError); return; }
    }
    // A reference made before the project was switched to one on another Mac.
    const remoteReferenceError = remoteTarget ? localReferenceError(prompt, useAppStore.getState().sessions) : null;
    if (remoteReferenceError) { toast.error(remoteReferenceError); return; }
    const referenceError = getSessionReferenceCapabilityError(prompt, agentSelection.provider);
    if (referenceError) { toast.error(referenceError); return; }
    if (agentSelection.modelSetup) {
      toast.error(agentSelection.modelSetup.title);
      openModelSetup();
      return;
    }
    // No project: the main process makes the chat a folder of its own.
    const dispatchCwd = cwd.trim();
    // Taken before any await, so a second Send cannot start another conversation.
    const startId = acquireStart(
      NEW_SESSION_COMPOSER,
      {
        prompt,
        attachments,
        directoryReferences,
        goal: isGoal && sessionGoal.drafting,
        destination: { cwd: dispatchCwd || null, startMode: dispatchCwd ? startMode : 'local' },
      },
      // Goal mode is kept outside this page: end it on success even if the page is gone.
      { onSucceeded: () => sessionGoal.setDraft(false) },
    );
    if (!startId) return;
    try {
      await dispatchStart(startId, dispatchCwd, isGoal, goalInput);
    } finally {
      releaseUnsentStart(startId);
    }
  };

  const dispatchStart = async (
    startId: string,
    dispatchCwd: string,
    isGoal: boolean,
    goalInput: ReturnType<typeof parseGoalInput>,
  ) => {
    setPendingStart(true);

    const displayPrompt = isGoal ? goalInput.objective : prompt.trim();
    const normalizedPrompt = await buildDispatchPrompt(dispatchCwd);
    if (normalizedPrompt === null) {
      setPendingStart(false);
      return;
    }
    const outgoingPrompt = displayPrompt;
    const outgoingEffectivePrompt = normalizedPrompt;
    const outgoingAttachments = attachments;
    const codexReferences =
      agentSelection.provider === 'codex'
        ? buildCodexReferencePayload(capabilityMenu.selectedSkill)
        : {};
    const tempTitleSource = displayPrompt || outgoingPrompt;
    const tempTitle = tempTitleSource.slice(0, 30) + (tempTitleSource.length > 30 ? '...' : '');
    const channelId = activeChannelByProject[dispatchCwd] || DEFAULT_WORKSPACE_CHANNEL_ID;

    markStartSent(startId);
    sendEvent({
      type: 'session.start',
      payload: {
        startId,
        title: tempTitle,
        codexGoal: isGoal && agentSelection.provider === 'codex' ? { type: 'set', status: 'active', objective: buildGoalObjective(parseGoalInput(normalizedPrompt, true).objective, outgoingAttachments, directoryReferences) } : undefined,
        prompt: isGoal ? (agentSelection.provider === 'claude' ? `/goal ${buildGoalObjective(parseGoalInput(normalizedPrompt, true).objective, outgoingAttachments)}` : `/goal ${outgoingPrompt}`) : outgoingPrompt,
        effectivePrompt: outgoingEffectivePrompt,
        cwd: dispatchCwd || undefined,
        chat: !dispatchCwd || undefined,
        channelId,
        createIsolatedWorkspace: (dispatchCwd && startMode === 'worktree') || undefined,
        attachments: outgoingAttachments.length > 0 ? outgoingAttachments : undefined,
        directoryReferences: directoryReferences.length ? directoryReferences : undefined,
        provider: (remoteTarget && remoteSelection.provider) || agentSelection.provider,
        ...(remoteTarget ? { remoteSettings: remoteSelection.settings } : {}),
        model: agentSelection.model || undefined,
        claudeAccessMode:
          agentSelection.provider === 'claude'
            ? agentSelection.claudePermissionMode
            : undefined,
        claudeExecutionMode:
          agentSelection.provider === 'claude'
            ? (isGoal ? 'execute' : agentSelection.claudeExecutionMode)
            : undefined,
        claudeReasoningEffort:
          agentSelection.provider === 'claude'
            ? agentSelection.claudeReasoningEffort || undefined
            : undefined,
        ...codexReferences,
        codexExecutionMode:
          agentSelection.provider === 'codex' ? (isGoal ? 'execute' : agentSelection.codexExecutionMode) : undefined,
        codexPermissionMode:
          agentSelection.provider === 'codex'
            ? agentSelection.codexPermissionMode
            : undefined,
        codexReasoningEffort:
          agentSelection.provider === 'codex'
            ? agentSelection.codexReasoningEffort || undefined
            : undefined,
        codexFastMode:
          agentSelection.provider === 'codex' ? agentSelection.codexFastMode : undefined,
        kimiPermissionMode:
          agentSelection.provider === 'kimi' || agentSelection.provider === 'grok'
            ? agentSelection.kimiPermissionMode
            : undefined,
        kimiThinking:
          agentSelection.provider === 'kimi' ? agentSelection.kimiThinkingToSend : undefined,
        grokPermissionMode:
          agentSelection.provider === 'grok'
            ? agentSelection.kimiPermissionMode
            : undefined,
        grokReasoningEffort:
          agentSelection.provider === 'grok'
            ? agentSelection.grokReasoningEffort || undefined
            : undefined,
        opencodePermissionMode:
          agentSelection.provider === 'opencode'
            ? agentSelection.opencodePermissionMode
            : undefined,
        qoderPermissionMode:
          agentSelection.provider === 'qoder'
            ? agentSelection.qoderPermissionMode
            : undefined,
        deepseekPermissionMode:
          agentSelection.provider === 'deepseek'
            ? agentSelection.deepseekPermissionMode
            : undefined,
        deepseekAgentPreset:
          agentSelection.provider === 'deepseek'
            ? agentSelection.deepseekAgentPreset
            : undefined,
        deepseekReasoningEffort:
          agentSelection.provider === 'deepseek'
            ? agentSelection.deepseekReasoningEffort
            : undefined,
        devinPermissionMode:
          agentSelection.provider === 'devin'
            ? agentSelection.devinPermissionMode
            : undefined,
        devinThoughtLevel:
          agentSelection.provider === 'devin'
            ? agentSelection.devinThoughtLevel || undefined
            : undefined,
        mimoPermissionMode:
          agentSelection.provider === 'mimo'
            ? agentSelection.mimoPermissionMode
            : undefined,
        mimoReasoningEffort:
          agentSelection.provider === 'mimo'
            ? agentSelection.mimoReasoningEffort || undefined
            : undefined,
        minimaxPermissionMode:
          agentSelection.provider === 'minimax'
            ? agentSelection.minimaxPermissionMode
            : undefined,
        minimaxThinkingEffort:
          agentSelection.provider === 'minimax'
            ? agentSelection.minimaxThinkingEffort || undefined
            : undefined,
        antigravityPermissionMode:
          agentSelection.provider === 'antigravity'
            ? agentSelection.antigravityPermissionMode
            : undefined,
        antigravityThoughtLevel:
          agentSelection.provider === 'antigravity'
            ? agentSelection.antigravityThoughtLevel || undefined
            : undefined,
        bubblePermissionMode:
          agentSelection.provider === 'bubble'
            ? agentSelection.bubbleExecutionMode === 'plan'
              ? 'plan'
              : agentSelection.bubblePermissionMode
            : undefined,
        bubbleThinkingLevel:
          agentSelection.provider === 'bubble'
            ? agentSelection.bubbleThinkingLevel || undefined
            : undefined,
        teamMode: 'solo',
        teamId: null,
      },
    });
  };


  const handleCwdChange = (next: string) => {
    if (useAppStore.getState().pendingStart || isStartLocked(NEW_SESSION_COMPOSER)) return;
    setStartMode('local');
    setNoProject(false);
    setCwdOverride(null);
    setProjectCwd(next || null);
  };
  const handleNoProject = () => {
    if (useAppStore.getState().pendingStart || isStartLocked(NEW_SESSION_COMPOSER)) return;
    setStartMode('local');
    setNoProject(true);
    setCwdOverride(null);
  };

  const handleAddAttachments = () => attachmentImport.choose();

  const handleSelectProjectFile = useCallback(
    async (file: ProjectFileSuggestion) => {
      const mention = projectFileMentions.mention;
      // A page is the person's, whatever folder the chat is in, and in none.
      if ((!cwd && !file.page) || !mention) {
        return;
      }

      const next = insertProjectFileMention(
        prompt,
        mention,
        file
      );
      setPrompt(next.prompt);
      setCursorIndex(next.cursorIndex);
      window.requestAnimationFrame(() => {
        editorRef.current?.focus();
        editorRef.current?.setCursorIndex(next.cursorIndex);
      });
    },
    [cwd, projectFileMentions.mention, prompt]
  );

  const handlePromptChange = async (value: string, nextCursorIndex: number) => {
    setPrompt(value);
    setCursorIndex(nextCursorIndex);
  };

  const handlePasteImages = useCallback(async (
    images: { mimeType: string; data: Uint8Array; name?: string }[]
  ): Promise<boolean> => {
    if (pendingStart || images.length === 0) return false;

    const created: Attachment[] = [];
    let failed = 0;
    for (const image of images) {
      try {
        const attachment = await window.electron.createInlineImageAttachment(
          image.mimeType,
          image.data
        );
        if (attachment) {
          created.push(attachment);
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }

    if (created.length > 0) {
      setAttachments((prev) => {
        const existingPaths = new Set(prev.map((a) => a.path));
        const next = [...prev];
        for (const a of created) {
          if (!existingPaths.has(a.path)) {
            next.push(a);
          }
        }
        return next;
      });
    }

    if (failed > 0) {
      toast.error(`Failed to paste ${failed} image(s). PNG, JPEG, WebP and GIF up to 10 MB are supported.`);
    }

    return created.length > 0;
  }, [pendingStart]);

  const canStartTask =
    (prompt.trim().length > 0 || hasAttachments) &&
    !pendingStart &&
    !attachmentImport.isImporting &&
    !modelSetupRequired;

  const projectName = cwd ? cwd.split('/').filter(Boolean).pop() || cwd : '';
  const starterSuggestions = useMemo(() => buildNewThreadStarterSuggestions(projectName), [projectName]);
  const starterSuggestionsDisabled = pendingStart || Boolean(prompt.trim()) || hasAttachments || sessionGoal.drafting;
  const handleStarterSelect = useCallback((text: string) => {
    if (starterSuggestionsDisabled) return;
    setPrompt(text);
    setCursorIndex(text.length);
    window.requestAnimationFrame(() => {
      editorRef.current?.focus();
      editorRef.current?.setCursorIndex(text.length);
    });
  }, [starterSuggestionsDisabled]);

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if (isImeComposingEvent(e, isComposingRef)) {
      return;
    }

    if (projectFileMentions.hasMentionQuery) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        projectFileMentions.dismiss();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        projectFileMentions.moveSelection(1);
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        projectFileMentions.moveSelection(-1);
        return;
      }

      if (
        (e.key === 'Enter' || e.key === 'Tab') &&
        projectFileMentions.suggestions.length > 0
      ) {
        e.preventDefault();
        const currentSuggestion = projectFileMentions.getCurrentSuggestion();
        if (currentSuggestion) {
          void handleSelectProjectFile(currentSuggestion);
        }
        return;
      }
    }

    if (taskMentions.handleKeyDown(e)) {
      return;
    }

    if (capabilityMenu.hasSlashQuery) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        capabilityMenu.moveSelection(1);
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        capabilityMenu.moveSelection(-1);
        return;
      }

      if (
        (e.key === 'Enter' || e.key === 'Tab') &&
        capabilityMenu.suggestions.length > 0
      ) {
        e.preventDefault();
        capabilityMenu.selectCurrentSuggestion();
        window.requestAnimationFrame(() => editorRef.current?.focus());
        return;
      }
    }

    if (composerEnterAction(e, prompt, enterBehavior).send && canStartTask) {
      e.preventDefault();
      handleStart();
    }
  };

  return (
    <div className="flex-1 min-h-0 min-w-0 flex flex-col">
      <NewThreadLanding heading={<NewThreadProjectHeading cwd={cwd} disabled={pendingStart} onSelectProject={handleCwdChange} onSelectNoProject={handleNoProject} />}>
            <NewThreadStarterSuggestions
              items={starterSuggestions}
              disabled={starterSuggestionsDisabled}
              onSelect={handleStarterSelect}
            />
            <div className="group relative aegis-new-thread-composer-tray">
              {projectFileMentions.hasMentionQuery ? (
                <div className="absolute inset-x-0 bottom-full z-40 mb-1">
                  <ProjectFileMentionMenu
                    suggestions={projectFileMentions.suggestions}
                    selectedIndex={projectFileMentions.selectedIndex}
                    loading={projectFileMentions.loading}
                    onSelect={(suggestion) => {
                      void handleSelectProjectFile(suggestion);
                    }}
                  />
                </div>
              ) : taskMentions.open ? (
                <div className="absolute inset-x-0 bottom-full z-40 mb-1">
                  <TaskMentionMenu
                    suggestions={taskMentions.suggestions}
                    selectedIndex={taskMentions.selectedIndex}
                    onSelect={taskMentions.select}
                  />
                </div>
              ) : capabilityMenu.hasSlashQuery ? (
                <div className="absolute inset-x-0 bottom-full z-40 mb-1">
                  <ClaudeSkillMenu
                    suggestions={capabilityMenu.suggestions}
                    selectedIndex={capabilityMenu.selectedIndex}
                    empty={capabilityMenu.suggestions.length === 0}
                    title={capabilityMenu.menuTitle}
                    emptyMessage={capabilityMenu.emptyMessage}
                    onSelect={(suggestion) => {
                      capabilityMenu.selectSuggestion(suggestion);
                      window.requestAnimationFrame(() => editorRef.current?.focus());
                    }}
                    onHighlight={capabilityMenu.setSelectedIndex}
                  />
                </div>
              ) : null}

              <ComposerContextPills
                cwd={cwd || null}
                projectName={projectName}
                hasSelectedCwd={hasSelectedCwd}
                disabled={pendingStart}
                onSelectRecent={handleCwdChange}
                onSelectNoProject={handleNoProject}
                startMode={startMode}
                onStartModeChange={setStartMode}
              />

              <div {...attachmentImport.dropProps} data-composer-drop-zone onMouseDown={focusComposerFromSurface} className="aegis-new-thread-composer-surface">
                {hasAttachments && (
                  <div className="px-4 pt-4">
                    <AttachmentChips
                      attachments={attachments}
                      directoryReferences={directoryReferences}
                      onRemove={(id) => {
                        setDirectoryReferences(prev => prev.filter(ref => ref.id !== id));
                        setAttachments(prev => prev.filter(a => a.id !== id));
                      }}
                    />
                  </div>
                )}

                <ComposerPromptEditor
                  ref={editorRef}
                  disabled={startLocked}
                  value={capabilityMenu.displayPrompt}
                  cursorIndex={cursorIndex}
                  slashContext={capabilityMenu.slashContext}
                  slashDisplayLabels={capabilityMenu.slashDisplayLabels}
                  onChange={(value, nextCursorIndex) => {
                    void handlePromptChange(value, nextCursorIndex);
                  }}
                  onPasteFiles={attachmentImport.files}
                  onPasteNativeFiles={attachmentImport.pasteNative}
                  onPasteImages={(images) => {
                    void handlePasteImages(images);
                  }}
                  onCompositionStart={() => {
                    isComposingRef.current = true;
                  }}
                  onCompositionEnd={() => {
                    isComposingRef.current = false;
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder={sessionGoal.drafting ? 'Describe a goal to keep pursuing' : 'message to agent'}
                  placeholderClassName="inset-x-4 top-3 text-[14px] leading-[21px]"
                  className="w-full bg-transparent px-4 pt-3 pb-1 text-[14px] outline-none resize-none no-drag min-h-[56px] max-h-[200px]"
                  autoFocus
                />

                {/* Control order mirrors PromptInput: attach and permissions on
                    the left; model and send on the right. */}
                <div className="aegis-composer-toolbar flex items-end justify-between gap-2 px-2.5 pb-2">
                  <div className="aegis-composer-leading-controls flex min-w-0 flex-1 items-center gap-1 overflow-visible">
                    <button
                      type="button"
                      onClick={() => {
                        void handleAddAttachments();
                      }}
                      disabled={pendingStart}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                      title="Add files or photos"
                      aria-label="Add files or photos"
                    >
                      <PlusIcon />
                    </button>
                    {sessionGoal.drafting && <GoalModePill onExit={() => sessionGoal.setDraft(false)} disabled={pendingStart} />}
                    {remoteTarget ? <RemotePermissionControl selection={remoteSelection} disabled={pendingStart} /> : null}
                    {!remoteTarget && (<>
                    {agentSelection.provider === 'codex' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.codexPermissionMode}
                        options={CODEX_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setCodexPermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'codex' && agentSelection.codexExecutionMode === 'plan' && (
                      <ClaudePlanModePill
                        onExit={() => agentSelection.setCodexExecutionMode('execute')}
                        disabled={pendingStart}
                      />
                    )}
                    {agentSelection.provider === 'claude' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.claudePermissionMode}
                        options={CLAUDE_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setClaudePermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'claude' && agentSelection.claudeExecutionMode === 'plan' && (
                      <ClaudePlanModePill
                        onExit={() => agentSelection.setClaudeExecutionMode('execute')}
                        disabled={pendingStart}
                      />
                    )}
                    {agentSelection.provider === 'opencode' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.opencodePermissionMode}
                        options={OPENCODE_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setOpencodePermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {(agentSelection.provider === 'kimi' || agentSelection.provider === 'grok') && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.kimiPermissionMode}
                        options={KIMI_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setKimiPermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'qoder' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.qoderPermissionMode}
                        options={QODER_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setQoderPermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'deepseek' && (
                      <DeepseekAgentPresetPicker
                        value={agentSelection.deepseekAgentPreset}
                        onChange={agentSelection.setDeepseekAgentPreset}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'deepseek' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.deepseekPermissionMode}
                        options={DEEPSEEK_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setDeepseekPermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'devin' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.devinPermissionMode}
                        options={DEVIN_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setDevinPermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'mimo' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.mimoPermissionMode}
                        options={MIMO_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setMimoPermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'minimax' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.minimaxPermissionMode}
                        options={MINIMAX_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setMinimaxPermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'antigravity' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.antigravityPermissionMode}
                        options={agentSelection.antigravityPermissionModeOptions}
                        onChange={agentSelection.setAntigravityPermissionMode}
                        onOpen={recheckAntigravityModelConfig}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'bubble' && (
                      <PermissionModePicker
                        provider={agentSelection.provider}
                        value={agentSelection.bubblePermissionMode}
                        options={BUBBLE_PERMISSION_MODE_OPTIONS}
                        onChange={agentSelection.setBubblePermissionMode}
                        disabled={pendingStart}
                        menuSide="top"
                      />
                    )}
                    {agentSelection.provider === 'bubble' &&
                      agentSelection.bubbleExecutionMode === 'plan' && (
                        <ClaudePlanModePill
                          onExit={() => agentSelection.setBubbleExecutionMode('execute')}
                          disabled={pendingStart}
                        />
                      )}
                    </>)}
                  </div>

                  <div className="aegis-composer-trailing-controls flex shrink-0 items-center gap-2">
                    {remoteTarget ? (
                      <RemoteModelControl
                        selection={remoteSelection}
                        catalog={remoteTarget.catalog}
                        canChangeAgent
                        disabled={pendingStart}
                      />
                    ) : (
                    <ComposerAgentModelPicker
                      agentProvider={agentSelection.provider}
                      modelLabel={agentSelection.selectedModelLabel}
                      modelValue={agentSelection.model}
                      modelValueByProvider={agentSelection.modelValueByProvider}
                      allAgentModelOptions={agentSelection.allAgentModelOptions}
                      disabled={pendingStart}
                      onAgentChange={agentSelection.selectAgent}
                      onModelChange={agentSelection.selectModel}
                      codexModels={agentSelection.codexModels.length > 0 ? agentSelection.codexModels : undefined}
                      grokModels={agentSelection.grokModels.length > 0 ? agentSelection.grokModels : undefined}
                      bubbleModels={agentSelection.bubbleModels.length > 0 ? agentSelection.bubbleModels : undefined}
                      claudeReasoningEffort={agentSelection.claudeReasoningEffort ?? undefined}
                      onClaudeReasoningEffortChange={(effort) =>
                        agentSelection.selectAgentConfiguration({ provider: 'claude', claudeReasoningEffort: effort })
                      }
                      codexReasoningEffort={agentSelection.codexReasoningEffort ?? undefined}
                      onCodexReasoningEffortChange={(effort) =>
                        agentSelection.selectAgentConfiguration({ provider: 'codex', codexReasoningEffort: effort })
                      }
                      grokReasoningEffort={agentSelection.grokReasoningEffort ?? undefined}
                      onGrokReasoningEffortChange={(effort) =>
                        agentSelection.selectAgentConfiguration({ provider: 'grok', grokReasoningEffort: effort })
                      }
                      bubbleThinkingLevel={agentSelection.bubbleThinkingLevel ?? undefined}
                      onBubbleThinkingLevelChange={(level) =>
                        agentSelection.selectAgentConfiguration({ provider: 'bubble', bubbleThinkingLevel: level })
                      }
                      deepseekReasoningEffort={agentSelection.deepseekReasoningEffort}
                      onDeepseekReasoningEffortChange={agentSelection.setDeepseekReasoningEffort}
                      devinThoughtLevels={agentSelection.devinThoughtLevels}
                      devinThoughtLevel={agentSelection.devinThoughtLevel}
                      onDevinThoughtLevelChange={agentSelection.setDevinThoughtLevel}
                      onRequestMimoModels={agentSelection.loadMimoModels}
                      mimoReasoningEfforts={agentSelection.mimoReasoningEfforts}
                      mimoReasoningEffort={agentSelection.mimoReasoningEffort}
                      onMimoReasoningEffortChange={agentSelection.setMimoReasoningEffort}
                      minimaxThinkingEfforts={agentSelection.minimaxThinkingEfforts}
                      minimaxThinkingEffort={agentSelection.minimaxThinkingEffort}
                      onMinimaxThinkingEffortChange={agentSelection.setMinimaxThinkingEffort}
                      antigravityThoughtLevels={agentSelection.antigravityThoughtLevels}
                      antigravityThoughtLevel={agentSelection.antigravityThoughtLevel}
                      onAntigravityThoughtLevelChange={agentSelection.setAntigravityThoughtLevel}
                      codexFastMode={agentSelection.codexFastMode}
                      onCodexFastModeChange={(enabled) =>
                        agentSelection.selectAgentConfiguration({ provider: 'codex', codexFastMode: enabled })
                      }
                      kimiThinkingOptions={agentSelection.kimiThinkingOptions}
                      kimiThinkingChecked={agentSelection.kimiThinkingChecked}
                      onKimiThinkingChange={agentSelection.setKimiThinking}
                      menuSide="top"
                      bubbleModelsLoading={agentSelection.bubbleModelsLoading}
                    />
                    )}
                    <button
                      type="button"
                      // Always the send action; without a project it starts a
                      // chat in a folder of its own.
                      aria-label="Send"
                      title="Send"
                      onClick={handleStart}
                      disabled={!canStartTask}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--bg-primary)] transition-all duration-150 hover:scale-105 no-drag disabled:cursor-not-allowed disabled:opacity-20 disabled:hover:scale-100"
                    >
                      {pendingStart ? (
                        <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <ArrowUpIcon />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
      </NewThreadLanding>
    </div>
  );
}


function ArrowUpIcon() {
  return (
    <svg
      className="w-5 h-5"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2.5}
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 19V5m0 0l-6 6m6-6l6 6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      className="w-5 h-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
    </svg>
  );
}
