import { describe, expect, it } from "vitest";
import {
  ANONYMIZED_FIRST_NAME,
  ANONYMIZED_LAST_NAME,
  anonymizedManageToken,
  appointmentNeedsAnonymization,
  retentionCutoff,
} from "./retention-cleanup";

describe("retention cutoff", () => {
  it("is 10 years before the reference instant", () => {
    const cutoff = retentionCutoff(new Date("2036-12-30T00:00:00.000Z"));
    expect(cutoff.toISOString()).toBe("2026-12-30T00:00:00.000Z");
  });

  it("leaves a 2026 appointment inside the 10-year window in 2026", () => {
    const cutoff = retentionCutoff(new Date("2026-12-30T00:00:00.000Z"));
    expect(new Date("2026-09-07T08:00:00.000Z").getTime()).toBeGreaterThan(cutoff.getTime());
  });
});

describe("appointment anonymization marker", () => {
  it("keeps a named booking until personal fields are cleared", () => {
    expect(
      appointmentNeedsAnonymization({
        id: "appt-1",
        customer_first_name: "Mario",
        customer_last_name: "Rossi",
        customer_email: "mario@example.com",
        customer_phone: "+393331112233",
        notes: "taglio",
        manage_token: "secret-token",
      }),
    ).toBe(true);
  });

  it("skips a row that is already anonymized", () => {
    expect(
      appointmentNeedsAnonymization({
        id: "appt-1",
        customer_first_name: ANONYMIZED_FIRST_NAME,
        customer_last_name: ANONYMIZED_LAST_NAME,
        customer_email: "",
        customer_phone: "",
        notes: null,
        manage_token: anonymizedManageToken("appt-1"),
      }),
    ).toBe(false);
  });
});
