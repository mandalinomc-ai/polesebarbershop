import { describe, expect, it } from "vitest";
import { BARBERS, SHOP_HOURS } from "@/lib/catalog";
import {
  buildDayScheduleMap,
  resolveHoursForBarber,
  resolveShopClosed,
  templateHoursForDate,
} from "@/lib/day-schedule";
import {
  getAvailableSlots,
  getScheduleSlots,
  isClosedDay,
  summarizeSchedule,
} from "@/lib/availability";
import {
  CONFIG_CALENDAR_BLOCKS,
  SHOP_HOURS_BLOCK_LABEL,
  SUPPRESS_WEEKDAY_LUNCH_LABEL,
  blocksForDate,
  busyMinutesFromBlocks,
} from "@/lib/booking/calendar-blocks";

const FELICE = BARBERS.find((b) => b.id === "felice")!;
const SECOND = {
  id: "marco",
  name: "Marco",
  title: "Barber",
  virtual: false,
  hours: SHOP_HOURS,
  active: true,
};
const TEAM = [...BARBERS.filter((b) => b.id !== "anyone"), SECOND, BARBERS.find((b) => b.id === "anyone")!];

describe("day schedule overrides", () => {
  it("opens a normally closed Sunday for chosen barbers only", () => {
    const sunday = "2026-09-20";
    expect(templateHoursForDate(sunday)).toBeNull();
    expect(isClosedDay(sunday)).toBe(true);

    const map = buildDayScheduleMap([
      {
        date: sunday,
        barberId: "felice",
        closed: false,
        open: "10:00",
        close: "14:00",
      },
      {
        date: sunday,
        barberId: "marco",
        closed: true,
        open: null,
        close: null,
      },
    ]);

    expect(resolveShopClosed(sunday, map, TEAM)).toBe(false);
    expect(resolveHoursForBarber(FELICE, sunday, map)).toEqual({
      open: "10:00",
      close: "14:00",
    });
    expect(resolveHoursForBarber(SECOND, sunday, map)).toBeNull();

    const feliceSlots = getAvailableSlots({
      date: sunday,
      barberId: "felice",
      durationMinutes: 30,
      barbers: TEAM,
      daySchedules: map,
      now: new Date("2026-09-01T10:00:00Z"),
      minNoticeMinutes: 0,
      fullSearch: true,
      calendarBlocks: [],
    });
    expect(feliceSlots.length).toBeGreaterThan(0);
    expect(feliceSlots.every((s) => s.label >= "10:00" && s.label < "14:00")).toBe(true);

    const marcoSlots = getAvailableSlots({
      date: sunday,
      barberId: "marco",
      durationMinutes: 30,
      barbers: TEAM,
      daySchedules: map,
      now: new Date("2026-09-01T10:00:00Z"),
      minNoticeMinutes: 0,
      fullSearch: true,
      calendarBlocks: [],
    });
    expect(marcoSlots).toEqual([]);
  });

  it("marks occupied fascia starts as booked (agenda ↔ public timeline)", () => {
    const day = "2026-12-23";
    const map = buildDayScheduleMap([
      {
        date: day,
        barberId: "felice",
        closed: false,
        open: "12:00",
        close: "23:30",
      },
    ]);
    const appointments = [
      {
        barberId: "felice",
        startsAt: "2026-12-23T11:00:00+00:00", // 12:00 Rome
        endsAt: "2026-12-23T11:30:00+00:00",
      },
      {
        barberId: "felice",
        startsAt: "2026-12-23T13:30:00+00:00", // 14:30 Rome
        endsAt: "2026-12-23T14:00:00+00:00",
      },
    ];
    const slots = getScheduleSlots({
      date: day,
      barberId: "felice",
      durationMinutes: 30,
      barbers: TEAM,
      daySchedules: map,
      appointments,
      now: new Date("2026-09-01T10:00:00Z"),
      minNoticeMinutes: 0,
      fullSearch: true,
      calendarBlocks: [],
    });
    const byLabel = Object.fromEntries(slots.map((s) => [s.label, s]));
    expect(byLabel["12:00"]?.booked).toBe(true);
    expect(byLabel["12:00"]?.available).toBe(false);
    expect(byLabel["14:30"]?.booked).toBe(true);
    expect(byLabel["13:00"]?.available).toBe(true);
    const summary = summarizeSchedule(day, slots, { openDay: true });
    expect(summary.bookedCount).toBeGreaterThan(0);
    expect(summary.availableCount).toBeGreaterThan(0);
  });

  it("keeps both barbers bookable on a normal weekday", () => {
    const tuesday = "2026-09-22";
    const slotsF = getAvailableSlots({
      date: tuesday,
      barberId: "felice",
      durationMinutes: 30,
      barbers: TEAM,
      now: new Date("2026-09-01T10:00:00Z"),
      minNoticeMinutes: 0,
      fullSearch: true,
      calendarBlocks: [],
    });
    const slotsM = getAvailableSlots({
      date: tuesday,
      barberId: "marco",
      durationMinutes: 30,
      barbers: TEAM,
      now: new Date("2026-09-01T10:00:00Z"),
      minNoticeMinutes: 0,
      fullSearch: true,
      calendarBlocks: [],
    });
    expect(slotsF.length).toBeGreaterThan(0);
    expect(slotsM.length).toBeGreaterThan(0);
  });

  it("date lunch overrides weekly lunch; suppress removes it", () => {
    const tuesday = "2026-09-22";
    const weekly = busyMinutesFromBlocks(tuesday, CONFIG_CALENDAR_BLOCKS, "felice");
    expect(weekly.some((b) => b.startMin === 13 * 60)).toBe(true);

    const customLunch = [
      ...CONFIG_CALENDAR_BLOCKS,
      {
        id: "lunch-custom",
        date: tuesday,
        start: "12:30",
        end: "13:30",
        kind: "lunch" as const,
        label: "Pausa pranzo",
      },
    ];
    const custom = busyMinutesFromBlocks(tuesday, customLunch, "felice");
    expect(custom).toEqual([{ startMin: 12 * 60 + 30, endMin: 13 * 60 + 30 }]);

    const suppressed = [
      ...CONFIG_CALENDAR_BLOCKS,
      {
        id: "no-lunch",
        date: tuesday,
        start: "00:00",
        end: "00:01",
        kind: "custom" as const,
        label: SUPPRESS_WEEKDAY_LUNCH_LABEL,
      },
      // DB weekday lunch (duplicate of CONFIG) must also disappear when Orari says Nessuna.
      {
        id: "db-lunch-tue",
        weekday: 2,
        start: "13:00",
        end: "14:30",
        kind: "lunch" as const,
        label: "Pausa pranzo",
      },
    ];
    expect(blocksForDate(tuesday, suppressed, "felice").some((b) => b.kind === "lunch")).toBe(
      false,
    );
    expect(busyMinutesFromBlocks(tuesday, suppressed, "felice")).toEqual([]);
  });

  it("ignores legacy __shop_hours__ rows so fasce stay bookable", () => {
    const tuesday = "2026-09-22";
    const poisoned = [
      ...CONFIG_CALENDAR_BLOCKS,
      {
        id: "legacy-open",
        weekday: 2,
        start: "09:00",
        end: "20:00",
        kind: "custom" as const,
        label: SHOP_HOURS_BLOCK_LABEL,
      },
    ];
    expect(blocksForDate(tuesday, poisoned, "felice").some((b) => b.label === SHOP_HOURS_BLOCK_LABEL)).toBe(
      false,
    );
    const slots = getAvailableSlots({
      date: tuesday,
      barberId: "felice",
      durationMinutes: 30,
      barbers: TEAM,
      now: new Date("2026-09-01T10:00:00Z"),
      minNoticeMinutes: 0,
      fullSearch: true,
      calendarBlocks: poisoned,
    });
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.some((s) => s.label === "09:00")).toBe(true);
    expect(slots.some((s) => s.label === "15:00")).toBe(true);
  });
});
