import { readFile, readdir, stat } from 'fs/promises';
import { homedir } from 'os';
import path from 'path';
import type { DevinPlanUsageReport, DevinPlanUsageWindow } from '../../shared/types';
import { getDevinQuotaIdentity, type DevinQuotaIdentity } from './devin-cli';
import { currentDevinPlanUsage } from '../../shared/devin-plan-usage';

const MAX_CACHE_BYTES = 8 * 1024 * 1024;

/** Share concurrent requests, then resolve the current account again on the next read. */
let inflight: Promise<DevinPlanUsageReport | null> | null = null;

export function getDevinPlanUsage(): Promise<DevinPlanUsageReport | null> {
  if (!inflight) {
    inflight = readDevinPlanUsageFromCache().finally(() => { inflight = null; });
  }
  return inflight;
}

export function devinPlanUsageCacheDir(): string {
  const cacheRoot = process.env.XDG_CACHE_HOME?.trim()
    || (process.platform === 'win32' ? process.env.LOCALAPPDATA?.trim() : '')
    || path.join(homedir(), '.cache');
  return path.join(cacheRoot, 'devin', 'cli');
}

/** The CLI's filename digest can change across logins. Match the account in UserStatus. */
export async function readDevinPlanUsageFromCache(
  cacheDir = devinPlanUsageCacheDir(),
  resolveIdentity = getDevinQuotaIdentity,
  now = Date.now,
): Promise<DevinPlanUsageReport | null> {
  try {
    const candidates = (await readdir(cacheDir)).filter((name) => /^user_status\..+\.bin$/.test(name));
    if (!candidates.length) return null;
    const identity = await resolveIdentity();
    if (!identity) return null;
    let newest: DevinPlanUsageReport | null = null;
    for (const name of candidates) {
      try {
        const filePath = path.join(cacheDir, name);
        const info = await stat(filePath);
        if (!info.isFile() || info.size <= 0 || info.size > MAX_CACHE_BYTES) continue;
        const report = parseDevinPlanUsageCache(await readFile(filePath, 'utf8'), identity);
        if (report && (!newest || report.fetchedAt > newest.fetchedAt)) newest = report;
      } catch {
        // The CLI can replace a file between listing and reading it.
      }
    }
    return currentDevinPlanUsage(newest, now());
  } catch {
    return null;
  }
}

/** Parse the JSON envelope stored in user_status.<identity>.bin. */
export function parseDevinPlanUsageCache(raw: string, identity: DevinQuotaIdentity): DevinPlanUsageReport | null {
  try {
    const envelope = asRecord(JSON.parse(raw));
    if (!envelope || envelope.version !== 1 || typeof envelope.payload !== 'string') return null;
    const fetchedAt = timestampMs(envelope.fetched_at_secs);
    if (fetchedAt === null) return null;
    const payload = Buffer.from(envelope.payload, 'base64');
    if (payload.length === 0) return null;
    return parseDevinPlanUsagePayload(payload, fetchedAt, identity);
  } catch {
    return null;
  }
}

/**
 * Decode the plan_status fields observed in Devin CLI 3000.15.14. Field
 * numbers are validated by shape so a schema change fails closed.
 */
export function parseDevinPlanUsagePayload(payload: Uint8Array, fetchedAt: number, identity: DevinQuotaIdentity): DevinPlanUsageReport | null {
  try {
    const root = readProtoFields(payload);
    if (textField(root, 36) !== identity.userId || textField(root, 5) !== identity.teamId) return null;
    const planBytes = bytesField(root, 13);
    if (!planBytes) return null;
    const plan = readProtoFields(planBytes);
    const daily = parseWindow(plan, 14, 17);
    const weekly = parseWindow(plan, 15, 18);
    if (daily.remainingPercent === null && weekly.remainingPercent === null) return null;

    const planInfoBytes = bytesField(plan, 1);
    const planInfo = planInfoBytes ? readProtoFields(planInfoBytes) : [];
    return {
      source: 'devin-cli-cache',
      fetchedAt,
      subscriptionTier: textField(planInfo, 2),
      daily,
      weekly,
    };
  } catch {
    return null;
  }
}

function parseWindow(fields: ProtoField[], percentField: number, resetField: number): DevinPlanUsageWindow {
  return {
    remainingPercent: percent(varintField(fields, percentField)),
    resetsAt: timestampMs(varintField(fields, resetField)),
  };
}

interface ProtoField {
  number: number;
  wireType: number;
  value: number | Uint8Array;
}

function readProtoFields(bytes: Uint8Array): ProtoField[] {
  const fields: ProtoField[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const tag = readVarint(bytes, offset);
    if (!tag) throw new Error('Invalid Protobuf tag');
    offset = tag.offset;
    const number = Math.floor(tag.value / 8);
    const wireType = tag.value % 8;
    if (number === 0) throw new Error('Invalid Protobuf field number');

    if (wireType === 0) {
      const value = readVarint(bytes, offset);
      if (!value) throw new Error('Invalid Protobuf varint');
      fields.push({ number, wireType, value: value.value });
      offset = value.offset;
      continue;
    }
    if (wireType === 1) {
      ensureBytes(bytes, offset, 8);
      fields.push({ number, wireType, value: bytes.subarray(offset, offset + 8) });
      offset += 8;
      continue;
    }
    if (wireType === 2) {
      const length = readVarint(bytes, offset);
      if (!length) throw new Error('Invalid Protobuf length');
      offset = length.offset;
      ensureBytes(bytes, offset, length.value);
      fields.push({ number, wireType, value: bytes.subarray(offset, offset + length.value) });
      offset += length.value;
      continue;
    }
    if (wireType === 5) {
      ensureBytes(bytes, offset, 4);
      fields.push({ number, wireType, value: bytes.subarray(offset, offset + 4) });
      offset += 4;
      continue;
    }
    throw new Error(`Unsupported Protobuf wire type ${wireType}`);
  }
  return fields;
}

function readVarint(bytes: Uint8Array, start: number): { value: number; offset: number } | null {
  let value = 0;
  let scale = 1;
  let offset = start;
  while (offset < bytes.length && offset - start < 10) {
    const byte = bytes[offset++];
    if (scale <= Number.MAX_SAFE_INTEGER) value += (byte & 0x7f) * scale;
    if ((byte & 0x80) === 0) return { value, offset };
    scale *= 128;
  }
  return null;
}

function ensureBytes(bytes: Uint8Array, offset: number, length: number): void {
  if (!Number.isSafeInteger(length) || length < 0 || offset < 0 || offset + length > bytes.length) {
    throw new Error('Truncated Protobuf field');
  }
}

function varintField(fields: ProtoField[], number: number): number | null {
  const field = fields.find((entry) => entry.number === number && entry.wireType === 0);
  return field && typeof field.value === 'number' ? field.value : null;
}

function bytesField(fields: ProtoField[], number: number): Uint8Array | null {
  const field = fields.find((entry) => entry.number === number && entry.wireType === 2);
  return field && field.value instanceof Uint8Array ? field.value : null;
}

function textField(fields: ProtoField[], number: number): string | null {
  const bytes = bytesField(fields, number);
  if (!bytes) return null;
  try {
    const value = new TextDecoder().decode(bytes).trim();
    return value || null;
  } catch {
    return null;
  }
}

function percent(value: number | null): number | null {
  return value === null || !Number.isFinite(value) || value < 0 || value > 100 ? null : Math.round(value);
}

/** Devin's cache uses Unix seconds; accept milliseconds defensively. */
function timestampMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const ms = value < 10_000_000_000 ? value * 1000 : value;
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
