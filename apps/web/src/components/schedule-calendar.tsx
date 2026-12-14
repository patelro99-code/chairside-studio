import Link from "next/link";
import { londonTime, type CalendarView } from "@chairside/content";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Month/week calendar of scheduled posts (UK time). Server component; navigation via ?cal & ?d. */
export function ScheduleCalendar({ cal, basePath, extraQuery = "" }: { cal: CalendarView; basePath: string; extraQuery?: string }) {
  const href = (view: string, d: string) => `${basePath}?cal=${view}&d=${d}${extraQuery}#calendar`;
  const week = cal.view === "week";
  return (
    <section id="calendar">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <h2 className="font-display text-[1.9rem] font-normal leading-none">Schedule</h2>
          <div className="mt-3 flex items-center gap-1 text-[13px] text-slate">
            <Link href={href(cal.view, cal.prev)} aria-label="Previous" className="grid h-7 w-7 place-items-center rounded-full hover:bg-parchment hover:text-ink">
              ‹
            </Link>
            <span className="min-w-36 text-center font-medium text-ink">{cal.title}</span>
            <Link href={href(cal.view, cal.next)} aria-label="Next" className="grid h-7 w-7 place-items-center rounded-full hover:bg-parchment hover:text-ink">
              ›
            </Link>
          </div>
        </div>
        <div className="flex rounded-full p-0.5 text-xs ring-1 ring-ink/10">
          {(["month", "week"] as const).map((v) => (
            <Link key={v} href={href(v, cal.weeks[Math.floor(cal.weeks.length / 2)][3].date)} className={`rounded-full px-3.5 py-1.5 capitalize ${cal.view === v ? "bg-ink text-surface" : "text-slate hover:text-ink"}`}>
              {v}
            </Link>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-line bg-line text-xs">
        {DAYS.map((d) => (
          <div key={d} className="bg-surface px-2.5 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate">
            {d}
          </div>
        ))}
        {cal.weeks.flat().map((day) => (
          <div key={day.date} className={`p-2 ${week ? "min-h-48" : "min-h-24"} ${day.inMonth ? "bg-enamel" : "bg-surface text-slate/60"}`}>
            <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full tabular-nums ${day.isToday ? "bg-ink text-surface" : "text-ink/80"}`}>{day.day}</span>
            <ul className="mt-1 space-y-1">
              {day.events.slice(0, week ? 12 : 3).map((e) => (
                <li key={e.id} title={e.title} className={`truncate border-l-2 py-0.5 pl-1.5 ${e.status === "published" ? "border-ok text-ok" : e.status === "failed" ? "border-bad text-bad" : "border-accent text-ink"}`}>
                  {londonTime(e.at)} {e.title}
                </li>
              ))}
              {day.events.length > (week ? 12 : 3) && <li className="px-1.5 text-slate/80">+{day.events.length - (week ? 12 : 3)} more</li>}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
