import { describe, expect, it } from "vitest";
import {
  annualReportYear,
  archiveDue,
  birthdayDue,
  buildOwnerReport,
  milestoneDue,
} from "./owner-mail";

describe("owner mail schedule", () => {
  it("sends birthday wishes on and after 21 November, once a year", () => {
    expect(birthdayDue("2026-11-20", {})).toBeNull();
    expect(birthdayDue("2026-11-21", {})).toBe("birthday-2026");
    expect(birthdayDue("2026-11-25", { "birthday-2026": "sent" })).toBeNull();
  });

  it("sends the previous year report from 2 January", () => {
    expect(annualReportYear("2027-01-01", {})).toBeNull();
    expect(annualReportYear("2027-01-02", {})).toBe(2026);
    expect(annualReportYear("2027-01-10", { "annual-2026": "sent" })).toBeNull();
  });

  it("congratulates once at 10,000 booked appointments", () => {
    expect(milestoneDue(9999, {})).toBeNull();
    expect(milestoneDue(10000, {})).toBe("milestone-10000");
    expect(milestoneDue(10040, { "milestone-10000": "sent" })).toBeNull();
  });

  it("sends the opening archive only once", () => {
    expect(archiveDue({})).toBe("archive-opening");
    expect(archiveDue({ "archive-opening": "sent" })).toBeNull();
  });
});

describe("owner report", () => {
  it("keeps client spend and agenda rows for a later reload", () => {
    const report = buildOwnerReport(
      [
        {
          id: "a1",
          status: "confirmed",
          barber_id: "felice",
          service_ids: ["taglio-standard"],
          services_snapshot: [{ name: "Taglio Standard" }],
          customer_first_name: "Mario",
          customer_last_name: "Rossi",
          customer_email: "mario@example.com",
          customer_phone: "+393331112233",
          starts_at: "2026-09-08T07:00:00.000Z",
          ends_at: "2026-09-08T07:30:00.000Z",
          duration_min: 30,
          price_cents: 1500,
          is_walk_in: false,
          notes: null,
        },
      ],
      "all",
    );
    expect(report.booked).toBe(1);
    expect(report.revenueCents).toBe(1500);
    expect(report.futureCents).toBe(0);
    expect(report.files[0]?.content).toContain("Mario");
    expect(report.files[0]?.content).toContain("15,00");
    expect(report.files[1]?.content).toContain("Taglio Standard");
  });

  it("does not count a future booking or a duplicate row as takings", () => {
    const base = {
      status: "confirmed",
      barber_id: "felice",
      service_ids: ["taglio-standard"],
      services_snapshot: [{ name: "Taglio Standard" }],
      customer_first_name: "Mario",
      customer_last_name: "Rossi",
      customer_email: "mario@example.com",
      customer_phone: "+393331112233",
      duration_min: 30,
      price_cents: 1500,
      is_walk_in: false,
      notes: null,
    };
    const report = buildOwnerReport(
      [
        {
          ...base,
          id: "past",
          starts_at: "2026-09-08T07:00:00.000Z",
          ends_at: "2026-09-08T07:30:00.000Z",
        },
        {
          ...base,
          id: "past-dup",
          starts_at: "2026-09-08T07:00:00.000Z",
          ends_at: "2026-09-08T07:30:00.000Z",
        },
        {
          ...base,
          id: "future",
          starts_at: "2027-03-08T07:00:00.000Z",
          ends_at: "2027-03-08T07:30:00.000Z",
        },
      ],
      "all",
      new Date("2026-12-30T00:00:00.000Z"),
    );
    expect(report.duplicatesDropped).toBe(1);
    expect(report.revenueCents).toBe(1500);
    expect(report.futureCents).toBe(1500);
  });

  it("leaves pending and cancelled appointments out of the report", () => {
    const base = {
      barber_id: "felice",
      service_ids: ["taglio-standard"],
      services_snapshot: [{ name: "Taglio Standard" }],
      customer_first_name: "Mario",
      customer_last_name: "Rossi",
      customer_email: "mario@example.com",
      customer_phone: "+393331112233",
      duration_min: 30,
      price_cents: 1500,
      is_walk_in: false,
      notes: null,
      starts_at: "2026-09-08T07:00:00.000Z",
      ends_at: "2026-09-08T07:30:00.000Z",
    };
    const report = buildOwnerReport(
      [
        { ...base, id: "ok", status: "confirmed" },
        { ...base, id: "wait", status: "pending", customer_phone: "+393339998887" },
        { ...base, id: "gone", status: "cancelled", customer_phone: "+393337776665" },
      ],
      "all",
      new Date("2026-12-30T00:00:00.000Z"),
    );
    expect(report.excludedUnconfirmed).toBe(1);
    expect(report.excludedDeleted).toBe(1);
    expect(report.revenueCents).toBe(1500);
    expect(report.files[1]?.content).toContain("confirmed");
    expect(report.files[1]?.content).not.toContain("pending");
    expect(report.files[1]?.content).not.toContain("cancelled");
  });

  it("always leaves Eugenio Ciullo out of visits and takings", () => {
    const base = {
      barber_id: "felice",
      service_ids: ["taglio-standard"],
      services_snapshot: [{ name: "Taglio Standard" }],
      customer_email: "",
      customer_phone: "+393331112233",
      duration_min: 30,
      price_cents: 1500,
      is_walk_in: false,
      notes: null,
      status: "confirmed",
      starts_at: "2026-09-08T07:00:00.000Z",
      ends_at: "2026-09-08T07:30:00.000Z",
    };
    const report = buildOwnerReport(
      [
        {
          ...base,
          id: "keep",
          customer_first_name: "Mario",
          customer_last_name: "Rossi",
        },
        {
          ...base,
          id: "hide",
          customer_first_name: "Eugenio",
          customer_last_name: "Ciullo",
          customer_phone: "+393339990000",
        },
      ],
      "all",
      new Date("2026-12-30T00:00:00.000Z"),
    );
    expect(report.excludedHidden).toBe(1);
    expect(report.revenueCents).toBe(1500);
    expect(report.files[0]?.content).not.toMatch(/Eugenio|Ciullo/);
    expect(report.files[1]?.content).not.toMatch(/Eugenio|Ciullo/);
  });
});
