/**
 * Month / week calendar grids in UK time (Europe/London), Monday-first. Pure; unit-tested,
 * including the clock changes (an 01:30 post on the last Sunday of March lands on the right day).
 */

export interface CalendarEvent {
  id: string;
  at: string;
  title: string;
  format: string;
  status: string;
}

export interface CalendarDay {
  /** YYYY-MM-DD in UK time. */
  date: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  events: CalendarEvent[];
}

export interface CalendarView {
  view: "month" | "week";
  title: string;
  weeks: CalendarDay[][];
  prev: string;
  next: string;
}

const TZ = "Europe/London";

/** UK calendar date (YYYY-MM-DD) for an instant. */
export function londonDate(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export function londonTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

// Date-only arithmetic on YYYY-MM-DD strings via UTC noon (no DST edge effects).
const toUtc = (ymd: string) => new Date(`${ymd}T12:00:00Z`);
const fromUtc = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number) => fromUtc(new Date(toUtc(ymd).getTime() + n * 86_400_000));
const mondayOf = (ymd: string) => addDays(ymd, -((toUtc(ymd).getUTCDay() + 6) % 7));

export function parseAnchor(raw: string | null | undefined, now = new Date()): string {
  return raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(toUtc(raw).getTime()) ? raw : londonDate(now);
}

export function buildCalendar(view: "month" | "week", anchor: string, events: CalendarEvent[], now = new Date()): CalendarView {
  const today = londonDate(now);
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const k = londonDate(e.at);
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  }
  const [y, m] = anchor.split("-").map(Number);
  const monthStart = `${y}-${String(m).padStart(2, "0")}-01`;
  const start = view === "month" ? mondayOf(monthStart) : mondayOf(anchor);
  const weeksCount = view === "week" ? 1 : Math.ceil((((toUtc(monthStart).getUTCDay() + 6) % 7) + new Date(Date.UTC(y, m, 0)).getUTCDate()) / 7);
  const weeks: CalendarDay[][] = [];
  for (let w = 0; w < weeksCount; w++) {
    const row: CalendarDay[] = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(start, w * 7 + d);
      row.push({ date, day: Number(date.slice(8)), inMonth: view === "week" || date.slice(0, 7) === monthStart.slice(0, 7), isToday: date === today, events: byDay.get(date) ?? [] });
    }
    weeks.push(row);
  }
  const fmt = (ymd: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(toUtc(ymd));
  const title = view === "month" ? fmt(monthStart, { month: "long", year: "numeric" }) : `${fmt(start, { day: "numeric", month: "short" })} – ${fmt(addDays(start, 6), { day: "numeric", month: "short", year: "numeric" })}`;
  const shiftMonth = (n: number) => fromUtc(new Date(Date.UTC(y, m - 1 + n, 1, 12)));
  return { view, title, weeks, prev: view === "month" ? shiftMonth(-1) : addDays(start, -7), next: view === "month" ? shiftMonth(1) : addDays(start, 7) };
}
