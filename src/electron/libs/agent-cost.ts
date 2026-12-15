import type { AgentProvider, ProviderCostDetails, Usage, UsageCostByType } from '../../shared/types';
import { estimateCodexUsageCost, estimateCodexUsageCostParts, getCodexPriceEntry } from './codex-pricing';
import { estimateDeepseekUsageCost, getDeepseekPrice } from './deepseek-pricing';
import { minimaxModelName } from '../../shared/minimax-model';

export const validUsd = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function emptyCostDetails(): ProviderCostDetails {
  return { reportedUsd: 0, estimatedUsd: 0, reportedCount: 0, estimatedCount: 0, unpricedCount: 0 };
}

/** Public API rates. Subscription aliases below use explicit estimate proxies.
 * USD / million, verified 2026-09-20:
 * https://docs.z.ai/guides/overview/pricing
 * https://docs.x.ai/developers/models (default US region, excluding tool fees)
 * https://platform.kimi.ai/docs/pricing/chat (international API equivalent;
 * the K3 series verified 2026-11-13). K3-series cache writes are billed by
 * TTL: 5 minutes at the input rate, 1 hour at twice it.
 */
const API_PRICES: Record<string, [number, number, number]> = {
  'glm-5.3': [1.4, 0.26, 4.4],
  'glm-5.3-flash': [0.15, 0.03, 0.5],
  'glm-5.3-flashx': [0.37, 0.075, 1.25],
  'glm-5.2': [1.4, 0.26, 4.4],
  'glm-5.1': [1.4, 0.26, 4.4],
  'glm-5': [1, 0.2, 3.2],
  // https://docs.x.ai/developers/models/grok-4.7 (US standard, 2026-12-15)
  'grok-4.7': [2, 0.5, 6],
  'grok-4.7-latest': [2, 0.5, 6],
  'grok-4.6': [2, 0.5, 6],
  'grok-4.5': [2, 0.3, 6],
  'kimi-k3.1-pro': [2, 0.2, 10],
  'kimi-k3.1-pro-highspeed': [4, 0.2, 20],
  'kimi-k3': [3, 0.3, 15],
  'kimi-k2.7-code': [0.95, 0.19, 4],
  'kimi-k2.7-code-highspeed': [1.9, 0.38, 8],
  'kimi-k2.6': [0.95, 0.16, 4],
};

/** Current API equivalents for Kimi's rolling subscription aliases, not a
 * claim about the historical backend behind them. A subscription name that
 * is the API id without its `kimi-` prefix (k3, k3.1-pro) needs no entry: see
 * kimiApiModelId. Keep unknown names unknown. */
const KIMI_ESTIMATE_MODELS: Record<string, string> = {
  'kimi-for-coding': 'kimi-k3',
  'kimi-for-coding-highspeed': 'kimi-k2.7-code-highspeed',
};

/** The API model a Kimi Code model name is priced as. */
function kimiApiModelId(name: string): string {
  return KIMI_ESTIMATE_MODELS[name] || (API_PRICES[`kimi-${name}`] ? `kimi-${name}` : name);
}

/** K3-series models bill cache writes by TTL; earlier ones bill them as input. */
const kimiWritesByTtl = (id: string) => id.startsWith('kimi-k3');

/** USD / million [input, cache read, output], verified 2026-11-13:
 * https://platform.claude.com/docs/en/about-claude/pricing
 * Cache writes are 1.25x the input rate for 5 minutes and 2x for an hour, on
 * every model. Models from 4.6 on bill the whole 1M context at these rates. */
const CLAUDE_PRICES: Record<string, [number, number, number]> = {
  'claude-fable-5-2': [8, 0.2, 40], 'claude-mythos-5-2': [8, 0.2, 40],
  'claude-fable-5-1': [10, 0.25, 50], 'claude-mythos-5-1': [10, 0.25, 50],
  'claude-fable-5': [10, 1, 50], 'claude-mythos-5': [10, 1, 50],
  'claude-opus-5-5': [4, 0.2, 20],
  'claude-opus-5': [5, 0.5, 25], 'claude-opus-4-8': [5, 0.5, 25],
  'claude-opus-4-7': [5, 0.5, 25], 'claude-opus-4-6': [5, 0.5, 25],
  'claude-opus-4-5': [5, 0.5, 25],
  'claude-sonnet-5-5': [2, 0.1, 10], 'claude-sonnet-5': [2, 0.2, 10],
  'claude-sonnet-4-6': [3, 0.3, 15], 'claude-sonnet-4-5': [3, 0.3, 15],
  'claude-haiku-5-5': [0.1, 0.01, 0.5], 'claude-haiku-4-5': [1, 0.1, 5],
};

/** Models priced by one request's prompt length (all input, cache reads and
 * writes included): past the boundary every rate is the higher one. */
const CLAUDE_LONG_PROMPT: Record<string, { tokens: number; rates: [number, number, number] }> = {
  'claude-haiku-5-5': { tokens: 100_000, rates: [0.5, 0.05, 2.5] },
};

/** MiniMax pay-as-you-go text rates, USD / million [input, cache read, output],
 * standard service tier, verified 2026-10-20:
 * https://platform.minimax.io/docs/pricing/overview
 * Mainland rates (https://platform.minimaxi.com/docs/pricing/overview) are the
 * same list in CNY at 7x. Thinking and non-thinking bill alike; no cache-write
 * tier is listed, so written tokens bill as input. M3 doubles every rate once
 * a request's input (cache hits included) exceeds 512K tokens. M4 (added
 * 2026-12-06 from the same page) lists one flat rate. */
const MINIMAX_PRICES: Record<string, { rates: [number, number, number]; longContext?: [number, number, number] }> = {
  'minimax-m4': { rates: [0.8, 0.05, 3.1] },
  'minimax-m3': { rates: [0.3, 0.06, 1.2], longContext: [0.6, 0.12, 2.4] },
  'minimax-m3.1-flash': { rates: [0.15, 0.015, 0.6] },
};
const MINIMAX_LONG_CONTEXT_TOKENS = 512_000;

/** Google Gemini Developer API standard paid-tier rates, USD / million
 * [input, cache read, output], verified 2026-11-29:
 * https://ai.google.dev/gemini-api/docs/pricing
 * Thinking tokens bill at the output rate; Gemini has no cache-write token
 * tier (explicit cache storage is hourly), so written tokens bill as input.
 * Gemini 4 and 3.8 Flash bill flat across their 1M context window; older Pro
 * models step up past 200K input tokens per request. */
interface GeminiPriceEntry {
  rates: [number, number, number];
  /** Introductory rates active before `endsAtMs` (UTC). */
  intro?: { endsAtMs: number; rates: [number, number, number] };
  /** Per-request long-context rates past `GEMINI_LONG_CONTEXT_TOKENS`. */
  longContext?: [number, number, number];
}
const GEMINI_LONG_CONTEXT_TOKENS = 200_000;
const GEMINI_4_CARBON_INTRO_END_MS = Date.UTC(2026, 11, 1); // 2026-12-01 00:00 UTC
const GEMINI_38_FLASH_INTRO_END_MS = Date.UTC(2027, 0, 1);  // 2027-01-01 00:00 UTC
const GEMINI_PRICES: Record<string, GeminiPriceEntry> = {
  'gemini-4-neon': { rates: [3, 0.15, 15] },
  'gemini-4-hydrogen': { rates: [1.5, 0.075, 7.5] },
  'gemini-4-carbon': {
    rates: [4, 0.2, 20],
    intro: { endsAtMs: GEMINI_4_CARBON_INTRO_END_MS, rates: [2, 0.1, 10] },
  },
  'gemini-4-argon': {
    rates: [4, 0.2, 20],
    intro: { endsAtMs: GEMINI_4_CARBON_INTRO_END_MS, rates: [2, 0.1, 10] },
  },
  'gemini-3.8-flash': {
    rates: [1.5, 0.15, 7.5],
    intro: { endsAtMs: GEMINI_38_FLASH_INTRO_END_MS, rates: [0.75, 0.075, 3.75] },
  },
  'gemini-3.1-pro': { rates: [2, 0.2, 12], longContext: [4, 0.4, 18] },
  'gemini-3.1-pro-preview': { rates: [2, 0.2, 12], longContext: [4, 0.4, 18] },
  'gemini-2.5-pro': { rates: [1.25, 0.125, 10], longContext: [2.5, 0.25, 15] },
  'gemini-2.5-flash': { rates: [0.3, 0.03, 2.5] },
};

function geminiPriceFor(id: string, atMs: number): { rates: [number, number, number]; longContext?: [number, number, number] } | null {
  const entry = GEMINI_PRICES[id];
  if (!entry) return null;
  const rates = entry.intro && Number.isFinite(atMs) && atMs < entry.intro.endsAtMs ? entry.intro.rates : entry.rates;
  return { rates, longContext: entry.longContext };
}

const count = (n: unknown) => validUsd(n) ? n : 0;

// Devin names a model by id with a thinking level on the end and dashes for
// the dots of a version: `claude-opus-5-5-medium`, `gpt-6-1-sol-high`.
const DEVIN_LEVEL_SUFFIX = /-(?:minimal|low|medium|high|xhigh)$/;
const devinApiModelId = (id: string) => id.replace(DEVIN_LEVEL_SUFFIX, '').replace(/(\d)-(\d)/g, '$1.$2');

/**
 * The id a model is priced under: the bare model name, with Kimi's
 * subscription names and Devin's ids mapped to API ones.
 */
function pricedModelId(provider: AgentProvider, model: string): string {
  const qualifiedModel = model.trim().toLowerCase();
  // MiniMax Code records its select value: `m:<provider>:<model>:v:<variant>`
  // up to mcode 0.8.2, `<provider>/<model>[#<variant>]` from 0.8.3.
  const mcodeModel = /^m:[^:]+:([^:]+):[uv]\b/.exec(qualifiedModel)?.[1];
  const mcodePath = !mcodeModel && provider === 'minimax' ? minimaxModelName(qualifiedModel) : null;
  const rawId = mcodeModel ? decodeURIComponent(mcodeModel) : (mcodePath ?? qualifiedModel).split(/[/:]/).pop() || '';
  const kimiModel = provider === 'kimi' || /^(kimi-code|kimi-for-coding|moonshot(?:-cn|-ai)?)[/:]/.test(qualifiedModel);
  if (provider === 'devin') return devinApiModelId(rawId);
  return kimiModel ? kimiApiModelId(rawId) : rawId;
}

/** Tokens or dollars by what was billed: uncached input, cache reads, cache writes and output. */
export interface UsageTypeParts { input: number; cacheRead: number; cacheWrite: number; output: number }

// grok-build xai-grok-sampling-types::TokenUsage and xai-chat-state::UsageTotals.
// Older Aegis ACP results have a distinctive synthetic total that added all
// five fields. Claude-compatible history has no such reliable provenance.
export function nativeGrokUsage(usage: Usage): boolean {
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  const cached = count(usage.cache_read_input_tokens) + count(usage.cache_creation_input_tokens);
  const reasoning = count(usage.reasoning_output_tokens);
  if (cached > input || reasoning > output) return false;
  return usage.grokPromptIncludesCache === true || (
    validUsd(usage.reasoning_output_tokens) && validUsd(usage.cache_creation_input_tokens) &&
    validUsd(usage.cache_read_input_tokens) && usage.total_tokens === input + output + cached + reasoning
  );
}

/** A usage record's tokens by type, with uncached input apart from the cache buckets. */
export function usageTokenParts(provider: AgentProvider, usage: Usage | null | undefined): UsageTypeParts {
  const cacheRead = count(usage?.cache_read_input_tokens);
  const cacheWrite = count(usage?.cache_creation_input_tokens);
  // Bubble SDK promptTokens and Devin's inputTokens include cached input;
  // Pi/Claude/OpenCode/Kimi/Antigravity expose uncached input and cache buckets separately.
  const includesCache = provider === 'bubble' || provider === 'codex' || provider === 'devin'
    || (provider === 'grok' && !!usage && nativeGrokUsage(usage));
  return {
    input: Math.max(0, count(usage?.input_tokens) - (includesCache ? cacheRead + cacheWrite : 0)),
    cacheRead,
    cacheWrite,
    output: count(usage?.output_tokens),
  };
}

export function estimateAgentApiCost(
  provider: AgentProvider, model: string, usage: Usage | null | undefined,
  atMs = Date.now(), perRequest = false,
): number | null {
  if (!usage) return null;
  const id = pricedModelId(provider, model);
  const { input, cacheRead: read, cacheWrite: write, output } = usageTokenParts(provider, usage);
  if (provider === 'grok' && (read > 0 || write > 0) && !nativeGrokUsage(usage)) return null;
  const allInput = input + read + write;
  // A known model's explicitly reported zero usage contributes zero; context
  // occupancy alone still cannot be used as billable usage.
  if (allInput + output === 0 && (count(usage.total_tokens) > 0
    || !validUsd(usage.input_tokens) || !validUsd(usage.output_tokens))) return null;
  const claudeId = id.replace(/-\d{8}$/, '').replaceAll('.', '-');
  const longPrompt = CLAUDE_LONG_PROMPT[claudeId];
  const pastLongPrompt = longPrompt !== undefined && allInput > longPrompt.tokens;
  // A turn total cannot tell whether one request crossed the boundary.
  if (pastLongPrompt && !perRequest) return null;
  const claude = pastLongPrompt ? longPrompt.rates : CLAUDE_PRICES[claudeId];
  if (claude) {
    // Older Sonnet 4.5 has per-request long-context pricing; aggregated
    // records above its boundary cannot be reconstructed safely.
    if (claudeId.startsWith('claude-sonnet-4-5') && allInput > 200_000) return null;
    const cache = usage.cache_creation;
    const hour = Math.min(write, count(cache?.ephemeral_1h_input_tokens));
    // Devin's API equivalent uses the lower 5m rate when it omits TTL.
    // Keep this pricing assumption out of the observed token fields.
    if (write > 0 && !cache && provider !== 'devin') return null;
    return (input * claude[0] + read * claude[1] + (write - hour) * claude[0] * 1.25
      + hour * claude[0] * 2 + output * claude[2]) / 1_000_000;
  }
  const openai = getCodexPriceEntry(id);
  if (openai) {
    // A turn aggregate cannot tell whether any individual request crossed
    // the long-context boundary. Never apply a per-request premium to it.
    if (!perRequest && openai.longContext && allInput > 272_000) return null;
    return estimateCodexUsageCost(id, { inputTokens: allInput, cachedInputTokens: read,
      cacheWriteInputTokens: write, outputTokens: output });
  }
  const deepseek = estimateDeepseekUsageCost(id,
    { inputTokens: input, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write }, atMs);
  if (deepseek !== null) return deepseek;
  const minimax = MINIMAX_PRICES[id];
  if (minimax) {
    const long = allInput > MINIMAX_LONG_CONTEXT_TOKENS;
    // A turn aggregate cannot tell whether one request crossed the boundary.
    if (long && minimax.longContext && !perRequest) return null;
    const rates = long && minimax.longContext ? minimax.longContext : minimax.rates;
    return ((input + write) * rates[0] + read * rates[1] + output * rates[2]) / 1_000_000;
  }
  const gemini = geminiPriceFor(id, atMs);
  if (gemini) {
    const long = allInput > GEMINI_LONG_CONTEXT_TOKENS;
    // A turn aggregate cannot tell whether one request crossed the boundary.
    if (long && gemini.longContext && !perRequest) return null;
    const rates = long && gemini.longContext ? gemini.longContext : gemini.rates;
    return ((input + write) * rates[0] + read * rates[1] + output * rates[2]) / 1_000_000;
  }
  const price = API_PRICES[id];
  if (price && kimiWritesByTtl(id)) {
    const cache = usage.cache_creation;
    // Estimate unspecified TTL at the official API default of 5 minutes.
    const hour = Math.min(write, count(cache?.ephemeral_1h_input_tokens));
    return (input * price[0] + read * price[1] + (write - hour) * price[0] + hour * price[0] * 2 + output * price[2]) / 1_000_000;
  }
  if (!price) return null;
  const grok = id.startsWith('grok-');
  // An aggregate cannot establish which calls incurred long-context prices.
  if (grok && !perRequest && allInput >= 200_000) return null;
  const multiplier = grok && allInput >= 200_000 ? 2 : 1;
  // These APIs have no separate cache-write token tier: newly written
  // tokens are ordinary cache-miss input (cache storage is not a token fee).
  return ((input + write) * price[0] + read * price[1] + output * price[2]) * multiplier / 1_000_000;
}

/** Anthropic's rate structure, relative to a model's input rate: cache reads
 * 0.1x, 5-minute cache writes 1.25x (1-hour 2x), output 5x. Splits the cost of
 * a Claude model that is not in the price list yet. */
const CLAUDE_RATE_SHAPE: [number, number, number] = [1, 0.1, 5];

/**
 * What each type of token would cost at list prices, for splitting an amount
 * by type. Only the proportions are used, so it answers where
 * estimateAgentApiCost refuses to name a price (an unknown cache TTL, a turn
 * past a long-context boundary). Null when the model has no listed rates.
 */
export function apiCostWeights(
  provider: AgentProvider, model: string, usage: Usage | null | undefined, atMs = Date.now(),
): UsageTypeParts | null {
  if (!usage) return null;
  const id = pricedModelId(provider, model);
  const { input, cacheRead, cacheWrite, output } = usageTokenParts(provider, usage);
  if (provider === 'grok' && (cacheRead || cacheWrite) && !nativeGrokUsage(usage)) return null;
  const at = (inputRate: number, readRate: number, writeRate: number, outputRate: number): UsageTypeParts => ({
    input: input * inputRate / 1_000_000,
    cacheRead: cacheRead * readRate / 1_000_000,
    cacheWrite: cacheWrite * writeRate / 1_000_000,
    output: output * outputRate / 1_000_000,
  });
  const hourWrites = Math.min(cacheWrite,
    count(usage.cache_creation?.ephemeral_1h_input_tokens));
  // A cache-write rate that blends the 5-minute and 1-hour tiers this record used.
  const tiered = (short: number, hour: number) =>
    cacheWrite > 0 ? ((cacheWrite - hourWrites) * short + hourWrites * hour) / cacheWrite : short;
  const claudeId = id.replace(/-\d{8}$/, '').replaceAll('.', '-');
  const claude = CLAUDE_PRICES[claudeId] ?? (claudeId.startsWith('claude-') ? CLAUDE_RATE_SHAPE : undefined);
  if (claude) return at(claude[0], claude[1], tiered(claude[0] * 1.25, claude[0] * 2), claude[2]);
  if (getCodexPriceEntry(id)) {
    return estimateCodexUsageCostParts(id, { inputTokens: input + cacheRead + cacheWrite,
      cachedInputTokens: cacheRead, cacheWriteInputTokens: cacheWrite, outputTokens: output });
  }
  const deepseek = getDeepseekPrice(id, atMs);
  if (deepseek) {
    return at(deepseek.cacheMissInputUsdPerMillion, deepseek.cacheHitInputUsdPerMillion,
      deepseek.cacheMissInputUsdPerMillion, deepseek.outputUsdPerMillion);
  }
  const minimax = MINIMAX_PRICES[id];
  if (minimax) return at(minimax.rates[0], minimax.rates[1], minimax.rates[0], minimax.rates[2]);
  const gemini = geminiPriceFor(id, atMs);
  if (gemini) return at(gemini.rates[0], gemini.rates[1], gemini.rates[0], gemini.rates[2]);
  const price = API_PRICES[id];
  if (!price) return null;
  return at(price[0], price[1], kimiWritesByTtl(id) ? tiered(price[0], price[0] * 2) : price[0], price[2]);
}

export function emptyCostByType(): UsageCostByType {
  return {
    inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0,
    inputCostUsd: 0, cacheReadCostUsd: 0, cacheWriteCostUsd: 0, outputCostUsd: 0,
    unsplitCostUsd: 0,
  };
}

/** Count a record's tokens by type and share its cost out in the weights' proportions. */
export function addCostByType(
  target: UsageCostByType, tokens: UsageTypeParts, usd: number, weights: UsageTypeParts | null,
): void {
  target.inputTokens += tokens.input;
  target.cacheReadTokens += tokens.cacheRead;
  target.cacheWriteTokens += tokens.cacheWrite;
  target.outputTokens += tokens.output;
  if (!(usd > 0)) return;
  const sum = weights ? weights.input + weights.cacheRead + weights.cacheWrite + weights.output : 0;
  if (!weights || !(sum > 0)) {
    target.unsplitCostUsd += usd;
    return;
  }
  target.inputCostUsd += usd * weights.input / sum;
  target.cacheReadCostUsd += usd * weights.cacheRead / sum;
  target.cacheWriteCostUsd += usd * weights.cacheWrite / sum;
  target.outputCostUsd += usd * weights.output / sum;
}

/** Resolve each request before summing: preserve returned zero and never
 * replace a partially reported turn with an estimate of the entire turn. */
export function addAgentCost(
  details: ProviderCostDetails, provider: AgentProvider, model: string,
  usage: Usage | null | undefined, reportedUsd: unknown, atMs = Date.now(), perRequest = true, reportedEstimate = false,
): void {
  if (validUsd(reportedUsd)) {
    if (reportedEstimate) {
      details.estimatedUsd += reportedUsd;
      details.estimatedCount++;
      return;
    }
    details.reportedUsd += reportedUsd;
    details.reportedCount += 1;
    return;
  }
  const estimate = estimateAgentApiCost(provider, model, usage, atMs, perRequest);
  if (estimate === null) {
    details.unpricedCount++;
    const parts = usageTokenParts(provider, usage);
    const tokens = parts.input + parts.cacheRead + parts.cacheWrite + parts.output;
    details.unpricedTokens = (details.unpricedTokens ?? 0) + tokens;
  } else { details.estimatedUsd += estimate; details.estimatedCount += 1; }
}

export function costFields(details: ProviderCostDetails) {
  const snapshot = { ...details };
  if (!(snapshot.reportedCount + snapshot.estimatedCount + snapshot.unpricedCount)) snapshot.unpricedCount = 1;
  return {
    total_cost_usd: details.reportedUsd + details.estimatedUsd,
    costSource: details.unpricedCount || !(details.reportedCount + details.estimatedCount)
      ? 'unavailable' as const : details.estimatedCount ? 'estimated' as const : 'reported' as const,
    costDetails: snapshot,
  };
}
