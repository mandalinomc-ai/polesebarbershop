import { describe, expect, it } from "vitest";
import { BARBERS, SHOP_HOURS } from "@/lib/catalog";
import {
  buildDayScheduleMap,
  resolveHoursForBarber,
  resolveShopClosed,
  templateHoursForDate,
} from "@/lib/day-schedule";
import { getAvailableSlots, isClosedDay } from "@/lib/availability";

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
});
