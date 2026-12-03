import { useState } from 'react';
import { create } from 'zustand';
import { BOT_LIMITS, type BotInfo, type BotRoutineInfo, type BotRoutineSchedule } from '../../../shared/bots';
import { useBotStore } from '../../store/useBotStore';
import * as Dialog from '../ui/dialog';
import { BotAvatar } from './BotAvatar';

type Request = { id: number; bot: BotInfo; routine: BotRoutineInfo | null };

let nextId = 0;
const useRequest = create<{ request: Request | null }>(() => ({ request: null }));

/** Add a routine to a bot, or change one it has. */
export function openRoutineDialog(bot: BotInfo, routine: BotRoutineInfo | null = null): void {
  useRequest.setState({ request: { id: ++nextId, bot, routine } });
}

export function RoutineDialogHost() {
  const request = useRequest((state) => state.request);
  return request ? <RoutineDialog key={request.id} request={request} /> : null;
}

const close = () => useRequest.setState({ request: null });
const INPUT = 'w-full rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]';
const LABEL = 'text-[12px] font-medium text-[var(--text-secondary)]';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const INTERVALS = [
  { minutes: 30, label: '30 minutes' },
  { minutes: 60, label: 'hour' },
  { minutes: 120, label: '2 hours' },
  { minutes: 240, label: '4 hours' },
  { minutes: 720, label: '12 hours' },
];

type Kind = BotRoutineSchedule['kind'];

function RoutineDialog({ request }: { request: Request }) {
  const { bot, routine } = request;
  const before = routine?.schedule;
  const [name, setName] = useState(routine?.name ?? '');
  const [prompt, setPrompt] = useState(routine?.prompt ?? '');
  const [kind, setKind] = useState<Kind>(before?.kind ?? 'daily');
  const [time, setTime] = useState(before && before.kind !== 'interval' ? before.time : '09:00');
  const [day, setDay] = useState(before?.kind === 'weekly' ? before.day : 1);
  const [minutes, setMinutes] = useState(before?.kind === 'interval' ? before.minutes : 60);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const ready = Boolean(name.trim() && prompt.trim());

  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const schedule: BotRoutineSchedule = kind === 'daily' ? { kind, time } : kind === 'weekly' ? { kind, day, time } : { kind, minutes };
    try {
      const result = await useBotStore.getState().saveRoutine(bot.id, { name, prompt, schedule }, routine?.id);
      if (result.ok) close();
      else setError(result.error);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay data-environment-hub-layer className="fixed inset-0 z-[200] bg-black/25" />
        <Dialog.Content
          data-environment-hub-layer
          data-routine-dialog
          className="fixed left-1/2 top-1/2 z-[201] w-[440px] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-[18px] border border-[var(--popover-border)] bg-[var(--popover-bg)] p-6 shadow-[var(--popover-shadow-lg)] outline-none"
        >
          <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <div className="flex items-center gap-2.5">
              <BotAvatar shape={bot.avatarShape} color={bot.avatarColor} size={20} />
              <Dialog.Title className="text-[17px] font-semibold text-[var(--text-primary)]">{routine ? 'Edit routine' : `New routine for ${bot.name}`}</Dialog.Title>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>Name</span>
              <input
                autoFocus
                value={name}
                maxLength={BOT_LIMITS.routineName}
                placeholder="Morning check"
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault(); }}
                className={INPUT}
              />
            </label>
            <div className="flex flex-col gap-1.5">
              <span className={LABEL}>When</span>
              <div className="flex gap-2">
                <select aria-label="How often" value={kind} onChange={(event) => setKind(event.target.value as Kind)} className={`${INPUT} flex-1`}>
                  <option value="daily">Every day</option>
                  <option value="weekly">Every week</option>
                  <option value="interval">Every…</option>
                </select>
                {kind === 'weekly' ? (
                  <select aria-label="Day" value={day} onChange={(event) => setDay(Number(event.target.value))} className={`${INPUT} flex-1`}>
                    {DAYS.map((label, index) => <option key={label} value={index}>{label}</option>)}
                  </select>
                ) : null}
                {kind === 'interval' ? (
                  <select aria-label="Interval" value={minutes} onChange={(event) => setMinutes(Number(event.target.value))} className={`${INPUT} flex-1`}>
                    {INTERVALS.map((option) => <option key={option.minutes} value={option.minutes}>{option.label}</option>)}
                  </select>
                ) : (
                  <input aria-label="Time" type="time" required value={time} onChange={(event) => setTime(event.target.value)} className={`${INPUT} flex-1`} />
                )}
              </div>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>What to do</span>
              <textarea
                value={prompt}
                rows={3}
                maxLength={BOT_LIMITS.routinePrompt}
                placeholder="Look at open pull requests and CI on master. Tell me only what needs me."
                onChange={(event) => setPrompt(event.target.value)}
                className={`${INPUT} resize-none leading-5`}
              />
            </label>
            <div className="text-[12px] leading-[18px] text-[var(--text-muted)]" data-routine-access>
              Runs read-only, in a session of its own: it can look at files, pull requests and checks, and cannot change files or run other commands. {bot.name} hears only what it found.
            </div>
            {error ? <div role="alert" className="text-[12px] leading-[18px] text-[var(--error)]">{error}</div> : null}
            <div className="flex justify-end gap-2 text-[13px]">
              <button type="button" onClick={close} className="rounded-lg px-4 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]">Cancel</button>
              <button type="submit" disabled={!ready || saving} className="rounded-lg bg-[var(--accent)] px-4 py-2 text-white disabled:opacity-50">{routine ? 'Save' : 'Add routine'}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
