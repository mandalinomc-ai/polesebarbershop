import { describe, expect, it } from "vitest";
import { BARBERS } from "./catalog";
import { getAvailableSlots, getFirstBookableDate, getLastBookableDate, getOccupancyGrid, getScheduleSlots, summarizeSchedule, weekdayOfDate, wallTimeToUtc, isClosedDay, isDateWithinBookingHorizon, mondayOfWeek, listBookableDates, listOpenDayChips, monthCalendarWeeks, addMonths, formatItalianMonth } from "./availability";
import { BOOKING_HORIZON_DAYS, BOOKING_UI_DAYS } from "./site-config";
import { CONFIG_CALENDAR_BLOCKS } from "./booking/calendar-blocks";

const TUESDAY = "2026-09-08";
const MONDAY_PRE_OPENING = "2026-08-31";
const MONDAY_OPEN = "2026-09-14";
const SUNDAY = "2026-09-06";
const nowBeforeOpening = wallTimeToUtc("2026-08-31", "09:00");

describe("timezone helpers", () => {
  it("maps Europe/Rome wall time to UTC (CEST = UTC+2)", () => {
    expect(wallTimeToUtc(TUESDAY, "09:30").toISOString()).toBe("2026-09-08T07:30:00.000Z");
  });
  it("knows closed days — only Sunday; Monday is open 15:00–19:00", () => {
    expect(weekdayOfDate(MONDAY_PRE_OPENING)).toBe(1);
    expect(isClosedDay(MONDAY_PRE_OPENING)).toBe(false);
    expect(isClosedDay(MONDAY_OPEN)).toBe(false);
    expect(isClosedDay(SUNDAY)).toBe(true);
    expect(isClosedDay(TUESDAY)).toBe(false);
    expect(mondayOfWeek("2026-09-02")).toBe("2026-08-31");
    expect(mondayOfWeek("2026-09-06")).toBe("2026-08-31");
  });
  it("first bookable date is max(today, opening 2026-09-07)", () => {
    expect(getFirstBookableDate(wallTimeToUtc("2026-08-31", "18:00"))).toBe("2026-09-07");
    expect(getFirstBookableDate(wallTimeToUtc("2026-09-08", "08:00"))).toBe("2026-09-08");
  });
  it("lists open day chips from opening Monday 7/9 (now open 15:00–19:00)", () => {
    const chips = listOpenDayChips(3, wallTimeToUtc("2026-08-31", "18:00"));
    expect(chips.map((c) => c.date)).toEqual(["2026-09-07", "2026-09-08", "2026-09-09"]);
    expect(chips[0]?.dow.toLowerCase()).toMatch(/lun/);
  });
  it("horizon reaches December from early November even when UI chips stop earlier", () => {
    const earlyNov = wallTimeToUtc("2026-11-01", "12:00");
    const chips = listOpenDayChips(BOOKING_UI_DAYS, earlyNov);
    expect(chips.some((c) => c.date === "2026-12-23")).toBe(false);
    expect(chips.at(-1)!.date < "2026-12-23").toBe(true);

    const horizon = listBookableDates(BOOKING_HORIZON_DAYS, earlyNov);
    expect(horizon).toContain("2026-12-23");
    expect(isDateWithinBookingHorizon("2026-12-23", earlyNov)).toBe(true);
    expect(getLastBookableDate(earlyNov) >= "2026-12-23").toBe(true);
    expect(isClosedDay("2026-12-23")).toBe(false);
  });
  it("month calendar can navigate to December and mark Dec 23 in-month", () => {
    const weeks = monthCalendarWeeks("2026-12-01");
    const cells = weeks.flat().filter(Boolean);
    const dec23 = cells.find((c) => c!.date === "2026-12-23");
    expect(dec23).toBeTruthy();
    expect(dec23!.inMonth).toBe(true);
    expect(dec23!.closed).toBe(false);
    expect(addMonths("2026-11-01", 1)).toBe("2026-12-01");
  });
});

describe("getAvailableSlots", () => {
  it("returns no slots on Sunday or before opening", () => {
    expect(getAvailableSlots({ date: MONDAY_PRE_OPENING, barberId: "felice", durationMinutes: 25, now: nowBeforeOpening })).toEqual([]);
    expect(getAvailableSlots({ date: SUNDAY, barberId: "felice", durationMinutes: 15, now: nowBeforeOpening })).toEqual([]);
    expect(getAvailableSlots({ date: "2026-08-29", barberId: "felice", durationMinutes: 15, now: nowBeforeOpening })).toEqual([]);
  });
  it("generates Monday slots from 15:00; last 25-min (no buffer) slot is 18:35", () => {
    const slots = getAvailableSlots({ date: MONDAY_OPEN, barberId: "felice", durationMinutes: 25, now: nowBeforeOpening });
    expect(slots[0]?.label).toBe("15:00");
    expect(slots.at(-1)?.label).toBe("18:35");
    expect(slots.every((s) => s.label >= "15:00")).toBe(true);
  });
  it("generates Tuesday slots from 09:00; last 25-min (no buffer) slot is 18:35", () => {
    const slots = getAvailableSlots({ date: TUESDAY, barberId: "felice", durationMinutes: 25, now: nowBeforeOpening });
    expect(slots[0]?.label).toBe("09:00");
    expect(slots.at(-1)?.label).toBe("18:35");
    expect(slots.every((s) => s.barberId === "felice")).toBe(true);
  });
  it("blocks overlap but allows adjacent; anyone has no slot when Felice is busy", () => {
    const busyStart = wallTimeToUtc(TUESDAY, "10:00");
    const busyEnd = wallTimeToUtc(TUESDAY, "10:25");
    const felice = getAvailableSlots({ date: TUESDAY, barberId: "felice", durationMinutes: 25, now: nowBeforeOpening, appointments: [{ barberId: "felice", startsAt: busyStart, endsAt: busyEnd }] });
    expect(felice.map((s) => s.label)).not.toContain("10:00");
    expect(felice.map((s) => s.label)).toContain("10:25");
    const anyone = getAvailableSlots({ date: TUESDAY, barberId: "anyone", durationMinutes: 25, now: nowBeforeOpening, barbers: BARBERS, appointments: [{ barberId: "felice", startsAt: busyStart, endsAt: busyEnd }] });
    expect(anyone.find((s) => s.label === "10:00")).toBeUndefined();
  });
  it("hides a slot when the only chair (Felice) is busy", () => {
    const busyStart = wallTimeToUtc(TUESDAY, "11:00");
    const busyEnd = wallTimeToUtc(TUESDAY, "11:25");
    const anyone = getAvailableSlots({
      date: TUESDAY, barberId: "anyone", durationMinutes: 25, now: nowBeforeOpening,
      appointments: [
        { barberId: "felice", startsAt: busyStart, endsAt: busyEnd },
      ],
    });
    expect(anyone.map((s) => s.label)).not.toContain("11:00");
  });

  it("a 30 min booking at 10:00 blocks overlapping starts; anyone has no alternate chair", () => {
    const busyStart = wallTimeToUtc(TUESDAY, "10:00");
    const busyEnd = wallTimeToUtc(TUESDAY, "10:30");
    const appointments = [{ barberId: "felice" as const, startsAt: busyStart, endsAt: busyEnd }];
    const felice = getAvailableSlots({
      date: TUESDAY,
      barberId: "felice",
      durationMinutes: 30,
      now: nowBeforeOpening,
      appointments,
      fullSearch: true,
    }).map((s) => s.label);
    expect(felice).not.toContain("10:00");
    expect(felice).not.toContain("10:15");
    expect(felice).toContain("10:30");
    const anyone = getAvailableSlots({
      date: TUESDAY,
      barberId: "anyone",
      durationMinutes: 30,
      now: nowBeforeOpening,
      appointments,
      fullSearch: true,
    });
    expect(anyone.find((s) => s.label === "10:00")).toBeUndefined();
    expect(anyone.find((s) => s.label === "10:30")).toMatchObject({
      available: true,
      booked: false,
      barberId: "felice",
    });
  });

  it("keeps the chair free when a cancelled booking is not in the busy list", () => {
    const busyStart = wallTimeToUtc(TUESDAY, "10:00");
    const busyEnd = wallTimeToUtc(TUESDAY, "10:25");
    const occupied = getAvailableSlots({
      date: TUESDAY,
      barberId: "felice",
      durationMinutes: 25,
      now: nowBeforeOpening,
      appointments: [{ barberId: "felice", startsAt: busyStart, endsAt: busyEnd }],
    });
    expect(occupied.map((s) => s.label)).not.toContain("10:00");
    const afterCancel = getAvailableSlots({
      date: TUESDAY,
      barberId: "felice",
      durationMinutes: 25,
      now: nowBeforeOpening,
      appointments: [],
    });
    expect(afterCancel.map((s) => s.label)).toContain("10:00");
  });
});

describe("getScheduleSlots occupancy grid", () => {
  it("omits taken starts (free-windows: no invented booked micro-slots)", () => {
    const busyStart = wallTimeToUtc(TUESDAY, "10:00");
    const busyEnd = wallTimeToUtc(TUESDAY, "10:25");
    const grid = getAvailableSlots({
      date: TUESDAY,
      barberId: "felice",
      durationMinutes: 25,
      now: nowBeforeOpening,
      appointments: [{ barberId: "felice", startsAt: busyStart, endsAt: busyEnd }],
      fullSearch: true,
    });
    expect(grid.find((s) => s.label === "10:00")).toBeUndefined();
    expect(grid.find((s) => s.label === "10:25")).toMatchObject({
      booked: false,
      available: true,
    });
  });

  it("omits anyone-slot when Felice (only chair) is busy", () => {
    const busyStart = wallTimeToUtc(TUESDAY, "11:00");
    const busyEnd = wallTimeToUtc(TUESDAY, "11:25");
    const oneBusy = getScheduleSlots({
      date: TUESDAY,
      barberId: "anyone",
      durationMinutes: 25,
      now: nowBeforeOpening,
      appointments: [{ barberId: "felice", startsAt: busyStart, endsAt: busyEnd }],
      fullSearch: true,
    });
    // Free-windows engine: no invented booked micro-slot — start simply absent.
    expect(oneBusy.find((s) => s.label === "11:00")).toBeUndefined();
    const busy = getAvailableSlots({
      date: TUESDAY,
      barberId: "anyone",
      durationMinutes: 25,
      now: nowBeforeOpening,
      appointments: [
        { barberId: "felice", startsAt: busyStart, endsAt: busyEnd },
      ],
      fullSearch: true,
    });
    expect(busy.find((s) => s.label === "11:00")).toBeUndefined();
  });

  it("does not invent a booked grid on closed days or before opening", () => {
    expect(getScheduleSlots({
      date: SUNDAY,
      barberId: "felice",
      durationMinutes: 25,
      now: nowBeforeOpening,
    })).toEqual([]);
    expect(getScheduleSlots({
      date: MONDAY_PRE_OPENING,
      barberId: "felice",
      durationMinutes: 25,
      now: nowBeforeOpening,
    })).toEqual([]);
    expect(summarizeSchedule("2026-08-29", []).full).toBe(false);
  });
});

describe("getOccupancyGrid", () => {
  it("builds a day × hours table with the same occupied times", () => {
    const grid = getOccupancyGrid({
      date: TUESDAY,
      appointments: [{
        barberId: "felice",
        startsAt: wallTimeToUtc(TUESDAY, "10:00"),
        endsAt: wallTimeToUtc(TUESDAY, "10:25"),
        label: "Mario Rossi",
      }],
    });
    expect(grid[0]?.time).toBe("09:00");
    const ten = grid.find((row) => row.time === "10:00");
    const tenThirty = grid.find((row) => row.time === "10:30");
    expect(ten?.cells.map((c) => c.barberId)).toEqual(["felice"]);
    expect(ten?.cells.find((c) => c.barberId === "felice")).toMatchObject({
      occupied: true,
      label: "Mario Rossi",
      rowSpan: 1,
      skip: false,
    });
    expect(tenThirty?.cells.find((c) => c.barberId === "felice")?.occupied).toBe(false);
    expect(getOccupancyGrid({ date: SUNDAY })).toEqual([]);
    expect(getOccupancyGrid({ date: MONDAY_OPEN })[0]?.time).toBe("15:00");
  });

  it("merges multi-slot visits into one continuous rowspan block", () => {
    const grid = getOccupancyGrid({
      date: TUESDAY,
      appointments: [{
        barberId: "felice",
        startsAt: wallTimeToUtc(TUESDAY, "10:00"),
        endsAt: wallTimeToUtc(TUESDAY, "11:00"),
        label: "Luca Bianchi — Taglio + Barba · 60 min",
      }],
    });
    const ten = grid.find((row) => row.time === "10:00")?.cells.find((c) => c.barberId === "felice");
    const tenThirty = grid.find((row) => row.time === "10:30")?.cells.find((c) => c.barberId === "felice");
    expect(ten).toMatchObject({ occupied: true, rowSpan: 2, skip: false });
    expect(tenThirty).toMatchObject({ occupied: true, skip: true });
  });

  it("marks Non disponibile half-hours with removable blockId", () => {
    const blockId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const grid = getOccupancyGrid({
      date: TUESDAY,
      calendarBlocks: [
        ...CONFIG_CALENDAR_BLOCKS,
        {
          id: blockId,
          date: TUESDAY,
          barberId: "felice",
          start: "10:00",
          end: "10:30",
          label: "Non disponibile",
          kind: "custom",
        },
      ],
    });
    const ten = grid.find((row) => row.time === "10:00")?.cells.find((c) => c.barberId === "felice");
    expect(ten).toMatchObject({
      occupied: true,
      blocked: true,
      label: "Non disponibile",
      blockId,
    });
    const lunch = grid.find((row) => row.time === "13:00")?.cells.find((c) => c.barberId === "felice");
    expect(lunch?.blocked).toBe(true);
    expect(lunch?.blockId).toMatch(/^lunch-/);
  });
});

describe("month calendar", () => {
  it("builds a Monday-first September 2026 grid with closed Sunday only", () => {
    const weeks = monthCalendarWeeks("2026-09-08");
    expect(weeks[0]?.filter(Boolean)[0]?.date).toBe("2026-09-01");
    expect(weeks.flat().find((d) => d?.date === "2026-09-08")).toMatchObject({
      closed: false,
    });
    expect(weeks.flat().find((d) => d?.date === "2026-09-07")).toMatchObject({
      closed: false,
    });
    expect(weeks.flat().find((d) => d?.date === "2026-09-06")).toMatchObject({
      closed: true,
    });
    expect(addMonths("2026-09-01", 1)).toBe("2026-10-01");
    expect(formatItalianMonth("2026-09-08")).toMatch(/settembre/i);
  });
});
