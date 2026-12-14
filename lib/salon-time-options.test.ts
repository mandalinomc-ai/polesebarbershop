import { describe, expect, it } from "vitest";
import {
  SALON_TIME_OPTIONS,
  isValidSalonClose,
  isValidSalonOpen,
  normalizeSalonTime,
  salonHoursSaveError,
} from "./salon-time-options";

describe("salon-time-options", () => {
  it("includes half-hours from 06:00 to 23:30", () => {
    expect(SALON_TIME_OPTIONS[0]).toBe("06:00");
    expect(SALON_TIME_OPTIONS.at(-1)).toBe("23:30");
    expect(SALON_TIME_OPTIONS).toContain("09:30");
    expect(SALON_TIME_OPTIONS).not.toContain("00:30");
  });

  it("rejects mobile-corrupted open 00:30", () => {
    expect(isValidSalonOpen("00:30")).toBe(false);
    expect(salonHoursSaveError("00:30", "16:30", "felice")).toMatch(/fuori fascia/);
  });

  it("accepts normal salon hours", () => {
    expect(isValidSalonOpen("09:00")).toBe(true);
    expect(isValidSalonClose("19:00")).toBe(true);
    expect(salonHoursSaveError("09:00", "19:00", "felice")).toBeNull();
  });

  it("normalizes absurd values to a safe fallback", () => {
    expect(normalizeSalonTime("00:30", "09:00")).toBe("09:00");
    expect(normalizeSalonTime("09:17", "09:00")).toBe("09:30");
    expect(normalizeSalonTime("19:00", "09:00")).toBe("19:00");
  });
});
