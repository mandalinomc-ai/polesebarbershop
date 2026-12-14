import {
  ANYONE_BARBER_ID,
  BARBERS,
  type Barber,
  getRealBarbers,
  getRuntimeBarbersOverlay,
  SHOP_HOURS,
  type DayHours,
} from "./catalog";
import {
  resolveHoursForBarber,
  resolveShopClosed,
  type DayScheduleMap,
} from "./day-schedule";

/** Prefer explicit list, then DB overlay (team), then seed. */
function resolveBarbers(barbers?: Barber[]): Barber[] {
  return barbers || getRuntimeBarbersOverlay() || BARBERS;
}
import {
  BOOKING_BUFFER_MINUTES,
  DEFAULT_OPTIMIZATION_MODE,
  ONLINE_DISPLAY_INTERVAL_MINUTES,
  onlineDisplayIntervalForDuration,
  SLOT_INTERVAL_MINUTES,
  TIME_SLOT_INTERVAL_MINUTES,
  blockEndFromStart,
  candidateStartsInWindows,
  clientEndFromStart,
  isIntervalFree,
  overlaps,
  subtractBusyFromWindows,
  workingWindowsFromHours,
  busyMinutesFromBlocks,
  CONFIG_CALENDAR_BLOCKS,
  blocksForDate,
  type CalendarBlock,
  freeWindowStarts,
  suggestFillGaps,
  TIMEZONE,
  addMinutes as bookingAddMinutes,
  formatWallDate as bookingFormatWallDate,
  formatWallTime as bookingFormatWallTime,
  minutesToTime as bookingMinutesToTime,
  timeToMinutes,
  wallTimeToUtc as bookingWallTimeToUtc,
  type OptimizationMode,
  type SlotRank,
  type RankedStart,
  type FillGapSuggestion,
} from "./booking";
import {
  BOOKING_HORIZON_DAYS,
  MIN_NOTICE_MINUTES,
  SITE,
} from "./site-config";

export {
  TIMEZONE,
  BOOKING_BUFFER_MINUTES,
  SLOT_INTERVAL_MINUTES,
  TIME_SLOT_INTERVAL_MINUTES,
  ONLINE_DISPLAY_INTERVAL_MINUTES,
  onlineDisplayIntervalForDuration,
  DEFAULT_OPTIMIZATION_MODE,
};
/** @deprecated Prefer SLOT_INTERVAL_MINUTES — kept for existing imports. */
export const SLOT_STEP_MINUTES = SLOT_INTERVAL_MINUTES;
export type { OptimizationMode, SlotRank, CalendarBlock, FillGapSuggestion };

export type ExistingAppointment = {
  barberId: string;
  startsAt: Date | string;
  endsAt: Date | string;
};

export type Slot = {
  start: Date;
  /** Client-facing service end (no operational buffer). */
  end: Date;
  startIso: string;
  endIso: string;
  /** Chair occupation end = service + BOOKING_BUFFER_MINUTES. */
  blockEnd: Date;
  blockEndIso: string;
  label: string;
  barberId: string;
};

/** Full hour grid: free slots stay bookable; taken ones stay visible. */
export type ScheduleSlot = Slot & {
  available: boolean;
  booked: boolean;
};

export type DayOccupancy = {
  date: string;
  availableCount: number;
  bookedCount: number;
  full: boolean;
};

/** Salon agenda rows (day × hours). Finer 5-min wizard steps stay on the public grid. */
export const OCCUPANCY_STEP_MINUTES = 30;

export type OccupancyAppointment = ExistingAppointment & {
  id?: string;
  label?: string;
};

export type OccupancyCell = {
  time: string;
  barberId: string;
  occupied: boolean;
  label: string;
  /** Appointment id when the cell is the start of a booked block. */
  appointmentId?: string;
  /** Continuous block height in table rows (multi-service / long visits). */
  rowSpan: number;
  /** Covered by a previous cell's rowSpan — do not render a <td>. */
  skip: boolean;
  /** Calendar block (pause / operatore offline) — not an appointment. */
  blocked?: boolean;
  /** DB calendar_blocks.id when blocked by a removable row (not config lunch). */
  blockId?: string;
};

export type OccupancyRow = {
  time: string;
  cells: OccupancyCell[];
};

export type GetAvailableSlotsInput = {
  date: string;
  barberId: string;
  durationMinutes: number;
  appointments?: ExistingAppointment[];
  barbers?: Barber[];
  now?: Date;
  minNoticeMinutes?: number;
  slotStepMinutes?: number;
  /** Internal chair buffer; default BOOKING_BUFFER_MINUTES. */
  bufferMinutes?: number;
  timeZone?: string;
  /** Gap optimization mode; default REDUCE_GAPS. */
  optimizationMode?: OptimizationMode;
  /**
   * Online thinning cadence. `null` = every search step (gestionale / tests / revalidation).
   * Omit for online default (ONLINE_DISPLAY_INTERVAL_MINUTES).
   */
  displayIntervalMinutes?: number | null;
  /** When true, omit display thinning (full search grid inside free windows). */
  fullSearch?: boolean;
  /** Optional calendar blocks (pause/lunch/custom). Defaults to CONFIG_CALENDAR_BLOCKS. */
  calendarBlocks?: CalendarBlock[];
  /** Optional per-date / per-barber hour overrides (festività, mezza giornata). */
  daySchedules?: DayScheduleMap;
};

function parseDateParts(date: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new Error(`Invalid date: ${date}`);
  }
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

export function wallTimeToUtc(
  date: string,
  time: string,
  timeZone: string = TIMEZONE,
): Date {
  return bookingWallTimeToUtc(date, time, timeZone);
}

export function formatWallTime(
  instant: Date,
  timeZone: string = TIMEZONE,
): string {
  return bookingFormatWallTime(instant, timeZone);
}

export function formatWallDate(
  instant: Date,
  timeZone: string = TIMEZONE,
): string {
  return bookingFormatWallDate(instant, timeZone);
}

export function formatItalianDate(date: string): string {
  const { y, m, d } = parseDateParts(date);
  const utcNoon = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("it-IT", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcNoon);
}

export function weekdayOfDate(date: string): number {
  const { y, m, d } = parseDateParts(date);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
}

export function toMinutes(time: string): number {
  return timeToMinutes(time);
}

export function minutesToTime(total: number): string {
  return bookingMinutesToTime(total);
}

export function addMinutes(instant: Date, minutes: number): Date {
  return bookingAddMinutes(instant, minutes);
}

/** Semi-open [start, end) overlap — delegated to lib/booking. */
export function rangesOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return overlaps(aStart, aEnd, bStart, bEnd);
}

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

export function getHoursForDate(
  barber: Barber,
  date: string,
  daySchedules?: DayScheduleMap | null,
): DayHours {
  return resolveHoursForBarber(barber, date, daySchedules);
}

export function isClosedDay(
  date: string,
  barber?: Barber,
  daySchedules?: DayScheduleMap | null,
  barbers?: Barber[],
): boolean {
  if (barber) return getHoursForDate(barber, date, daySchedules) === null;
  return resolveShopClosed(date, daySchedules, barbers);
}

export function getFirstBookableDate(now: Date = new Date()): string {
  const today = formatWallDate(now);
  return today > SITE.openingDate ? today : SITE.openingDate;
}

export function addDays(date: string, days: number): string {
  const { y, m, d } = parseDateParts(date);
  const next = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return next.toISOString().slice(0, 10);
}

/** Monday (ISO week) of the civil date YYYY-MM-DD. */
export function mondayOfWeek(date: string): string {
  const dow = weekdayOfDate(date);
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

export function listBookableDates(
  count: number,
  now: Date = new Date(),
  daySchedules?: DayScheduleMap | null,
  barbers?: Barber[],
): string[] {
  const capped = Math.min(Math.max(count, 1), BOOKING_HORIZON_DAYS);
  const dates: string[] = [];
  let cursor = getFirstBookableDate(now);
  const guardMax = Math.max(capped * 3 + 14, 60);
  let guard = 0;
  while (dates.length < capped && guard < guardMax) {
    if (!isClosedDay(cursor, undefined, daySchedules, barbers)) dates.push(cursor);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return dates;
}

export type DayChip = { date: string; dow: string; day: string };

export function listOpenDayChips(
  count: number,
  now: Date = new Date(),
  daySchedules?: DayScheduleMap | null,
  barbers?: Barber[],
): DayChip[] {
  const dowFmt = new Intl.DateTimeFormat("it-IT", {
    weekday: "short",
    timeZone: "UTC",
  });
  const dayFmt = new Intl.DateTimeFormat("it-IT", {
    day: "numeric",
    timeZone: "UTC",
  });
  return listBookableDates(count, now, daySchedules, barbers).map((iso) => {
    const { y, m, d } = parseDateParts(iso);
    const cursor = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return {
      date: iso,
      dow: dowFmt.format(cursor).replace(".", ""),
      day: dayFmt.format(cursor),
    };
  });
}

function appointmentsForBarber(
  appointments: ExistingAppointment[],
  barberId: string,
): { start: Date; end: Date }[] {
  return appointments
    .filter((a) => a.barberId === barberId)
    .map((a) => ({ start: asDate(a.startsAt), end: asDate(a.endsAt) }));
}

export function loadMinutesForDay(
  appointments: ExistingAppointment[],
  barberId: string,
  date: string,
  timeZone: string = TIMEZONE,
): number {
  return appointments.reduce((sum, a) => {
    if (a.barberId !== barberId) return sum;
    const start = asDate(a.startsAt);
    if (formatWallDate(start, timeZone) !== date) return sum;
    return sum + (asDate(a.endsAt).getTime() - start.getTime()) / 60_000;
  }, 0);
}

export function pickLeastLoadedBarber(
  candidates: Barber[],
  appointments: ExistingAppointment[],
  date: string,
  timeZone: string = TIMEZONE,
): Barber | undefined {
  if (!candidates.length) return undefined;
  return [...candidates].sort((a, b) => {
    const loadA = loadMinutesForDay(appointments, a.id, date, timeZone);
    const loadB = loadMinutesForDay(appointments, b.id, date, timeZone);
    if (loadA !== loadB) return loadA - loadB;
    return a.id.localeCompare(b.id);
  })[0];
}

function busyWallMinutesForBarber(
  appointments: ExistingAppointment[],
  barberId: string,
  date: string,
  timeZone: string,
): { startMin: number; endMin: number }[] {
  return appointments
    .filter((a) => a.barberId === barberId)
    .map((a) => {
      const start = asDate(a.startsAt);
      const end = asDate(a.endsAt);
      // Only intervals that touch this civil date (wall clock).
      if (formatWallDate(start, timeZone) !== date && formatWallDate(end, timeZone) !== date) {
        return null;
      }
      return {
        startMin: timeToMinutes(formatWallTime(start, timeZone)),
        endMin: timeToMinutes(formatWallTime(end, timeZone)),
      };
    })
    .filter((x): x is { startMin: number; endMin: number } => x != null && x.endMin > x.startMin);
}

function slotStartsForHours(
  hours: DayHours,
  durationMinutes: number,
  slotStepMinutes: number,
  bufferMinutes: number,
  busyMinutes: { startMin: number; endMin: number }[],
  optimizationMode: OptimizationMode,
  displayIntervalMinutes: number | null,
  date: string,
  barberId: string,
  calendarBlocks: CalendarBlock[],
): string[] {
  if (!hours || durationMinutes <= 0) return [];
  const working = workingWindowsFromHours(hours.open, hours.close);
  const blockBusy = busyMinutesFromBlocks(date, calendarBlocks, barberId);
  const free = subtractBusyFromWindows(working, [...busyMinutes, ...blockBusy]);
  return candidateStartsInWindows(free, durationMinutes, {
    bufferMinutes,
    searchIntervalMinutes: slotStepMinutes,
    mode: optimizationMode,
    displayIntervalMinutes,
  }).map((s) => s.label);
}

function evaluateBarberSlot(opts: {
  date: string;
  barber: Barber;
  label: string;
  durationMinutes: number;
  busy: { start: Date; end: Date }[];
  earliest: Date;
  timeZone: string;
  bufferMinutes: number;
}): ScheduleSlot | null {
  const start = wallTimeToUtc(opts.date, opts.label, opts.timeZone);
  const end = clientEndFromStart(start, opts.durationMinutes);
  const blockEnd = blockEndFromStart(
    start,
    opts.durationMinutes,
    opts.bufferMinutes,
  );
  if (start < opts.earliest) return null;
  const booked = !isIntervalFree(start, blockEnd, opts.busy);
  return {
    start,
    end,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    blockEnd,
    blockEndIso: blockEnd.toISOString(),
    label: opts.label,
    barberId: opts.barber.id,
    available: !booked,
    booked,
  };
}

function scheduleForBarber(opts: {
  date: string;
  barber: Barber;
  durationMinutes: number;
  appointments: ExistingAppointment[];
  now: Date;
  minNoticeMinutes: number;
  slotStepMinutes: number;
  timeZone: string;
  bufferMinutes: number;
  optimizationMode: OptimizationMode;
  displayIntervalMinutes: number | null;
  calendarBlocks: CalendarBlock[];
  daySchedules?: DayScheduleMap;
}): ScheduleSlot[] {
  const hours = getHoursForDate(opts.barber, opts.date, opts.daySchedules);
  const busyMinutes = busyWallMinutesForBarber(
    opts.appointments,
    opts.barber.id,
    opts.date,
    opts.timeZone,
  );
  const labels = slotStartsForHours(
    hours,
    opts.durationMinutes,
    opts.slotStepMinutes,
    opts.bufferMinutes,
    busyMinutes,
    opts.optimizationMode,
    opts.displayIntervalMinutes,
    opts.date,
    opts.barber.id,
    opts.calendarBlocks,
  );
  const busy = appointmentsForBarber(opts.appointments, opts.barber.id);
  // Calendar blocks also act as busy for exact overlap checks
  const blockBusy = opts.calendarBlocks
    ? busyMinutesFromBlocks(opts.date, opts.calendarBlocks, opts.barber.id).map((b) => ({
        start: wallTimeToUtc(opts.date, minutesToTime(b.startMin), opts.timeZone),
        end: wallTimeToUtc(opts.date, minutesToTime(b.endMin), opts.timeZone),
      }))
    : [];
  const allBusy = [...busy, ...blockBusy];
  const earliest = addMinutes(opts.now, opts.minNoticeMinutes);
  const slots: ScheduleSlot[] = [];
  const byLabel = new Map<string, ScheduleSlot>();

  for (const label of labels) {
    const slot = evaluateBarberSlot({
      date: opts.date,
      barber: opts.barber,
      label,
      durationMinutes: opts.durationMinutes,
      busy: allBusy,
      earliest,
      timeZone: opts.timeZone,
      bufferMinutes: opts.bufferMinutes,
    });
    if (slot) byLabel.set(slot.label, slot);
  }

  // Also emit occupied starts inside the fascia so agenda ↔ prenota share one timeline
  // (free-window search alone only returns bookable labels → bookedCount stayed 0).
  if (hours) {
    const openMin = timeToMinutes(hours.open);
    const closeMin = timeToMinutes(hours.close);
    const step = Math.max(1, opts.slotStepMinutes);
    for (const a of busy) {
      const start = a.start;
      if (Number.isNaN(start.getTime())) continue;
      if (formatWallDate(start, opts.timeZone) !== opts.date) continue;
      const startMin = timeToMinutes(formatWallTime(start, opts.timeZone));
      if (startMin < openMin || startMin >= closeMin) continue;
      const snapped = Math.floor(startMin / step) * step;
      const label = minutesToTime(snapped);
      if (byLabel.has(label)) continue;
      const slot = evaluateBarberSlot({
        date: opts.date,
        barber: opts.barber,
        label,
        durationMinutes: opts.durationMinutes,
        busy: allBusy,
        earliest: new Date(0),
        timeZone: opts.timeZone,
        bufferMinutes: opts.bufferMinutes,
      });
      if (slot) {
        byLabel.set(label, { ...slot, available: false, booked: true });
      }
    }
  }

  for (const slot of byLabel.values()) slots.push(slot);
  return sortSlots(slots);
}

function sortSlots<T extends { start: Date }>(slots: T[]): T[] {
  return [...slots].sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * Free-window schedule for a civil date in Europe/Rome.
 * Available starts come from free windows (continuous); optional display thinning for online.
 * `anyone` stays bookable while at least one chair is free.
 */
export function getScheduleSlots(input: GetAvailableSlotsInput): ScheduleSlot[] {
  const {
    date,
    barberId,
    durationMinutes,
    appointments = [],
    now = new Date(),
    minNoticeMinutes = MIN_NOTICE_MINUTES,
    slotStepMinutes = SLOT_INTERVAL_MINUTES,
    bufferMinutes = BOOKING_BUFFER_MINUTES,
    timeZone = TIMEZONE,
    optimizationMode = DEFAULT_OPTIMIZATION_MODE,
    fullSearch = false,
    calendarBlocks = CONFIG_CALENDAR_BLOCKS,
    daySchedules,
  } = input;
  const barbers = resolveBarbers(input.barbers);

  const displayIntervalMinutes =
    input.displayIntervalMinutes !== undefined
      ? input.displayIntervalMinutes
      : fullSearch
        ? null
        : onlineDisplayIntervalForDuration(durationMinutes);

  if (!date || durationMinutes <= 0) return [];
  if (date < getFirstBookableDate(now)) return [];
  if (isClosedDay(date, undefined, daySchedules, barbers)) return [];

  const real = getRealBarbers(barbers);
  const shared = {
    date,
    durationMinutes,
    appointments,
    now,
    minNoticeMinutes,
    slotStepMinutes,
    bufferMinutes,
    timeZone,
    optimizationMode,
    displayIntervalMinutes,
    calendarBlocks,
    daySchedules,
  };

  if (barberId === ANYONE_BARBER_ID) {
    const freeByLabel = new Map<string, ScheduleSlot>();
    const bookedByLabel = new Map<string, ScheduleSlot>();
    for (const barber of real) {
      const barberSlots = scheduleForBarber({ ...shared, barber });
      for (const slot of barberSlots) {
        if (slot.available) {
          bookedByLabel.delete(slot.label);
          const existing = freeByLabel.get(slot.label);
          if (!existing) {
            freeByLabel.set(slot.label, slot);
            continue;
          }
          const current = barbers.find((b) => b.id === existing.barberId);
          if (!current) {
            freeByLabel.set(slot.label, slot);
            continue;
          }
          const picked = pickLeastLoadedBarber(
            [current, barber],
            appointments,
            date,
            timeZone,
          );
          if (picked?.id === barber.id) {
            freeByLabel.set(slot.label, slot);
          }
          continue;
        }
        if (!freeByLabel.has(slot.label) && !bookedByLabel.has(slot.label)) {
          bookedByLabel.set(slot.label, {
            ...slot,
            barberId: ANYONE_BARBER_ID,
          });
        }
      }
    }
    return sortSlots([...freeByLabel.values(), ...bookedByLabel.values()]);
  }

  const barber = barbers.find((b) => b.id === barberId && !b.virtual);
  if (!barber) return [];

  return scheduleForBarber({ ...shared, barber });
}

export function summarizeSchedule(
  date: string,
  slots: ScheduleSlot[],
  opts?: { openDay?: boolean },
): DayOccupancy {
  const availableCount = slots.filter((s) => s.available).length;
  const bookedCount = slots.filter((s) => s.booked).length;
  const openDay = opts?.openDay ?? false;
  return {
    date,
    availableCount,
    bookedCount,
    // Free-windows lists may be empty when the day is fully booked.
    full: openDay ? availableCount === 0 : slots.length > 0 && availableCount === 0,
  };
}

/**
 * Return free slots for a civil date in Europe/Rome.
 * `anyone` merges real barbers and assigns the least-loaded free barber.
 * Defaults to full search (no online thinning) so revalidation / gestionale
 * can hit continuous free-window starts; pass displayInterval for online UI.
 */
export function getAvailableSlots(input: GetAvailableSlotsInput): Slot[] {
  const fullSearch = input.fullSearch ?? input.displayIntervalMinutes === undefined;
  const durationMinutes = input.durationMinutes;
  return getScheduleSlots({
    ...input,
    fullSearch,
    displayIntervalMinutes:
      input.displayIntervalMinutes !== undefined
        ? input.displayIntervalMinutes
        : fullSearch
          ? null
          : onlineDisplayIntervalForDuration(durationMinutes),
  }).filter((s) => s.available);
}

/** Online-facing smart starts (thinned to half hours). */
export function getSmartAvailableSlots(input: GetAvailableSlotsInput): Slot[] {
  return getAvailableSlots({
    ...input,
    fullSearch: false,
    displayIntervalMinutes:
      input.displayIntervalMinutes === undefined
        ? onlineDisplayIntervalForDuration(input.durationMinutes)
        : input.displayIntervalMinutes,
  });
}

/**
 * First availability across upcoming open days (gestionale PRIMA DISPONIBILITÀ).
 */
export function findFirstAvailability(input: {
  barberId: string;
  durationMinutes: number;
  appointments?: ExistingAppointment[];
  barbers?: Barber[];
  now?: Date;
  fromDate?: string;
  maxDays?: number;
  minNoticeMinutes?: number;
  bufferMinutes?: number;
  optimizationMode?: OptimizationMode;
  calendarBlocks?: CalendarBlock[];
  daySchedules?: DayScheduleMap;
}): Slot | null {
  const now = input.now ?? new Date();
  const startDate = input.fromDate ?? getFirstBookableDate(now);
  const maxDays = Math.min(Math.max(input.maxDays ?? 21, 1), BOOKING_HORIZON_DAYS);
  let cursor = startDate;
  for (let i = 0; i < maxDays * 2; i += 1) {
    if (!isClosedDay(cursor, undefined, input.daySchedules, input.barbers)) {
      const slots = getAvailableSlots({
        date: cursor,
        barberId: input.barberId,
        durationMinutes: input.durationMinutes,
        appointments: input.appointments,
        barbers: input.barbers,
        now,
        minNoticeMinutes: input.minNoticeMinutes ?? 0,
        bufferMinutes: input.bufferMinutes,
        optimizationMode: input.optimizationMode,
        calendarBlocks: input.calendarBlocks,
        daySchedules: input.daySchedules,
        fullSearch: true,
      });
      if (slots[0]) return slots[0];
    }
    cursor = addDays(cursor, 1);
    if (cursor > addDays(startDate, maxDays)) break;
  }
  return null;
}

/**
 * TROVA MIGLIORE — free-window search ranked OPTIMAL → VALID → POSSIBLE.
 */
export function findBestAvailability(input: {
  date: string;
  barberId: string;
  durationMinutes: number;
  appointments?: ExistingAppointment[];
  barbers?: Barber[];
  now?: Date;
  minNoticeMinutes?: number;
  bufferMinutes?: number;
  optimizationMode?: OptimizationMode;
  calendarBlocks?: CalendarBlock[];
  daySchedules?: DayScheduleMap;
}): { slot: Slot; rank: SlotRank } | null {
  const now = input.now ?? new Date();
  const mode = input.optimizationMode ?? DEFAULT_OPTIMIZATION_MODE;
  const slots = getAvailableSlots({
    date: input.date,
    barberId: input.barberId,
    durationMinutes: input.durationMinutes,
    appointments: input.appointments,
    barbers: input.barbers,
    now,
    minNoticeMinutes: input.minNoticeMinutes ?? 0,
    bufferMinutes: input.bufferMinutes,
    optimizationMode: mode,
    calendarBlocks: input.calendarBlocks,
    daySchedules: input.daySchedules,
    fullSearch: true,
  });
  if (!slots.length) return null;

  // Rank using the assigned barber's free windows (anyone → per-slot barber).
  let best: { slot: Slot; rank: SlotRank; score: number } | null = null;
  for (const slot of slots) {
    const hours = getHoursForDate(
      (input.barbers ?? BARBERS).find((b) => b.id === slot.barberId) ??
        BARBERS.find((b) => b.id === slot.barberId)!,
      input.date,
      input.daySchedules,
    );
    if (!hours) continue;
    const busyMinutes = busyWallMinutesForBarber(
      input.appointments ?? [],
      slot.barberId,
      input.date,
      TIMEZONE,
    );
    const blockBusy = busyMinutesFromBlocks(
      input.date,
      input.calendarBlocks ?? CONFIG_CALENDAR_BLOCKS,
      slot.barberId,
    );
    const ranked = freeWindowStarts({
      open: hours.open,
      close: hours.close,
      busyMinutes: [...busyMinutes, ...blockBusy],
      serviceDurationMin: input.durationMinutes,
      bufferMinutes: input.bufferMinutes,
      mode,
      displayIntervalMinutes: null,
    });
    const hit = ranked.find((r) => r.label === slot.label);
    const rank: SlotRank = hit?.rank ?? "POSSIBLE";
    const score =
      (rank === "OPTIMAL" ? 0 : rank === "VALID" ? 1000 : 2000) +
      (hit?.score ?? slot.start.getTime() / 60_000);
    if (!best || score < best.score) {
      best = { slot, rank, score };
    }
  }
  return best ? { slot: best.slot, rank: best.rank } : { slot: slots[0]!, rank: "POSSIBLE" };
}

/**
 * Internal RIEMPI BUCO suggestions for a day/barber (gestionale hint, not public UI).
 */
export function suggestFillGapsForDay(input: {
  date: string;
  barberId: string;
  durationMinutes: number;
  appointments?: ExistingAppointment[];
  bufferMinutes?: number;
  optimizationMode?: OptimizationMode;
  calendarBlocks?: CalendarBlock[];
  daySchedules?: DayScheduleMap;
  barbers?: Barber[];
}): FillGapSuggestion[] {
  const barber =
    (input.barbers ?? BARBERS).find((b) => b.id === input.barberId && !b.virtual) ||
    BARBERS.find((b) => b.id === input.barberId && !b.virtual);
  if (!barber) return [];
  const hours = getHoursForDate(barber, input.date, input.daySchedules);
  if (!hours) return [];
  const busyMinutes = busyWallMinutesForBarber(
    input.appointments ?? [],
    input.barberId,
    input.date,
    TIMEZONE,
  );
  const blockBusy = busyMinutesFromBlocks(
    input.date,
    input.calendarBlocks ?? CONFIG_CALENDAR_BLOCKS,
    input.barberId,
  );
  const free = subtractBusyFromWindows(
    workingWindowsFromHours(hours.open, hours.close),
    [...busyMinutes, ...blockBusy],
  );
  return suggestFillGaps({
    freeWindows: free,
    serviceDurationMin: input.durationMinutes,
    bufferMinutes: input.bufferMinutes,
    mode: input.optimizationMode,
  });
}

/**
 * Build a concrete Slot if start fits a free window (continuous), else undefined.
 * Used for booking revalidation / gestionale move when the start may be off display grid.
 */
export function resolveBookableSlot(input: GetAvailableSlotsInput & { start: Date }): Slot | undefined {
  const slots = getAvailableSlots({ ...input, fullSearch: true });
  const hit = findSlot(slots, input.start);
  if (hit) return hit;
  // Exact label match via wall time (continuous free start may be 1-min precision)
  const label = formatWallTime(input.start, input.timeZone ?? TIMEZONE);
  return slots.find((s) => s.label === label && s.start.getTime() === input.start.getTime());
}

export function listDayHourStarts(
  date: string,
  stepMinutes: number = OCCUPANCY_STEP_MINUTES,
  barber?: Barber,
  daySchedules?: DayScheduleMap | null,
  barbers?: Barber[],
): string[] {
  if (barber) {
    const hours = getHoursForDate(barber, date, daySchedules);
    if (!hours) return [];
    const open = toMinutes(hours.open);
    const close = toMinutes(hours.close);
    const labels: string[] = [];
    for (let t = open; t < close; t += stepMinutes) {
      labels.push(minutesToTime(t));
    }
    return labels;
  }

  const real = getRealBarbers(barbers);
  let openMin = Number.POSITIVE_INFINITY;
  let closeMin = Number.NEGATIVE_INFINITY;
  for (const b of real.length ? real : BARBERS.filter((x) => !x.virtual)) {
    const hours = getHoursForDate(b, date, daySchedules);
    if (!hours) continue;
    openMin = Math.min(openMin, toMinutes(hours.open));
    closeMin = Math.max(closeMin, toMinutes(hours.close));
  }
  if (!(closeMin > openMin)) {
    const fallback = SHOP_HOURS[weekdayOfDate(date)] ?? null;
    if (!fallback) return [];
    openMin = toMinutes(fallback.open);
    closeMin = toMinutes(fallback.close);
  }
  const labels: string[] = [];
  for (let t = openMin; t < closeMin; t += stepMinutes) {
    labels.push(minutesToTime(t));
  }
  return labels;
}

export function getOccupancyGrid(input: {
  date: string;
  appointments?: OccupancyAppointment[];
  barbers?: Barber[];
  stepMinutes?: number;
  timeZone?: string;
  calendarBlocks?: CalendarBlock[];
  daySchedules?: DayScheduleMap;
}): OccupancyRow[] {
  const {
    date,
    appointments = [],
    stepMinutes = OCCUPANCY_STEP_MINUTES,
    timeZone = TIMEZONE,
    calendarBlocks = CONFIG_CALENDAR_BLOCKS,
    daySchedules,
  } = input;
  const barbers = resolveBarbers(input.barbers);
  if (isClosedDay(date, undefined, daySchedules, barbers)) return [];
  const real = getRealBarbers(barbers);
  const times = listDayHourStarts(date, stepMinutes, undefined, daySchedules, barbers);
  const emptyCell = (time: string, barberId: string): OccupancyCell => ({
    time,
    barberId,
    occupied: false,
    label: "",
    rowSpan: 1,
    skip: false,
  });
  const rows: OccupancyRow[] = times.map((time) => ({
    time,
    cells: real.map((barber) => emptyCell(time, barber.id)),
  }));

  for (let bi = 0; bi < real.length; bi += 1) {
    const barber = real[bi]!;
    const barberHours = getHoursForDate(barber, date, daySchedules);
    const barberOpen = barberHours ? toMinutes(barberHours.open) : null;
    const barberClose = barberHours ? toMinutes(barberHours.close) : null;
    const covered = new Set<number>();
    const barberAppts = appointments.filter((a) => a.barberId === barber.id);

    // Outside this barber's hours for the day → non bookable cells.
    for (let i = 0; i < times.length; i += 1) {
      const startMin = timeToMinutes(times[i]!);
      const endMin = startMin + stepMinutes;
      const outOfHours =
        barberOpen == null ||
        barberClose == null ||
        endMin <= barberOpen ||
        startMin >= barberClose;
      if (!outOfHours) continue;
      rows[i]!.cells[bi] = {
        time: times[i]!,
        barberId: barber.id,
        occupied: true,
        blocked: true,
        label: barberHours ? "Fuori orario" : "Non in turno",
        rowSpan: 1,
        skip: false,
      };
    }

    for (let i = 0; i < times.length; i += 1) {
      if (rows[i]!.cells[bi]!.blocked && !rows[i]!.cells[bi]!.appointmentId) continue;
      if (covered.has(i)) {
        rows[i]!.cells[bi] = {
          ...emptyCell(times[i]!, barber.id),
          occupied: true,
          skip: true,
        };
        continue;
      }
      const start = wallTimeToUtc(date, times[i]!, timeZone);
      const end = addMinutes(start, stepMinutes);
      const hit = barberAppts.find((a) =>
        rangesOverlap(start, end, asDate(a.startsAt), asDate(a.endsAt)),
      );
      if (!hit) continue;
      let span = 1;
      for (let j = i + 1; j < times.length; j += 1) {
        const s2 = wallTimeToUtc(date, times[j]!, timeZone);
        const e2 = addMinutes(s2, stepMinutes);
        if (!rangesOverlap(s2, e2, asDate(hit.startsAt), asDate(hit.endsAt))) break;
        span += 1;
        covered.add(j);
      }
      rows[i]!.cells[bi] = {
        time: times[i]!,
        barberId: barber.id,
        occupied: true,
        label: hit.label || "",
        appointmentId: hit.id,
        rowSpan: span,
        skip: false,
      };
    }

    // Calendar blocks (operatore offline / custom) — only fill still-free cells.
    const busy = busyMinutesFromBlocks(date, calendarBlocks, barber.id);
    const dayBlocks = blocksForDate(date, calendarBlocks, barber.id);
    for (let i = 0; i < times.length; i += 1) {
      const cell = rows[i]!.cells[bi]!;
      if (cell.occupied) continue;
      const startMin = timeToMinutes(times[i]!);
      const endMin = startMin + stepMinutes;
      const inBusy = busy.some((b) => startMin < b.endMin && endMin > b.startMin);
      if (!inBusy) continue;
      const matching = dayBlocks.filter((b) => {
        const a = timeToMinutes(b.start);
        const z = timeToMinutes(b.end);
        return startMin < z && endMin > a;
      });
      // Prefer a DB UUID block (removable) over config lunch ids when both match.
      const block =
        matching.find((b) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.id)) ||
        matching[0];
      rows[i]!.cells[bi] = {
        time: times[i]!,
        barberId: barber.id,
        occupied: true,
        blocked: true,
        label: block?.label || "Non disponibile",
        blockId: block?.id,
        rowSpan: 1,
        skip: false,
      };
    }
  }
  return rows;
}

export function findSlot(slots: Slot[], startsAt: Date): Slot | undefined {
  const ms = startsAt.getTime();
  return slots.find((s) => s.start.getTime() === ms);
}

export const WEEKDAY_LABELS_IT = ["lun", "mar", "mer", "gio", "ven", "sab", "dom"] as const;

export function monthKey(date: string): string {
  return date.slice(0, 7);
}

export function startOfMonth(date: string): string {
  const { y, m } = parseDateParts(date);
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
}

export function addMonths(date: string, months: number): string {
  const { y, m } = parseDateParts(date);
  const next = new Date(Date.UTC(y, m - 1 + months, 1, 12, 0, 0));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export function formatItalianMonth(date: string): string {
  const { y, m } = parseDateParts(date);
  const utcNoon = new Date(Date.UTC(y, m - 1, 1, 12, 0, 0));
  return new Intl.DateTimeFormat("it-IT", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcNoon);
}

export type CalendarDay = {
  date: string;
  inMonth: boolean;
  closed: boolean;
};

/** Monday-first month grid for the mobile booking calendar. */
export function monthCalendarWeeks(monthDate: string): (CalendarDay | null)[][] {
  const { y, m } = parseDateParts(monthDate);
  const first = startOfMonth(monthDate);
  const firstDow = weekdayOfDate(first);
  const mondayPad = firstDow === 0 ? 6 : firstDow - 1;
  const daysInMonth = new Date(Date.UTC(y, m, 0, 12, 0, 0)).getUTCDate();
  const cells: (CalendarDay | null)[] = [];
  for (let i = 0; i < mondayPad; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    cells.push({
      date,
      inMonth: true,
      closed: isClosedDay(date),
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (CalendarDay | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }
  return weeks;
}
