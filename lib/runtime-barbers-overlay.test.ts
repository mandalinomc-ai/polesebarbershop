import { afterEach, describe, expect, it } from "vitest";
import {
  BARBERS,
  SHOP_HOURS,
  setRuntimeBarbersOverlay,
  resolveBarbersList,
  getRealBarbers,
  type Barber,
} from "./catalog";
import {
  getAvailableSlots,
  getOccupancyGrid,
  getScheduleSlots,
  wallTimeToUtc,
} from "./availability";

const TUESDAY = "2026-09-08";
const nowBeforeOpening = wallTimeToUtc("2026-08-31", "09:00");

const ZAIR: Barber = {
  id: "zair",
  name: "Zair",
  title: "Barber · Felice Polese Barber Shop",
  virtual: false,
  hours: SHOP_HOURS,
  active: true,
};

const ROSTER: Barber[] = [
  ...BARBERS.filter((b) => b.id !== "anyone"),
  ZAIR,
  BARBERS.find((b) => b.id === "anyone")!,
];

afterEach(() => {
  setRuntimeBarbersOverlay(null);
});

describe("runtime barbers overlay → booking", () => {
  it("resolveBarbersList uses overlay when no explicit roster is passed", () => {
    expect(resolveBarbersList().map((b) => b.id)).toEqual(["anyone", "felice"]);
    setRuntimeBarbersOverlay(ROSTER);
    expect(resolveBarbersList().map((b) => b.id)).toEqual(["felice", "zair", "anyone"]);
    expect(resolveBarbersList(BARBERS).map((b) => b.id).sort()).toEqual(
      ["anyone", "felice"].sort(),
    );
  });

  it("getScheduleSlots finds Zair slots via overlay without passing barbers=", () => {
    setRuntimeBarbersOverlay(ROSTER);
    const slots = getScheduleSlots({
      date: TUESDAY,
      barberId: "zair",
      durationMinutes: 30,
      now: nowBeforeOpening,
      fullSearch: true,
    });
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((s) => s.barberId === "zair")).toBe(true);
    expect(slots.some((s) => s.available)).toBe(true);
  });

  it("without overlay, unknown staff id yields empty (seed has only Felice)", () => {
    const slots = getScheduleSlots({
      date: TUESDAY,
      barberId: "zair",
      durationMinutes: 30,
      now: nowBeforeOpening,
      fullSearch: true,
    });
    expect(slots).toEqual([]);
  });

  it("anyone can assign Zair when Felice is busy at that start", () => {
    setRuntimeBarbersOverlay(ROSTER);
    const busyStart = wallTimeToUtc(TUESDAY, "10:00");
    const busyEnd = wallTimeToUtc(TUESDAY, "10:30");
    const anyone = getAvailableSlots({
      date: TUESDAY,
      barberId: "anyone",
      durationMinutes: 30,
      now: nowBeforeOpening,
      fullSearch: true,
      appointments: [{ barberId: "felice", startsAt: busyStart, endsAt: busyEnd }],
    });
    const ten = anyone.find((s) => s.label === "10:00");
    expect(ten?.available).toBe(true);
    expect(ten?.barberId).toBe("zair");
  });

  it("occupancy grid shows a column for Zair when overlay is loaded", () => {
    setRuntimeBarbersOverlay(ROSTER);
    const grid = getOccupancyGrid({ date: TUESDAY });
    expect(grid[0]?.cells.map((c) => c.barberId)).toEqual(["felice", "zair"]);
    expect(getRealBarbers().map((b) => b.id)).toEqual(["felice", "zair"]);
  });
});
