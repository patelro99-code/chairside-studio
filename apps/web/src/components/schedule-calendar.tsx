import Link from "next/link";
import { londonTime, type CalendarView } from "@chairside/content";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Month/week calendar of scheduled posts (UK time). Server component; navigation via ?cal & ?d. */
export function ScheduleCalendar({ cal, basePath, extraQuery = "" }: { cal: CalendarView; basePath: string; extraQuery?: string }) {
  const href = (view: string, d: string) => `${basePath}?cal=${view}&d=${d}${extraQuery}#calendar`;
  const week = cal.view === "week";
  return (
    <section id="calendar" className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-line">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={href(cal.view, cal.prev)} aria-label="Previous" className="rounded-full px-2.5 py-1 text-stone-600 hover:bg-stone-100">
            ‹
          </Link>
          <h2 className="min-w-44 text-center font-medium text-ink">{cal.title}</h2>
          <Link href={href(cal.view, cal.next)} aria-label="Next" className="rounded-full px-2.5 py-1 text-stone-600 hover:bg-stone-100">
            ›
          </Link>
        </div>
        <div className="flex rounded-full bg-stone-100 p-0.5 text-xs">
          {(["month", "week"] as const).map((v) => (
            <Link key={v} href={href(v, cal.weeks[Math.floor(cal.weeks.length / 2)][3].date)} className={`rounded-full px-3 py-1 capitalize ${cal.view === v ? "bg-white text-ink shadow-sm" : "text-stone-500"}`}>
              {v}
            </Link>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-2xl bg-line text-xs">
        {DAYS.map((d) => (
          <div key={d} className="bg-stone-50 px-2 py-1.5 font-medium text-stone-500">
            {d}
          </div>
        ))}
        {cal.weeks.flat().map((day) => (
          <div key={day.date} className={`bg-white p-1.5 ${week ? "min-h-48" : "min-h-24"} ${day.inMonth ? "" : "bg-stone-50/70 text-stone-400"}`}>
            <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full ${day.isToday ? "bg-ink text-white" : ""}`}>{day.day}</span>
            <ul className="mt-1 space-y-1">
              {day.events.slice(0, week ? 12 : 3).map((e) => (
                <li key={e.id} title={e.title} className={`truncate rounded-md px-1.5 py-0.5 ${e.status === "published" ? "bg-emerald-50 text-emerald-900" : e.status === "failed" ? "bg-rose-50 text-rose-900" : "bg-sky-50 text-sky-900"}`}>
                  {londonTime(e.at)} {e.title}
                </li>
              ))}
              {day.events.length > (week ? 12 : 3) && <li className="px-1.5 text-stone-500">+{day.events.length - (week ? 12 : 3)} more</li>}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
