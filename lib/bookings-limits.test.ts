import { describe, expect, it } from "vitest";
import {
  getAvailableSlots,
  getLastBookableDate,
  isDateWithinBookingHorizon,
  listBookableDates,
  listOpenDayChips,
  wallTimeToUtc,
} from "./availability";
import {
  BOOKING_HORIZON_DAYS,
  BOOKING_UI_DAYS,
} from "./site-config";

describe("booking capacity policy", () => {
  it("lists many future open days without an artificial total-booking cap", () => {
    const chips = listOpenDayChips(BOOKING_UI_DAYS);
    expect(chips.length).toBe(BOOKING_UI_DAYS);
    expect(BOOKING_UI_DAYS).toBeGreaterThan(16);
    expect(BOOKING_HORIZON_DAYS).toBeGreaterThanOrEqual(BOOKING_UI_DAYS);
  });

  it("month calendar horizon includes Dec 23 from late November", () => {
    const lateNov = wallTimeToUtc("2026-11-28", "10:00");
    const horizonDates = listBookableDates(BOOKING_HORIZON_DAYS, lateNov);
    expect(horizonDates).toContain("2026-12-23");
    expect(isDateWithinBookingHorizon("2026-12-23", lateNov)).toBe(true);
    expect(getLastBookableDate(lateNov) >= "2026-12-23").toBe(true);
    // Short UI chip window must not be the selectable ceiling for the month grid.
    const chips = listOpenDayChips(BOOKING_UI_DAYS, wallTimeToUtc("2026-11-01", "10:00"));
    expect(chips.some((c) => c.date === "2026-12-23")).toBe(false);
  });

  it("generates per-day time slots from shop hours, not a fixed booking quota", () => {
    const slots = getAvailableSlots({
      date: "2026-09-08",
      barberId: "felice",
      durationMinutes: 25,
      // Freeze clock so past civil dates still exercise the engine.
      now: wallTimeToUtc("2026-08-31", "09:00"),
    });
    // Tue 09:00–19:00 with lunch 13:00–14:00, 25-min + 5 buffer, 5-min step
    expect(slots.length).toBeGreaterThan(90);
    expect(slots.length).toBeLessThan(120);
    expect(slots.some((s) => s.label >= "13:00" && s.label < "14:00")).toBe(false);
  });
});
