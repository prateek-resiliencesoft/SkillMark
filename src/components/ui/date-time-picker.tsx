"use client";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  addMonths,
  combineDateTime,
  datePart,
  formatDdMmYyyy,
  formatSlotSummary,
  formatTime12h,
  MONTH_NAMES,
  monthGrid,
  parseWallClock,
  timeOptions,
  timePart,
  todayInZone,
} from "@/lib/date-time-picker";
import { cn } from "@/lib/utils";
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { useMemo, useState } from "react";

const TIME_OPTIONS = timeOptions(15);
const QUICK_TIMES = ["10:00", "12:00", "15:00", "17:00"];
const WEEKDAY_HEADS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/**
 * dd/mm/yyyy date (calendar popover, past days disabled) + 15-minute time select.
 * `value` / `onChange` use the same "YYYY-MM-DDTHH:mm" wall-clock string as a datetime-local
 * input; `timeZone` only decides which day is "today" and `tzLabel` is shown in the summary.
 */
export function DateTimePicker({
  value,
  onChange,
  timeZone,
  tzLabel,
  disablePast = true,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  timeZone?: string;
  tzLabel?: string;
  disablePast?: boolean;
  className?: string;
}) {
  const today = todayInZone(timeZone);
  const parsed = parseWallClock(value);
  const date = parsed ? datePart(value) : "";
  const time = parsed ? timePart(value) : "10:00";
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => {
    const base = date || today;
    return { year: Number(base.slice(0, 4)), month: Number(base.slice(5, 7)) };
  });
  const weeks = useMemo(() => monthGrid(view.year, view.month), [view]);
  const options = useMemo(
    () => (TIME_OPTIONS.some((o) => o.value === time) ? TIME_OPTIONS : [{ value: time, label: formatTime12h(time) }, ...TIME_OPTIONS]),
    [time],
  );
  const prevDisabled = disablePast && `${view.year}-${String(view.month).padStart(2, "0")}` <= today.slice(0, 7);

  const pickDate = (d: string) => {
    onChange(combineDateTime(d, time));
    setOpen(false);
  };
  const pickTime = (t: string) => onChange(combineDateTime(date || today, t));

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex flex-wrap gap-2">
        <Popover
          open={open}
          onOpenChange={(o) => {
            setOpen(o);
            if (o) {
              const base = date || today;
              setView({ year: Number(base.slice(0, 4)), month: Number(base.slice(5, 7)) });
            }
          }}
        >
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" className="w-[150px] justify-start font-normal" aria-label="Pick date">
              <CalendarDays className="mr-2 h-4 w-4 text-muted-foreground" />
              {date ? formatDdMmYyyy(date) : <span className="text-muted-foreground">dd/mm/yyyy</span>}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[280px] p-3">
            <div className="mb-2 flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                disabled={prevDisabled}
                onClick={() => setView((v) => addMonths(v.year, v.month, -1))}
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <div className="text-sm font-medium">
                {MONTH_NAMES[view.month - 1]} {view.year}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setView((v) => addMonths(v.year, v.month, 1))}
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
            <div role="grid" className="grid grid-cols-7 gap-1 text-center text-xs">
              {WEEKDAY_HEADS.map((d) => (
                <div key={d} className="py-1 font-medium text-muted-foreground">
                  {d}
                </div>
              ))}
              {weeks.flat().map((cell) => {
                const past = disablePast && cell.date < today;
                const selected = cell.date === date;
                const isToday = cell.date === today;
                return (
                  <button
                    key={cell.date}
                    type="button"
                    role="gridcell"
                    aria-selected={selected}
                    aria-label={formatDdMmYyyy(cell.date)}
                    disabled={past}
                    onClick={() => pickDate(cell.date)}
                    className={cn(
                      "h-8 rounded-md text-sm transition-colors",
                      !cell.inMonth && "text-muted-foreground/50",
                      past ? "cursor-not-allowed opacity-30" : "hover:bg-accent",
                      isToday && !selected && "border border-primary/50",
                      selected && "bg-primary text-primary-foreground hover:bg-primary",
                    )}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
        <Select value={time} onValueChange={pickTime}>
          <SelectTrigger className="w-[130px]" aria-label="Pick time">
            <Clock className="mr-1 h-4 w-4 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-[260px]">
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap gap-1">
        {QUICK_TIMES.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => pickTime(t)}
            className={cn(
              "rounded-full border px-2 py-0.5 text-[11px] transition-colors hover:bg-accent",
              t === time && "border-primary bg-primary/10 text-primary",
            )}
          >
            {formatTime12h(t)}
          </button>
        ))}
      </div>
      {parsed && <p className="text-xs text-muted-foreground">{formatSlotSummary(value, tzLabel)}</p>}
    </div>
  );
}
