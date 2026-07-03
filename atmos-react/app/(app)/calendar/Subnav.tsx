"use client";
/* CALENDAR SUBNAV — the left rail the reference registers as `w.SUBNAV.calendar`.
   ----------------------------------------------------------------------------
   Reproduces the real `.subnav--cal` rail: a Create button, the mini-month, and a
   "my calendars" list, built with the real `.cal-*` classes (already imported
   globally). It shares the selected date with the main screen through the URL
   (`?d=YYYY-MM-DD`) via useSearchParams — so if this component is later wired into
   the shell's subnav slot (see AppShell.tsx `SUBNAV` registry), navigating the
   mini-month updates the page and vice-versa without a shared React context.

   NOTE: the shell's SUBNAV registry is currently empty and must not be edited from
   a screen, so the primary calendar page (page.tsx) renders its OWN fully-wired
   rail inline (Create + mini-month + Meet-with / scheduler). THIS file is the
   drop-in the shell would mount once the registry is populated:
     // components/shell/AppShell.tsx
     import CalendarSubnav from "@/app/(app)/calendar/Subnav";
     const SUBNAV = { calendar: <CalendarSubnav /> };
   ============================================================================ */
import { useRouter, useSearchParams } from "next/navigation";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const pad2 = (n: number) => String(n).padStart(2, "0");
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, d.getDate());
const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const dateKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const parseDT = (s?: string | null) => (s ? new Date(s + "T00:00:00") : null);

function Chev({ dir }: { dir: "l" | "r" }) {
  const p = dir === "l" ? "M10 3 5 8l5 5" : "M6 3l5 5-5 5";
  return (
    <svg className={`cal-chev cal-chev--${dir}`} viewBox="0 0 16 16" width={13} height={13} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={p} />
    </svg>
  );
}

/* The "my calendars" list — muted category tints, matching the grid palette. */
const MY_CALENDARS = [
  { id: "me", name: "My calendar", color: "#3b6390", on: true },
  { id: "meetings", name: "Meetings", color: "#2f6f86", on: true },
  { id: "focus", name: "Focus time", color: "#6f5388", on: true },
  { id: "ooo", name: "Out of office", color: "#a8443a", on: false },
];

export default function CalendarSubnav() {
  const router = useRouter();
  const params = useSearchParams();

  const selected = parseDT(params.get("d")) || new Date();
  const miniBase = startOfMonth(selected);

  const setDate = (d: Date) => {
    const next = new URLSearchParams(params.toString());
    next.set("d", dateKey(d));
    router.replace(`?${next.toString()}`);
  };
  const shiftMonth = (n: number) => setDate(startOfDay(addMonths(selected, n)));

  const y = miniBase.getFullYear(), m = miniBase.getMonth();
  const first = new Date(y, m, 1).getDay();
  const cells = Array.from({ length: 42 }, (_, i) => new Date(y, m, 1 - first + i));
  const today = new Date();

  return (
    <div className="subnav--cal">
      <div className="cal-side calx">
        <div className="cal-side-section">
          <div className="cal-create-wrap">
            <button type="button" className="cal-create cal-create--full">
              <svg viewBox="0 0 18 18" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round"><path d="M9 4v10M4 9h10" /></svg>Create
            </button>
          </div>
        </div>

        <div className="cal-side-section">
          <div className="cal-mini">
            <div className="cal-mini-hd">
              <span className="cal-mini-title">{MONTHS[m]} {y}</span>
              <div className="cal-mini-nav">
                <button type="button" className="cal-iconbtn cal-mini-arrow" aria-label="Previous month" onClick={() => shiftMonth(-1)}><Chev dir="l" /></button>
                <button type="button" className="cal-iconbtn cal-mini-arrow" aria-label="Next month" onClick={() => shiftMonth(1)}><Chev dir="r" /></button>
              </div>
            </div>
            <div className="cal-mini-dow">{WEEKDAYS.map((d) => <span key={d}>{d[0]}</span>)}</div>
            <div className="cal-mini-grid">
              {cells.map((d) => {
                const cls = ["cal-mini-cell"];
                if (d.getMonth() !== m) cls.push("out");
                if (sameDay(d, selected)) cls.push("sel");
                if (sameDay(d, today)) cls.push("today");
                return <button key={dateKey(d)} type="button" className={cls.join(" ")} onClick={() => setDate(d)}>{d.getDate()}</button>;
              })}
            </div>
          </div>
        </div>

        <div className="cal-side-section cal-side-grow">
          <div className="cal-mw-hd"><span className="cal-mw-title">My calendars</span></div>
          <div className="cal-mw-list">
            {MY_CALENDARS.map((c) => (
              <label key={c.id} className="cal-mw-row" style={{ cursor: "pointer" }}>
                <input type="checkbox" defaultChecked={c.on} style={{ accentColor: c.color }} />
                <span className="cal-mw-dot" style={{ background: c.color }} />
                <div className="cal-mw-info"><div className="cal-mw-nm">{c.name}</div></div>
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
