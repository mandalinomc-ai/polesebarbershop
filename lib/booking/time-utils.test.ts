import { describe, expect, it } from "vitest";
import { formatWallDate, formatWallTime, wallTimeToUtc } from "./time-utils";

describe("Rome wall clock", () => {
  it("keeps the same civil time when formatters are reused", () => {
    const winter = wallTimeToUtc("2026-01-15", "09:30");
    const summer = wallTimeToUtc("2026-07-15", "09:30");
    expect(winter.toISOString()).toBe("2026-01-15T08:30:00.000Z");
    expect(summer.toISOString()).toBe("2026-07-15T07:30:00.000Z");
    expect(formatWallDate(winter)).toBe("2026-01-15");
    expect(formatWallTime(winter)).toBe("09:30");
    expect(formatWallDate(summer)).toBe("2026-07-15");
    expect(formatWallTime(summer)).toBe("09:30");

    for (let i = 0; i < 50; i += 1) {
      expect(formatWallTime(wallTimeToUtc("2026-12-30", "10:00"))).toBe("10:00");
    }
  });
});
