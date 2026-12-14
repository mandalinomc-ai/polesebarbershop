import { describe, expect, it } from "vitest";
import { barbersForTimeOption, buildDayTimeOptions } from "./booking-day-timeline";

describe("buildDayTimeOptions", () => {
  it("marks a time free when any chair is free", () => {
    const options = buildDayTimeOptions([
      {
        barberId: "felice",
        slots: [
          { start: "a", end: "b", label: "12:00", barberId: "felice", available: false, booked: true },
          { start: "c", end: "d", label: "13:00", barberId: "felice", available: true, booked: false },
        ],
      },
      {
        barberId: "zair",
        slots: [
          { start: "e", end: "f", label: "12:00", barberId: "zair", available: true, booked: false },
          { start: "g", end: "h", label: "13:00", barberId: "zair", available: false, booked: true },
        ],
      },
    ]);
    const noon = options.find((o) => o.label === "12:00")!;
    const thirteen = options.find((o) => o.label === "13:00")!;
    expect(noon.fullyBooked).toBe(false);
    expect(noon.freeBarberIds).toEqual(["zair"]);
    expect(thirteen.fullyBooked).toBe(false);
    expect(thirteen.freeBarberIds).toEqual(["felice"]);
  });

  it("marks fully booked when every chair is busy", () => {
    const options = buildDayTimeOptions([
      {
        barberId: "felice",
        slots: [
          { start: "a", end: "b", label: "15:00", barberId: "felice", available: false, booked: true },
        ],
      },
      {
        barberId: "zair",
        slots: [
          { start: "c", end: "d", label: "15:00", barberId: "zair", available: false, booked: true },
        ],
      },
    ]);
    expect(options[0]?.fullyBooked).toBe(true);
    expect(options[0]?.freeBarberIds).toEqual([]);
  });
});

describe("barbersForTimeOption", () => {
  const staff = [
    { id: "anyone", name: "Chiunque", title: "Primo disponibile" },
    { id: "felice", name: "Felice" },
    { id: "zair", name: "Zair" },
  ];

  it("disables busy barbers and keeps Chiunque if someone is free", () => {
    const rows = barbersForTimeOption(
      {
        label: "13:00",
        freeBarberIds: ["zair"],
        busyBarberIds: ["felice"],
        bookSlot: null,
        fullyBooked: false,
      },
      staff,
    );
    expect(rows.find((r) => r.id === "felice")?.disabled).toBe(true);
    expect(rows.find((r) => r.id === "zair")?.disabled).toBe(false);
    expect(rows.find((r) => r.id === "anyone")?.disabled).toBe(false);
  });
});
