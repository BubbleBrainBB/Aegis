import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  parseDevinPlanUsageCache,
  parseDevinPlanUsagePayload,
  readDevinPlanUsageFromCache,
} from '../../src/electron/libs/devin-plan-usage';
import { parseDevinQuotaIdentity } from '../../src/electron/libs/devin-cli';
import { currentDevinPlanUsage } from '../../src/shared/devin-plan-usage';

const account = { userId: 'user-a', teamId: 'team-1' };

function varint(value: number): Buffer {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 128) + 128);
    rest = Math.floor(rest / 128);
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}

function varintField(number: number, value: number): Buffer {
  return Buffer.concat([varint(number << 3), varint(value)]);
}

function bytesField(number: number, value: Buffer | string): Buffer {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return Buffer.concat([varint((number << 3) | 2), varint(bytes.length), bytes]);
}

function payload(options: { tier?: string; daily?: number; weekly?: number; dailyReset?: number; weeklyReset?: number }, owner: { userId: string; teamId: string | null } = account): Buffer {
  const planInfo = Buffer.concat([varintField(1, 1), bytesField(2, options.tier ?? 'Pro')]);
  const parts = [bytesField(1, planInfo)];
  if (options.daily !== undefined) parts.push(varintField(14, options.daily));
  if (options.weekly !== undefined) parts.push(varintField(15, options.weekly));
  if (options.dailyReset !== undefined) parts.push(varintField(17, options.dailyReset));
  if (options.weeklyReset !== undefined) parts.push(varintField(18, options.weeklyReset));
  return Buffer.concat([
    bytesField(36, owner.userId),
    ...(owner.teamId ? [bytesField(5, owner.teamId)] : []),
    bytesField(13, Buffer.concat(parts)),
  ]);
}

function cache(rawPayload: Buffer, fetchedAtSecs: number): string {
  return JSON.stringify({
    version: 1,
    identity_digest: 'test-account',
    fetched_at_secs: fetchedAtSecs,
    payload: rawPayload.toString('base64'),
  });
}

const fetchedAt = 1_800_000_000_000;
const report = parseDevinPlanUsagePayload(payload({
  tier: 'Pro',
  daily: 80,
  weekly: 45,
  dailyReset: 1_800_000_100,
  weeklyReset: 1_800_000_200,
}), fetchedAt, account);
assert.deepEqual(report, {
  source: 'devin-cli-cache',
  fetchedAt,
  subscriptionTier: 'Pro',
  daily: { remainingPercent: 80, resetsAt: 1_800_000_100_000 },
  weekly: { remainingPercent: 45, resetsAt: 1_800_000_200_000 },
});

const dailyOnly = parseDevinPlanUsagePayload(payload({ daily: 0, dailyReset: 1_800_000_100 }), fetchedAt, account);
assert.deepEqual(dailyOnly?.daily, { remainingPercent: 0, resetsAt: 1_800_000_100_000 }, 'an exhausted quota stays visible');
assert.deepEqual(dailyOnly?.weekly, { remainingPercent: null, resetsAt: null });
assert.equal(parseDevinPlanUsagePayload(payload({ daily: 101, weekly: -1 }), fetchedAt, account), null, 'invalid percentages fail closed');
assert.equal(parseDevinPlanUsagePayload(Buffer.from([0x0a, 0xff]), fetchedAt, account), null, 'truncated Protobuf fails closed');

const parsedCache = parseDevinPlanUsageCache(cache(payload({ tier: 'Max', daily: 70, weekly: 60 }), fetchedAt / 1000), account);
assert.equal(parsedCache?.subscriptionTier, 'Max');
assert.equal(parsedCache?.fetchedAt, fetchedAt);
assert.equal(parseDevinPlanUsageCache('{not json', account), null);
assert.equal(parseDevinPlanUsageCache(JSON.stringify({ version: 2, payload: '' }), account), null);

async function main() {
  const dir = await mkdtemp(path.join(tmpdir(), 'aegis-devin-usage-'));
  try {
    const read = (identity: typeof account | null, at = fetchedAt) =>
      readDevinPlanUsageFromCache(dir, async () => identity, () => at);
    const write = (index: number, body: Buffer, offset = 0) =>
      writeFile(path.join(dir, 'user_status.' + index.toString(16).padStart(16, '0') + '.bin'), cache(body, fetchedAt / 1000 + offset));

    assert.equal(await read(account), null);
    const other = { userId: 'user-b', teamId: account.teamId };
    await write(1, payload({ daily: 50, weekly: 30, dailyReset: fetchedAt / 1000 + 60, weeklyReset: fetchedAt / 1000 + 120 }));
    await write(2, payload({ daily: 90 }, other), 5);
    await write(3, payload({ daily: 99 }, { ...account, teamId: 'team-2' }), 10);
    await write(4, Buffer.from([0x0a, 0xff]), 20);
    assert.equal((await read(account))?.daily.remainingPercent, 50, 'newer caches for other users or teams are ignored');
    assert.equal((await read(other, fetchedAt + 5000))?.daily.remainingPercent, 90, 'switching accounts selects its own quota');
    assert.equal(await read(null), null, 'logout hides existing cache files');
    assert.equal(await read({ ...account, userId: 'unknown' }), null);
    assert.equal(await readDevinPlanUsageFromCache(dir, async () => { throw Error('Offline'); }), null);

    const afterReset = await read(account, fetchedAt + 60_000);
    assert.equal(afterReset?.daily.remainingPercent, null);
    assert.equal(afterReset?.weekly.remainingPercent, 30, 'daily reset leaves weekly quota intact');
    assert.equal(await read(account, fetchedAt + 120_000), null);
    assert.equal(currentDevinPlanUsage(parsedCache, fetchedAt + 86_400_000)?.weekly.remainingPercent, 60);
    assert.equal(currentDevinPlanUsage(parsedCache, fetchedAt + 86_400_000)?.daily.remainingPercent, null);
    assert.equal(currentDevinPlanUsage(parsedCache, fetchedAt + 7 * 86_400_000), null, 'undated windows cannot last indefinitely');
    const basic = 'Logged in (via Devin).\nUser:\n  User ID: user-a\nAccount:\n';
    assert.deepEqual(parseDevinQuotaIdentity(basic + '  Team ID: team-1\n'), account);
    assert.deepEqual(parseDevinQuotaIdentity(basic + '  Team ID:   \n  Enterprise: No'), { ...account, teamId: null });
    assert.equal(parseDevinQuotaIdentity(basic), null, 'unrecognized account status fails closed');
    assert.equal(parseDevinQuotaIdentity('Not logged in'), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  console.log('devin-plan-usage: all assertions passed');
}

void main();
