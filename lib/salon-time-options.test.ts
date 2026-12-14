import { describe, expect, it } from "vitest";
import {
  SALON_EXCLUSIVE_TIME_OPTIONS,
  SALON_STANDARD_TIME_OPTIONS,
  SALON_TIME_OPTIONS,
  isExclusiveSalonTime,
  isValidSalonClose,
  isValidSalonOpen,
  normalizeSalonTime,
  salonHoursSaveError,
} from "./salon-time-options";

describe("salon-time-options", () => {
  it("splits exclusive night hours from the standard daytime list", () => {
    expect(SALON_EXCLUSIVE_TIME_OPTIONS[0]).toBe("00:00");
    expect(SALON_EXCLUSIVE_TIME_OPTIONS.at(-1)).toBe("05:30");
    expect(SALON_EXCLUSIVE_TIME_OPTIONS).toContain("04:00");
    expect(SALON_STANDARD_TIME_OPTIONS[0]).toBe("06:00");
    expect(SALON_STANDARD_TIME_OPTIONS.at(-1)).toBe("23:30");
    expect(SALON_STANDARD_TIME_OPTIONS).not.toContain("04:00");
    expect(SALON_TIME_OPTIONS[0]).toBe("00:00");
    expect(SALON_TIME_OPTIONS.at(-1)).toBe("23:30");
  });

  it("flags 04:00 as exclusive, not normal", () => {
    expect(isExclusiveSalonTime("04:00")).toBe(true);
    expect(isExclusiveSalonTime("04:30")).toBe(true);
    expect(isExclusiveSalonTime("05:30")).toBe(true);
    expect(isExclusiveSalonTime("06:00")).toBe(false);
    expect(isExclusiveSalonTime("09:00")).toBe(false);
  });

  it("accepts exclusive open like 04:00 when saving a special day", () => {
    expect(isValidSalonOpen("04:00")).toBe(true);
    expect(salonHoursSaveError("04:00", "12:00", "felice")).toBeNull();
    expect(salonHoursSaveError("00:30", "16:30", "felice")).toBeNull();
  });

  it("accepts normal salon hours", () => {
    expect(isValidSalonOpen("09:00")).toBe(true);
    expect(isValidSalonClose("19:00")).toBe(true);
    expect(salonHoursSaveError("09:00", "19:00", "felice")).toBeNull();
  });

  it("accepts full-day span 00:00–23:30", () => {
    expect(salonHoursSaveError("00:00", "23:30", "felice")).toBeNull();
    expect(isValidSalonOpen("23:00")).toBe(true);
    expect(isValidSalonClose("23:30")).toBe(true);
    expect(salonHoursSaveError("23:00", "23:30", "zair")).toBeNull();
  });

  it("rejects close before open and open past 23:00", () => {
    expect(salonHoursSaveError("19:00", "09:00", "felice")).toMatch(/dopo l'inizio/);
    expect(isValidSalonOpen("23:30")).toBe(false);
    expect(salonHoursSaveError("23:30", "23:30", "felice")).toMatch(/fuori fascia|dopo l'inizio/);
  });

  it("normalizes absurd values to a safe fallback", () => {
    expect(normalizeSalonTime("04:00", "09:00")).toBe("04:00");
    expect(normalizeSalonTime("00:30", "09:00")).toBe("00:30");
    expect(normalizeSalonTime("09:17", "09:00")).toBe("09:30");
    expect(normalizeSalonTime("19:00", "09:00")).toBe("19:00");
    expect(normalizeSalonTime("25:99", "09:00")).toBe("09:00");
  });
});
