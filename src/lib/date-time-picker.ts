/**
 * Pure helpers for the dd/mm/yyyy date + time picker. Values stay the same
 * "YYYY-MM-DDTHH:mm" wall-clock string a datetime-local input produced, so callers keep
 * their existing timezone handling and what they send to the server.
 */

export interface WallClock {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
}

const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

const pad = (n: number) => String(n).padStart(2, "0");

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseWallClock(value: string | null | undefined): WallClock | null {
  const m = WALL_RE.exec((value ?? "").trim());
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month) || hour > 23 || minute > 59) return null;
  return { year, month, day, hour, minute };
}

export function toWallClock(w: WallClock): string {
  return `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}`;
}

/** "YYYY-MM-DD" of a wall-clock value. */
export function datePart(value: string): string {
  return value.slice(0, 10);
}

/** "HH:mm" of a wall-clock value. */
export function timePart(value: string): string {
  return value.slice(11, 16);
}

/** Combine a "YYYY-MM-DD" date and an "HH:mm" time into the wall-clock value. */
export function combineDateTime(date: string, time: string): string {
  return `${date}T${time}`;
}

/** "2026-12-02" → "02/12/2026". */
export function formatDdMmYyyy(date: string): string {
  const m = DATE_RE.exec(date.slice(0, 10));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** "15:30" → "3:30 PM". */
export function formatTime12h(time: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** Times of day in `stepMin` steps, as { value: "HH:mm", label: "3:30 PM" }. */
export function timeOptions(stepMin = 15): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  for (let m = 0; m < 24 * 60; m += stepMin) {
    const value = `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
    out.push({ value, label: formatTime12h(value) });
  }
  return out;
}

/** "Tue, 02/12/2026 · 3:30 PM IST" (empty for an invalid value). */
export function formatSlotSummary(value: string, tzLabel?: string): string {
  const w = parseWallClock(value);
  if (!w) return "";
  const weekday = WEEKDAYS[new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay()];
  const tz = tzLabel ? ` ${tzLabel}` : "";
  return `${weekday}, ${formatDdMmYyyy(datePart(value))} · ${formatTime12h(timePart(value))}${tz}`;
}

/** Today as "YYYY-MM-DD" in a time zone (browser zone when omitted). */
export function todayInZone(timeZone?: string, now = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
}

/** Short label for a zone: "IST" for India, else the browser's short name (e.g. "GMT+1"). */
export function zoneLabel(timeZone?: string): string {
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone === "Asia/Kolkata" || zone === "Asia/Calcutta") return "IST";
  const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" })
    .formatToParts(new Date())
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? "";
}

export interface CalendarDay {
  date: string; // YYYY-MM-DD
  day: number;
  inMonth: boolean;
}

/** 6 weeks × 7 days (Sunday first) covering the month. */
export function monthGrid(year: number, month: number): CalendarDay[][] {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const start = Date.UTC(year, month - 1, 1 - firstDow);
  const weeks: CalendarDay[][] = [];
  for (let w = 0; w < 6; w++) {
    const row: CalendarDay[] = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(start + (w * 7 + d) * 86_400_000);
      row.push({
        date: `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`,
        day: dt.getUTCDate(),
        inMonth: dt.getUTCMonth() === month - 1,
      });
    }
    weeks.push(row);
  }
  return weeks;
}

/** Month shifted by `delta` (handles year roll-over). */
export function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

/** ISO instant → "02/12/2026, 3:30 PM" in a zone (browser zone when omitted). */
export function formatInstantDdMm(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year}, ${formatTime12h(`${parts.hour}:${parts.minute}`)}`;
}
