// Pure availability rules for one-to-one treatments, kept free of I/O so they are easy to test.
import { zonedToUtc } from "./format";

export type Interval = { start: Date; end: Date };

/** Working hours as stored: weekday 1 = Monday … 7 = Sunday, wall-clock "HH:MM[:SS]". */
export type WeeklyHours = { weekday: number; startTime: string; endTime: string };

/** ISO weekday (1 = Monday … 7 = Sunday) of a yyyy-mm-dd date. */
export function weekdayOf(ymd: string): number {
  const d = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** The therapist's working windows on that day, as UTC instants. */
export function workingWindows(ymd: string, hours: WeeklyHours[], timeZone?: string): Interval[] {
  const wd = weekdayOf(ymd);
  return hours
    .filter((h) => h.weekday === wd)
    .map((h) => ({ start: zonedToUtc(ymd, h.startTime.slice(0, 5), timeZone), end: zonedToUtc(ymd, h.endTime.slice(0, 5), timeZone) }))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

/**
 * Start times at which a treatment fits: inside a working window, not before `earliest`, and with the
 * treatment plus its cleanup buffer clear of every busy interval (other appointments incl. their
 * buffer, time off). The buffer may run past closing time; the treatment itself may not.
 */
export function freeStarts(opts: {
  windows: Interval[];
  busy: Interval[];
  durationMin: number;
  bufferMin: number;
  stepMin: number;
  earliest: Date;
}): Date[] {
  const out: Date[] = [];
  const dur = opts.durationMin * 60_000;
  const block = (opts.durationMin + opts.bufferMin) * 60_000;
  const step = Math.max(5, opts.stepMin) * 60_000;
  for (const w of opts.windows) {
    for (let t = w.start.getTime(); t + dur <= w.end.getTime(); t += step) {
      if (t < opts.earliest.getTime()) continue;
      const slot = { start: new Date(t), end: new Date(t + block) };
      if (opts.busy.some((b) => overlaps(slot, b))) continue;
      out.push(slot.start);
    }
  }
  return out;
}

/** yyyy-mm-dd of the next `n` days in the studio's zone, starting today. */
export function nextDays(n: number, dayKey: (d: Date) => string, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < n && i < n + 2; i++) {
    const k = dayKey(new Date(now.getTime() + i * 86400_000));
    if (!out.includes(k)) out.push(k);
  }
  return out;
}
