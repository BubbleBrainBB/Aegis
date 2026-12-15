import { lstatSync, readFileSync, readdirSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import type { Usage } from '../../shared/types';

export interface KimiTurnRecord {
  start: number;
  at: number;
  model: string;
  usage: Usage;
}

// Kimi usageAgentModel.record emits one usage.record per contribution to
// currentTurn. The legacy wire also mirrors each sample on step.end. Require
// both, but sum only the records. A missing boundary, replay or model switch
// makes that turn unsuitable for replacing a single old Aegis zero result.
function sample(usage: Record<string, unknown> | undefined): number[] | undefined {
  if (!usage) return;
  const counts = [usage.inputOther, usage.output, usage.inputCacheRead ?? 0, usage.inputCacheCreation ?? 0];
  if (counts.every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) return counts as number[];
}

export function parseKimiTurnRecords(text: string): KimiTurnRecord[] {
  const records: KimiTurnRecord[] = [];
  let turn: KimiTurnRecord | undefined;
  const steps = new Set<string>();
  let pending: number[] | undefined;
  function finish() {
    if (turn?.model && !pending) records.push(turn);
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row.type === 'turn.prompt') {
        finish();
        steps.clear();
        pending = undefined;
        turn = Number.isSafeInteger(row.time) ? { start: row.time, at: row.time, model: '',
          usage: { input_tokens: 0, output_tokens: 0 } } : undefined;
      } else if (turn && row.type === 'context.append_loop_event' && row.event?.type === 'step.end') {
        const id = row.event.uuid;
        if (pending || typeof id !== 'string' || !id || steps.has(id)) {
          turn = undefined;
          continue;
        }
        steps.add(id);
        pending = sample(row.event.usage);
        if (!pending) turn = undefined;
      } else if (turn && row.type === 'usage.record' && row.usageScope === 'turn') {
        const counts = sample(row.usage);
        if (!counts || !pending || !counts.every((n, i) => n === pending?.[i]) ||
            !Number.isSafeInteger(row.time) || row.time < turn.at ||
            typeof row.model !== 'string' || !row.model.trim() || (turn.model && turn.model !== row.model)) {
          turn = undefined;
          continue;
        }
        pending = undefined;
        turn.at = row.time;
        turn.model = row.model;
        turn.usage.input_tokens += counts[0];
        turn.usage.output_tokens += counts[1];
        turn.usage.cache_read_input_tokens = (turn.usage.cache_read_input_tokens ?? 0) + counts[2];
        turn.usage.cache_creation_input_tokens = (turn.usage.cache_creation_input_tokens ?? 0) + counts[3];
      }
    } catch { turn = undefined; }
  }
  finish();
  return records;
}

// Look up an exact, uniquely owned native session. Multiple workspace
// copies are ambiguous. Limit synchronous reads to small legacy transcripts.
export function readKimiTurnRecords(sessionId: string, home = homedir()): KimiTurnRecord[] {
  if (!/^session_[a-zA-Z0-9_-]+$/.test(sessionId)) return [];
  const matches: string[] = [];
  for (const name of ['.kimi-code', '.kimi']) {
    const root = join(home, name, 'sessions');
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        let dir = join(root, entry.name);
        try {
          for (const part of [sessionId, 'agents', 'main']) {
            dir = join(dir, part);
            if (!lstatSync(dir).isDirectory()) throw new Error('Not a native session directory');
          }
          const file = join(dir, 'wire.jsonl');
          const stat = lstatSync(file);
          if (stat.isFile()) matches.push(file);
        } catch { /* This workspace has no such session. */ }
      }
    } catch { /* Optional CLI home. */ }
  }
  if (matches.length !== 1) return [];
  try {
    if (lstatSync(matches[0]).size > 8 * 1024 * 1024) return [];
    return parseKimiTurnRecords(readFileSync(matches[0], 'utf8'));
  } catch { return []; }
}
