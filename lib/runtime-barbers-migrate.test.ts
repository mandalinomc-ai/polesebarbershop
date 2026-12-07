import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("francesco → zair migration guardrails", () => {
  it("runtime-barbers migrates francesco to zair and archives the old id", () => {
    const src = readFileSync(join(process.cwd(), "lib/runtime-barbers.ts"), "utf8");
    expect(src).toMatch(/migrateFrancescoToZair/);
    expect(src).toMatch(/id:\s*"zair"/);
    expect(src).toMatch(/name:\s*"Zair"/);
    expect(src).toMatch(/barber_id:\s*"zair"/);
    expect(src).toMatch(/eq\("id",\s*"francesco"\)/);
    expect(src).toMatch(/active:\s*false/);
  });

  it("availability + find-slot pass runtime barbers into the engine", () => {
    const availability = readFileSync(
      join(process.cwd(), "app/api/availability/route.ts"),
      "utf8",
    );
    const findSlot = readFileSync(
      join(process.cwd(), "app/api/admin/find-slot/route.ts"),
      "utf8",
    );
    const walkIn = readFileSync(join(process.cwd(), "app/api/admin/walk-in/route.ts"), "utf8");
    const bookings = readFileSync(join(process.cwd(), "app/api/bookings/route.ts"), "utf8");
    expect(availability).toMatch(/barbers:\s*runtimeBarbers/);
    expect(findSlot).toMatch(/ensureRuntimeBarbers/);
    expect(findSlot).toMatch(/barbers:\s*runtimeBarbers/);
    expect(walkIn).toMatch(/barbers:\s*runtimeBarbers/);
    expect(bookings).toMatch(/barbers:\s*runtimeBarbers/);
  });

  it("resolveBarbersList is the single fallback used by getScheduleSlots", () => {
    const availability = readFileSync(join(process.cwd(), "lib/availability.ts"), "utf8");
    expect(availability).toMatch(/resolveBarbersList\(input\.barbers\)/);
    expect(availability).not.toMatch(/barbers = BARBERS/);
  });
});
