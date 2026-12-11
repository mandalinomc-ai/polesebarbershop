import { SHOP_HOURS, type Barber, type DayHours, getRealBarbers } from "@/lib/catalog";

/** Stored / API row for one barber on one date. */
export type DayScheduleOverride = {
  id?: string;
  date: string;
  barberId: string;
  /** true = operatore assente / giornata chiusa per lui */
  closed: boolean;
  open: string | null;
  close: string | null;
};

/** date → barberId → hours (null = closed that day for that barber). */
export type DayScheduleMap = Record<string, Record<string, DayHours>>;

export function weekdayOfIsoDate(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return -1;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0)).getUTCDay();
}

/** Weekly template hours for a civil date (no overrides). */
export function templateHoursForDate(date: string): DayHours {
  const wd = weekdayOfIsoDate(date);
  if (wd < 0) return null;
  return SHOP_HOURS[wd] ?? null;
}

export function buildDayScheduleMap(rows: DayScheduleOverride[]): DayScheduleMap {
  const map: DayScheduleMap = {};
  for (const row of rows) {
    if (!map[row.date]) map[row.date] = {};
    map[row.date]![row.barberId] = row.closed
      ? null
      : row.open && row.close
        ? { open: row.open.slice(0, 5), close: row.close.slice(0, 5) }
        : null;
  }
  return map;
}

/**
 * Effective hours for one barber on a date.
 * Override wins when present; otherwise weekly SHOP_HOURS / barber.hours.
 */
export function resolveHoursForBarber(
  barber: Barber,
  date: string,
  daySchedules?: DayScheduleMap | null,
): DayHours {
  const override = daySchedules?.[date]?.[barber.id];
  if (override !== undefined) return override;
  return barber.hours[weekdayOfIsoDate(date)] ?? SHOP_HOURS[weekdayOfIsoDate(date)] ?? null;
}

/**
 * Shop is closed only when no real barber has hours that day.
 */
export function resolveShopClosed(
  date: string,
  daySchedules?: DayScheduleMap | null,
  barbers?: Barber[],
): boolean {
  const real = getRealBarbers(barbers);
  if (!real.length) {
    return templateHoursForDate(date) === null;
  }
  return !real.some((b) => resolveHoursForBarber(b, date, daySchedules) !== null);
}

/** Default editor rows for a date (override or weekly template). */
export function defaultEditorShifts(
  date: string,
  barbers: Barber[],
  daySchedules?: DayScheduleMap | null,
): { barberId: string; name: string; working: boolean; open: string; close: string }[] {
  const template = templateHoursForDate(date);
  return getRealBarbers(barbers).map((b) => {
    const hours = resolveHoursForBarber(b, date, daySchedules);
    return {
      barberId: b.id,
      name: b.name,
      working: hours != null,
      open: hours?.open || template?.open || "09:00",
      close: hours?.close || template?.close || "19:00",
    };
  });
}

export function shiftsHaveOverride(
  date: string,
  barberId: string,
  daySchedules?: DayScheduleMap | null,
): boolean {
  return daySchedules?.[date]?.[barberId] !== undefined;
}
