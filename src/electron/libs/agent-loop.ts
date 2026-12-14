import type { RunnerHandle, RunnerOptions } from '../types';
import { ensureAgentRuntimeRegistry, resolveRuntime } from './runtime';
import { getProviderService } from './provider/service';
import { CodexAdapter } from './provider/codex-adapter';
import { KimiAdapterFacade } from './provider/kimi-adapter-facade';
import { GrokAcpAdapter } from './provider/grok-acp-adapter';
import { OpenCodeSdkAdapter } from './provider/opencode-sdk-adapter';
import { PiSdkAdapter } from './provider/pi-sdk-adapter';
import { BubbleSdkAdapter } from './provider/bubble-sdk-adapter';
import { QoderSdkAdapter } from './provider/qoder-sdk-adapter';
import { DeepseekSdkAdapter } from './provider/deepseek-sdk-adapter';
import { DevinAcpAdapter } from './provider/devin-acp-adapter';
import { MimoAcpAdapter } from './provider/mimo-acp-adapter';
import { MinimaxAcpAdapter } from './provider/minimax-acp-adapter';
import { AntigravityAcpAdapter } from './provider/antigravity-acp-adapter';
import { computerUseTranscript } from './computer-use/provider-mcp';
import { isDev } from '../util';

let providerServiceInitialized = false;

export function ensureProviderService(): void {
  if (providerServiceInitialized) {
    return;
  }
  providerServiceInitialized = true;

  const service = getProviderService();

  // Register Codex adapter (uses codex app-server)
  const codexAdapter = new CodexAdapter();
  service.registerAdapter(codexAdapter);
  service.registerAdapter(new OpenCodeSdkAdapter());
  // Kimi routes per-thread between the ACP and server runtimes by provenance.
  service.registerAdapter(new KimiAdapterFacade());
  service.registerAdapter(new GrokAcpAdapter());
  service.registerAdapter(new PiSdkAdapter());
  service.registerAdapter(new BubbleSdkAdapter());
  service.registerAdapter(new QoderSdkAdapter());
  service.registerAdapter(new DeepseekSdkAdapter());
  service.registerAdapter(new DevinAcpAdapter());
  service.registerAdapter(new MimoAcpAdapter());
  service.registerAdapter(new MinimaxAcpAdapter());
  service.registerAdapter(new AntigravityAcpAdapter());

  if (isDev()) {
    console.log('[ProviderService] initialized with adapters:', service.listAdapters().map((a) => a.provider));
  }
}

export function runAgentLoop(options: RunnerOptions): RunnerHandle {
  return runProviderAgent({
    ...options,
    // Every provider's transcript passes here, Claude's too: gateway tool
    // calls get their one name and their saved screenshots (provider-mcp.ts).
    onMessage: (message) => options.onMessage(computerUseTranscript.annotate(options.session.id, message)),
  });
}

function runProviderAgent(options: RunnerOptions): RunnerHandle {
  const provider = options.session.provider || 'claude';

  ensureProviderService();
  const service = getProviderService();

  if (service.getAdapter(provider)) {
    return runProviderServiceAgent(options);
  }

  ensureAgentRuntimeRegistry();
  const runtime = resolveRuntime(provider);
  return runtime.run(options);
}

// In-flight stopSession promises keyed by threadId. Adapter sessions share
// that key, so a replacement loop must not start until the previous loop's
// stop has settled — otherwise the async stop can kill the new session.
const pendingSessionStops = new Map<string, Promise<void>>();

function runProviderServiceAgent(options: RunnerOptions): RunnerHandle {
  ensureProviderService();
  const service = getProviderService();

  const threadId = options.session.id;
  const provider = options.session.provider || 'codex';
  let abortController = new AbortController();

  // Subscribe to provider events
  const handleEvent = (event: import('./provider/types').ProviderRuntimeEvent) => {
    if (abortController.signal.aborted) return;
    if (event.threadId !== threadId) return;

    switch (event.type) {
      case 'message': {
        options.onMessage(event.message);
        break;
      }
      case 'error': {
        options.onError?.(event.error);
        break;
      }
      case 'permission_request': {
        void handlePermissionRequest(event.requestId, event.toolName, event.input, event.card);
        break;
      }
      case 'permission_dismissed': {
        options.onPermissionDismissed?.(event.requestId);
        break;
      }
      case 'tool_output_delta': {
        options.onToolOutputDelta?.(event.toolUseId, event.delta);
        break;
      }
      case 'computer_use_live': {
        options.onComputerUseLive?.(event.frame);
        break;
      }
      case 'computer_use_grants': {
        options.onComputerUseGrants?.(event.grants, event.reason);
        break;
      }
      case 'system_init': {
        const initMessage: import('../../shared/types').StreamMessage = {
          type: 'system',
          subtype: 'init',
          session_id: event.sessionId,
          model: event.model || '',
          permissionMode: '',
          cwd: options.session.cwd || '',
          tools: [],
        };
        options.onMessage(initMessage);
        break;
      }
      case 'status_change': {
        // Status changes are handled implicitly through messages
        break;
      }
      case 'permission_mode_changed': {
        if (event.provider === 'bubble') {
          const mode = event.mode;
          if (mode === 'default' || mode === 'plan' || mode === 'bypassPermissions') {
            options.onBubblePermissionModeChange?.(mode, event.supersededBy);
          }
        }
        break;
      }
    }
  };

  service.events.on('event', handleEvent);

  async function handlePermissionRequest(
    requestId: string,
    toolName: string,
    input: unknown,
    card?: import('../../shared/types').PermissionCardHints
  ): Promise<void> {
    try {
      const result = await options.onPermissionRequest(requestId, toolName, input, card);
      await service.respondToRequest(threadId, requestId, result);
    } catch (error) {
      console.error('[ProviderService] Permission request failed:', error);
    }
  }

  // Start the session — AFTER any pending stop for this thread has settled.
  // Adapter sessions are keyed by threadId alone, so a stale handle's
  // fire-and-forget stopSession landing after this start would tear down the
  // replacement session instead of the retired one.
  const priorStop = pendingSessionStops.get(threadId);
  const startPromise = (priorStop
    ? priorStop.catch(() => undefined)
    : Promise.resolve()
  ).then(() => {
    // Aborted while queued behind the prior stop: starting now would create
    // an ownerless session (this loop's own stop already ran and no-opped).
    if (abortController.signal.aborted) {
      return undefined;
    }
    return service.startSession({
      provider,
      threadId,
      cwd: options.session.cwd || process.cwd(),
      prompt: options.prompt,
      codexGoal: options.codexGoal,
      codexQuestionThreadId: options.codexQuestionThreadId,
      attachments: options.attachments,
      model: options.model,
      resumeSessionId: options.resumeSessionId,
      codexExecutionMode: options.codexExecutionMode,
      codexPermissionMode: options.codexPermissionMode,
      codexReasoningEffort: options.codexReasoningEffort,
      codexFastMode: options.codexFastMode,
      kimiPermissionMode: options.kimiPermissionMode,
      kimiThinking: options.kimiThinking,
      grokPermissionMode: options.grokPermissionMode,
      grokReasoningEffort: options.grokReasoningEffort,
      deepseekPermissionMode: options.deepseekPermissionMode,
      deepseekAgentPreset: options.deepseekAgentPreset,
      deepseekReasoningEffort: options.deepseekReasoningEffort,
      devinPermissionMode: options.devinPermissionMode,
      devinThoughtLevel: options.devinThoughtLevel,
      mimoPermissionMode: options.mimoPermissionMode,
      mimoReasoningEffort: options.mimoReasoningEffort,
      minimaxPermissionMode: options.minimaxPermissionMode,
      minimaxThinkingEffort: options.minimaxThinkingEffort,
      antigravityPermissionMode: options.antigravityPermissionMode,
      antigravityThoughtLevel: options.antigravityThoughtLevel,
      embeddedResources: options.embeddedResources,
      opencodePermissionMode: options.opencodePermissionMode,
      qoderPermissionMode: options.qoderPermissionMode,
      bubblePermissionMode: options.bubblePermissionMode,
      bubblePlanExitMode: options.bubblePlanExitMode,
      bubbleThinkingLevel: options.bubbleThinkingLevel,
      codexSkills: options.codexSkills,
      codexMentions: options.codexMentions,
    });
  });

  // Wait for session start in background
  startPromise.catch((error) => {
    if (!abortController.signal.aborted) {
      options.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  });

  return {
    questionAccepted: options.codexQuestionThreadId ? startPromise.then(Boolean, () => false) : undefined,
    // Two-phase stop (codex, P0-6): request the interrupt and wait for the
    // provider's stop_settled on a DIRECT service.events subscription — the
    // per-runner forwarder above dies with abort() and can't carry it.
    interruptAndSettle: () => {
      return new Promise<{ confirmed: boolean }>((resolve) => {
        let done = false;
        const finish = (confirmed: boolean) => {
          if (done) return;
          done = true;
          clearTimeout(safetyTimer);
          service.events.off('event', onSettleEvent);
          resolve({ confirmed });
        };
        const onSettleEvent = (event: import('./provider/types').ProviderRuntimeEvent) => {
          if (event.type === 'stop_settled' && event.threadId === threadId) {
            finish(event.confirmed);
          }
        };
        service.events.on('event', onSettleEvent);
        // Safety net above the provider's own confirmation window: if the
        // provider never settles (non-codex adapter, bug), don't hang the UI.
        const safetyTimer = setTimeout(() => finish(false), 15_000);
        const stopPromise = service.stopSession(threadId).catch((error) => {
          console.error('[ProviderService] interruptAndSettle stop failed:', error);
          finish(false);
        });
        // Publish the stop like abort() does: the safety net can settle
        // while the :abort REST call is still in transit, and a replacement
        // loop must start strictly after it or the late-landing abort kills
        // the replacement's first turn.
        pendingSessionStops.set(threadId, stopPromise);
        void stopPromise.finally(() => {
          if (pendingSessionStops.get(threadId) === stopPromise) {
            pendingSessionStops.delete(threadId);
          }
        });
      });
    },
    detach: () => {
      // Teardown WITHOUT the stopSession side effect: for retiring a runner
      // whose stop already settled (or whose session errored and will be
      // re-stopped by a respawn). A second stopSession here would emit a
      // spurious stop_settled for the replacement's gate.
      abortController.abort();
      service.events.off('event', handleEvent);
    },
    dispose: () => {
      // detach + quiet adapter teardown, for retiring an ERRORED runner:
      // releases the adapter session's local resources (SSE loops, child
      // processes) that detach alone would orphan. Ordering matters —
      // disposeSession runs FIRST so its permission_dismissed emissions
      // still reach this runner's live forwarder and clear stranded cards;
      // dispose is otherwise silent by contract, so nothing else can leak
      // through. (The dismissal resolving a pending permission makes
      // handlePermissionRequest's respondToRequest hit a removed binding on
      // a microtask — caught below as benign console noise.)
      service.disposeSession(threadId);
      abortController.abort();
      service.events.off('event', handleEvent);
    },
    abort: () => {
      abortController.abort();
      const stopPromise = service.stopSession(threadId).catch((error) => {
        console.error('[ProviderService] Failed to stop session:', error);
      });
      // Publish the stop so a replacement loop for the same thread starts
      // strictly after it — see the startSession serialization above.
      pendingSessionStops.set(threadId, stopPromise);
      void stopPromise.finally(() => {
        if (pendingSessionStops.get(threadId) === stopPromise) {
          pendingSessionStops.delete(threadId);
        }
      });
      service.events.off('event', handleEvent);
    },
    send: (
      prompt: string,
      attachments?: import('../../shared/types').Attachment[],
      model?: string,
      codexSkills?: import('../../shared/types').ProviderInputReference[],
      codexMentions?: import('../../shared/types').ProviderInputReference[],
      sendOptions?: import('./warm-send-options').WarmSendOptions
    ) => {
      if (abortController.signal.aborted) return;

      // Dispatch strictly after the session start settles: a replacement
      // runner's startSession is itself queued behind the previous stop, so
      // a rapid follow-up send could otherwise hit a session that is not
      // registered yet (or still stopping). Chaining off startPromise keeps
      // sends ordered (then-callbacks run in attach order).
      const dispatch = startPromise
        .catch(() => undefined) // a start failure was already reported above
        .then(async () => {
          if (abortController.signal.aborted) return false;
          await service.sendTurn({
            threadId,
            prompt,
            attachments,
            model,
            codexQuestionThreadId: sendOptions?.codexQuestionThreadId,
            codexExecutionMode: sendOptions?.codexExecutionMode ?? options.codexExecutionMode,
            codexPermissionMode: sendOptions?.codexPermissionMode ?? options.codexPermissionMode,
            codexReasoningEffort: sendOptions?.codexReasoningEffort ?? options.codexReasoningEffort,
            codexFastMode: sendOptions?.codexFastMode ?? options.codexFastMode,
            kimiPermissionMode: sendOptions?.kimiPermissionMode ?? options.kimiPermissionMode,
            kimiThinking: sendOptions?.kimiThinking ?? options.kimiThinking,
            grokPermissionMode: sendOptions?.grokPermissionMode ?? options.grokPermissionMode,
            grokReasoningEffort: sendOptions?.grokReasoningEffort ?? options.grokReasoningEffort,
            deepseekPermissionMode:
              sendOptions?.deepseekPermissionMode ?? options.deepseekPermissionMode,
            deepseekReasoningEffort:
              sendOptions?.deepseekReasoningEffort ?? options.deepseekReasoningEffort,
            // Permission modes of these three are not filled in from `options`:
            // those are what the runner was started with, and a message that
            // names no mode (the main bot's, one from another device) would
            // put the agent back on it, undoing a mode tightened since. Left
            // out, the adapter keeps the mode the live agent is in.
            devinPermissionMode: sendOptions?.devinPermissionMode,
            devinThoughtLevel: sendOptions?.devinThoughtLevel ?? options.devinThoughtLevel,
            mimoPermissionMode: sendOptions?.mimoPermissionMode,
            mimoReasoningEffort: sendOptions?.mimoReasoningEffort ?? options.mimoReasoningEffort,
            minimaxPermissionMode: sendOptions?.minimaxPermissionMode,
            minimaxThinkingEffort: sendOptions?.minimaxThinkingEffort ?? options.minimaxThinkingEffort,
            antigravityPermissionMode: sendOptions?.antigravityPermissionMode,
            antigravityThoughtLevel: sendOptions?.antigravityThoughtLevel ?? options.antigravityThoughtLevel,
            embeddedResources: sendOptions?.embeddedResources,
            opencodePermissionMode:
              sendOptions?.opencodePermissionMode ?? options.opencodePermissionMode,
            qoderPermissionMode: sendOptions?.qoderPermissionMode ?? options.qoderPermissionMode,
            bubblePermissionMode: sendOptions?.bubblePermissionMode ?? options.bubblePermissionMode,
            // Nor Bubble's mode to leave a plan for: unsaid, it follows the mode
            // this message runs in (the adapter's rule), not the runner's first.
            bubblePlanExitMode: sendOptions?.bubblePlanExitMode,
            bubbleNamesAnotherMode: sendOptions?.bubbleNamesAnotherMode,
            bubbleThinkingLevel: sendOptions?.bubbleThinkingLevel ?? options.bubbleThinkingLevel,
            codexSkills,
            codexMentions,
          });
          return true;
        })
        .catch((error) => {
          if (!abortController.signal.aborted) {
            options.onError?.(error instanceof Error ? error : new Error(String(error)));
          }
          return false;
        });
      if (sendOptions?.codexQuestionThreadId) return dispatch;
    },
  };
}
