// Builds the phone's agent pickers from the Mac's catalog using the same
// helpers as the desktop composer, so models, labels, efforts and permission
// modes match what Aegis on the Mac offers.
import type {
  RemoteAgentOptions,
  RemoteTaskSettings,
} from "../../../src/shared/remote/protocol";
import type { CodexModelConfig } from "../../../src/ui/types";
import {
  buildClaudeModelOptions,
  canonicalizeClaudeModel,
  formatClaudeModelLabel,
  isOfficialClaudeModel,
} from "../../../src/ui/utils/claude-model";
import { buildCodexModelOptions, formatCodexModelLabel } from "../../../src/ui/utils/codex-model";
import { formatCodexReasoningEffortLabel } from "../../../src/ui/utils/codex-reasoning";
import { bubbleThinkingChipLabel, formatBubbleThinkingLevelLabel } from "../../../src/ui/utils/bubble-reasoning";
import { formatMimoReasoningEffortLabel } from "../../../src/ui/utils/mimo-reasoning";
import {
  CLAUDE_REASONING_EFFORT_LABELS,
  CLAUDE_REASONING_EFFORT_OPTIONS,
} from "../../../src/ui/utils/claude-reasoning";
import {
  BUBBLE_PERMISSION_MODE_OPTIONS,
  CLAUDE_PERMISSION_MODE_OPTIONS,
  CODEX_PERMISSION_MODE_OPTIONS,
  DEVIN_PERMISSION_MODE_OPTIONS,
  MIMO_PERMISSION_MODE_OPTIONS,
  MINIMAX_PERMISSION_MODE_OPTIONS,
} from "../../../src/ui/utils/permission-modes";
import { orderedEfforts } from "../../../src/ui/utils/effort-order";
import { ANTIGRAVITY_DEFAULT_MODE, ANTIGRAVITY_FULL_ACCESS_MODE } from "../../../src/shared/antigravity-modes";

export interface ModelChoice {
  value: string;
  label: string;
  description?: string;
}
export interface PermissionChoice {
  mode: string;
  label: string;
  tone?: "full-access" | "danger";
}
export interface AgentCatalog {
  provider: string;
  models: ModelChoice[];
  defaultModel: string;
  effortsFor(model: string): string[];
  defaultEffortFor(model: string): string | null;
  /** `model` matters where a level's name depends on the model (Bubble's on/off models). */
  effortLabel(effort: string, model: string): string;
  /** What the composer chip shows after the model name when it is not the label; null shows nothing. */
  effortChip?(effort: string, model: string): string | null;
  fastFor(model: string): boolean;
  /** Display name for a model that isn't in `models` (a session's own model). */
  labelFor?(model: string): string;
  permissionModes: PermissionChoice[];
  defaultPermission: string;
  supportsPlan: boolean;
}

const visible = (options: ReadonlyArray<{ mode: string; label: string; tone?: "full-access" | "danger"; hidden?: boolean }>) =>
  options.filter((o) => !o.hidden).map(({ mode, label, tone }) => ({ mode, label, tone }));

export function catalogFor(provider: string, options?: RemoteAgentOptions): AgentCatalog {
  if (provider === "codex") {
    const config = options?.codex;
    const models = config?.availableModels ?? [];
    const meta = (name: string) => models.find((m) => m.name === name);
    const values = config ? buildCodexModelOptions({ ...config, availableModels: models } as unknown as CodexModelConfig) : [];
    const defaultModel = config?.defaultModel ?? models.find((m) => m.isDefault)?.name ?? values[0] ?? "";
    return {
      provider,
      models: values.map((name) => ({ value: name, label: formatCodexModelLabel(name, meta(name)?.label) })),
      labelFor: (name) => formatCodexModelLabel(name, meta(name)?.label),
      defaultModel,
      // Codex tiers keep the catalog's own order, as on the desktop.
      effortsFor: (model) => (meta(model)?.supportedReasoningLevels ?? []).map((l) => l.effort).filter(Boolean),
      defaultEffortFor: (model) => meta(model)?.defaultReasoningEffort ?? config?.defaultReasoningEffort ?? null,
      effortLabel: (e) => formatCodexReasoningEffortLabel(e),
      fastFor: (model) => meta(model)?.supportsFastMode === true,
      permissionModes: visible(CODEX_PERMISSION_MODE_OPTIONS),
      defaultPermission: "defaultPermissions",
      supportsPlan: true,
    };
  }
  if (provider === "devin") {
    // Models and thinking levels come from Devin's ACP session on the Mac.
    const config = options?.devin;
    const models = config?.availableModels ?? [];
    const levels = (model: string) => config?.thoughtLevels[model || config.defaultModel || ""];
    const labels = new Map<string, string>();
    for (const entry of Object.values(config?.thoughtLevels ?? {}))
      for (const level of entry.levels) labels.set(level.id, level.label);
    return {
      provider,
      models: [
        { value: "", label: "Default", description: "Do not override the default model" },
        ...models.map((m) => ({ value: m.id, label: m.label || m.id })),
      ],
      defaultModel: "",
      effortsFor: (model) => (levels(model)?.levels ?? []).map((l) => l.id),
      defaultEffortFor: (model) => levels(model)?.defaultLevel ?? null,
      effortLabel: (e) => labels.get(e) ?? e.charAt(0).toUpperCase() + e.slice(1),
      fastFor: () => false,
      // Plan is one of Devin's modes, listed in this menu instead of a toggle.
      permissionModes: visible(DEVIN_PERMISSION_MODE_OPTIONS),
      defaultPermission: "accept-edits",
      supportsPlan: false,
    };
  }
  if (provider === "mimo") {
    // Models come from `mimo models` on the Mac; reasoning levels are each
    // model's variants, and no level means MiMo's own default.
    const config = options?.mimo;
    const models = config?.availableModels ?? [];
    const meta = (model: string) => models.find((m) => m.id === (model || config?.defaultModel || ""));
    return {
      provider,
      models: [
        { value: "", label: "Default", description: "Do not override the default model" },
        ...models.map((m) => ({ value: m.id, label: m.label || m.id })),
      ],
      defaultModel: "",
      effortsFor: (model) => meta(model)?.reasoningEfforts ?? [],
      defaultEffortFor: () => null,
      effortLabel: formatMimoReasoningEffortLabel,
      fastFor: () => false,
      // Plan is one of MiMo's agents, listed in this menu instead of a toggle.
      permissionModes: visible(MIMO_PERMISSION_MODE_OPTIONS),
      defaultPermission: "ask",
      supportsPlan: false,
    };
  }
  if (provider === "minimax") {
    // Models and thinking efforts come from MiniMax Code's ACP session on the Mac.
    const config = options?.minimax;
    const models = config?.availableModels ?? [];
    const efforts = (model: string) => config?.thoughtLevels[model || config.defaultModel || ""];
    const labels = new Map<string, string>();
    for (const entry of Object.values(config?.thoughtLevels ?? {}))
      for (const level of entry.levels) labels.set(level.id, level.label);
    return {
      provider,
      models: [
        { value: "", label: "Default", description: "Do not override the default model" },
        ...models.map((m) => ({ value: m.id, label: m.label || m.id })),
      ],
      defaultModel: "",
      effortsFor: (model) => (efforts(model)?.levels ?? []).map((l) => l.id),
      defaultEffortFor: (model) => efforts(model)?.defaultLevel ?? null,
      effortLabel: (e) => labels.get(e) ?? e.charAt(0).toUpperCase() + e.slice(1),
      fastFor: () => false,
      // Plan is one of MiniMax Code's modes, listed in this menu instead of a toggle.
      permissionModes: visible(MINIMAX_PERMISSION_MODE_OPTIONS),
      defaultPermission: "default",
      supportsPlan: false,
    };
  }
  if (provider === "antigravity") {
    // Models, thinking levels and modes come from agy's ACP session on the Mac; Full Access is
    // Aegis's own, offered when that agy can be started with its skip-permissions option.
    const config = options?.antigravity;
    const models = config?.availableModels ?? [];
    const levels = (model: string) => config?.thoughtLevels[model || config.defaultModel || ""];
    const labels = new Map<string, string>();
    for (const entry of Object.values(config?.thoughtLevels ?? {}))
      for (const level of entry.levels) labels.set(level.id, level.label);
    const modes: PermissionChoice[] = (config?.modes ?? []).map((mode) => ({ mode: mode.id, label: mode.label }));
    if (config?.fullAccess) modes.push({ mode: ANTIGRAVITY_FULL_ACCESS_MODE, label: "Full Access", tone: "full-access" });
    return {
      provider,
      models: [
        { value: "", label: "Default", description: "Do not override the default model" },
        ...models.map((m) => ({ value: m.id, label: m.label || m.id })),
      ],
      defaultModel: "",
      effortsFor: (model) => (levels(model)?.levels ?? []).map((l) => l.id),
      defaultEffortFor: (model) => levels(model)?.defaultLevel ?? null,
      effortLabel: (e) => labels.get(e) ?? e.charAt(0).toUpperCase() + e.slice(1),
      fastFor: () => false,
      // Plan is one of agy's modes, listed in this menu instead of a toggle.
      permissionModes: modes.length ? modes : [{ mode: ANTIGRAVITY_DEFAULT_MODE, label: "Default" }],
      defaultPermission: config?.defaultMode ?? ANTIGRAVITY_DEFAULT_MODE,
      supportsPlan: false,
    };
  }
  if (provider === "bubble") {
    const config = options?.bubble;
    const models = (config?.availableModels.length ? config.availableModels : (config?.options ?? []).map((name) => ({ name, label: name, provider: null, enabled: true, isDefault: config?.defaultModel === name }))).filter((m) => m.enabled !== false);
    const meta = (name: string) => config?.availableModels.find((m) => m.name === name);
    return {
      provider,
      models: models.map((m) => ({
        value: m.name,
        label: m.label || m.name,
        description: m.isDefault ? "Configured default" : m.provider || undefined,
      })),
      defaultModel: config?.defaultModel ?? models.find((m) => m.isDefault)?.name ?? models[0]?.name ?? "",
      // Thinking levels come only from the catalog; no invented fallback.
      effortsFor: (model) => orderedEfforts(meta(model)?.reasoningLevels ?? []),
      defaultEffortFor: (model) => meta(model)?.defaultReasoningLevel ?? null,
      // On a model that only switches thinking, "medium" is the on state.
      effortLabel: (e, model) => formatBubbleThinkingLevelLabel(e, meta(model)?.reasoningLevels),
      effortChip: (e, model) => bubbleThinkingChipLabel(e, meta(model)?.reasoningLevels),
      fastFor: () => false,
      permissionModes: visible(BUBBLE_PERMISSION_MODE_OPTIONS),
      defaultPermission: "default",
      supportsPlan: true,
    };
  }
  // Claude: Default, then official models.
  const config = options?.claude;
  const official = config
    ? Array.from(
        new Set(
          buildClaudeModelOptions(config)
            .map((v) => canonicalizeClaudeModel(v))
            .filter((v): v is string => Boolean(v))
            .filter((v) => isOfficialClaudeModel(v)),
        ),
      )
    : [];
  return {
    provider: "claude",
    models: [
      { value: "", label: "Default", description: "Do not override the default model" },
      ...official.map((v) => ({ value: v, label: formatClaudeModelLabel(v, config?.listed) })),
    ],
    defaultModel: "",
    effortsFor: () => [...CLAUDE_REASONING_EFFORT_OPTIONS],
    defaultEffortFor: () => null,
    labelFor: (model) => formatClaudeModelLabel(model, config?.listed),
    effortLabel: (e) => CLAUDE_REASONING_EFFORT_LABELS[e as keyof typeof CLAUDE_REASONING_EFFORT_LABELS] ?? e,
    fastFor: () => false,
    permissionModes: visible(CLAUDE_PERMISSION_MODE_OPTIONS),
    defaultPermission: "default",
    supportsPlan: true,
  };
}

/** Effective settings with defaults filled in, for labels and requests. */
export function resolveSettings(catalog: AgentCatalog, settings: RemoteTaskSettings) {
  const model = settings.model ?? catalog.defaultModel;
  const modelChoice = catalog.models.find((m) => m.value === model);
  const efforts = catalog.effortsFor(model);
  const effort = settings.effort && efforts.includes(settings.effort) ? settings.effort : catalog.defaultEffortFor(model);
  const permissionMode = catalog.permissionModes.some((p) => p.mode === settings.permissionMode)
    ? settings.permissionMode!
    : catalog.defaultPermission;
  return {
    model,
    modelLabel: modelChoice?.label ?? (model || "Default"),
    efforts,
    effort,
    effortLabel: effort ? catalog.effortLabel(effort, model) : null,
    effortChip: effort ? (catalog.effortChip ?? catalog.effortLabel)(effort, model) : null,
    fastAvailable: catalog.fastFor(model),
    fast: catalog.fastFor(model) && settings.fast === true,
    permissionMode,
    permission: catalog.permissionModes.find((p) => p.mode === permissionMode),
    plan: catalog.supportsPlan && settings.plan === true,
  };
}

/** Request payload: only fields the user set, so the Mac keeps its defaults otherwise. */
export function toRequestSettings(catalog: AgentCatalog, settings: RemoteTaskSettings): RemoteTaskSettings {
  const r = resolveSettings(catalog, settings);
  return {
    ...(r.model ? { model: r.model } : {}),
    ...(settings.effort && r.effort ? { effort: r.effort } : {}),
    ...(r.fastAvailable ? { fast: r.fast } : {}),
    permissionMode: r.permissionMode,
    plan: r.plan,
  };
}
