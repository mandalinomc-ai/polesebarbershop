import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  ANYONE_BARBER_ID,
  BARBERS,
  SHOP_HOURS,
  setRuntimeBarbersOverlay,
  type Barber,
} from "@/lib/catalog";
import {
  defaultPublicBarberId,
  publicBookingBarbers,
} from "@/lib/public-booking-barbers";
import {
  SHOP_HOURS_BLOCK_LABEL,
  blocksForDate,
  CONFIG_CALENDAR_BLOCKS,
} from "@/lib/booking/calendar-blocks";
import { getAvailableSlots } from "@/lib/availability";
import { SALON_UTENSILI_PHOTOS, SALON_BRAND_PHOTOS } from "@/lib/salon-photos";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

describe("public site lock — booking barbers", () => {
  it("exposes Chiunque first when two real chairs are active", () => {
    const team: Barber[] = [
      ...BARBERS,
      {
        id: "zair",
        name: "Zair",
        title: "Barber",
        virtual: false,
        hours: SHOP_HOURS,
        active: true,
      },
    ];
    setRuntimeBarbersOverlay(team);
    try {
      const list = publicBookingBarbers();
      expect(list[0]?.id).toBe(ANYONE_BARBER_ID);
      expect(list[0]?.name).toBe("Chiunque");
      expect(list.map((b) => b.id)).toEqual(["anyone", "felice", "zair"]);
      expect(defaultPublicBarberId()).toBe(ANYONE_BARBER_ID);
    } finally {
      setRuntimeBarbersOverlay(null);
    }
  });

  it("catalog route and booking wizard are wired to Chiunque defaults", () => {
    const catalog = read("app/api/catalog/route.ts");
    expect(catalog).toMatch(/publicBookingBarbers/);
    const flow = read("components/booking/FreshaBookingFlow.tsx");
    expect(flow).toMatch(/defaultPublicBarberId/);
    expect(flow).toMatch(/publicBookingBarbers/);
    expect(flow).not.toMatch(/useState\("felice"\)/);
    expect(flow).toMatch(/emptyDayRedirectNote|Nessun orario libero il/);
    expect(flow).toMatch(/freeSlotCount|availableCount/);
    expect(flow).toMatch(/\["Servizio", "Data", "Orario", "Barbiere"/);
  });
});

describe("public site lock — orari / fasce", () => {
  it("keeps Nessuna pausa marker in merged calendar load", () => {
    const db = read("lib/calendar-blocks-db.ts");
    expect(db).toMatch(/filter\(\(b\) => b\.label !== SHOP_HOURS_BLOCK_LABEL\)/);
    expect(db).toMatch(/Keep SUPPRESS_WEEKDAY_LUNCH_LABEL/);
  });

  it("never treats legacy __shop_hours__ rows as busy", () => {
    const tuesday = "2026-09-22";
    const poisoned = [
      ...CONFIG_CALENDAR_BLOCKS,
      {
        id: "legacy-open",
        weekday: 2,
        start: "09:00",
        end: "20:00",
        kind: "custom" as const,
        label: SHOP_HOURS_BLOCK_LABEL,
      },
    ];
    expect(
      blocksForDate(tuesday, poisoned, "felice").some(
        (b) => b.label === SHOP_HOURS_BLOCK_LABEL,
      ),
    ).toBe(false);
    const slots = getAvailableSlots({
      date: tuesday,
      barberId: "felice",
      durationMinutes: 30,
      now: new Date("2026-09-01T10:00:00Z"),
      minNoticeMinutes: 0,
      fullSearch: true,
      calendarBlocks: poisoned,
    });
    expect(slots.length).toBeGreaterThan(8);
    expect(slots.some((s) => s.label === "09:00")).toBe(true);
  });

  it("day-schedule save validates open/close against salon half-hours", () => {
    const db = read("lib/day-schedule-db.ts");
    expect(db).toMatch(/salonHoursSaveError/);
    const opts = read("lib/salon-time-options.ts");
    expect(opts).toMatch(/00:00/);
    expect(opts).toMatch(/23:30/);
    expect(opts).toMatch(/Orario fuori fascia salone/);
  });

  it("Hours calendar uses select pickers (no mobile type=time)", () => {
    const hours = read("components/gestionale/HoursCalendarPanel.tsx");
    expect(hours).toMatch(/TimeSelect/);
    expect(hours).toMatch(/SALON_STANDARD_TIME_OPTIONS/);
    expect(hours).toMatch(/SALON_EXCLUSIVE_TIME_OPTIONS/);
    expect(hours).toMatch(/Orario esclusivo/);
    expect(hours).not.toMatch(/type=["']time["']/);
  });

  it("Hours calendar + day-schedule API stay in the gestionale", () => {
    expect(existsSync(join(root, "components/gestionale/HoursCalendarPanel.tsx"))).toBe(
      true,
    );
    expect(existsSync(join(root, "app/api/admin/day-schedule/route.ts"))).toBe(true);
    const panel = read("components/gestionale/GestionalePanel.tsx");
    expect(panel).toMatch(/HoursCalendarPanel/);
    expect(panel).toMatch(/id: "orari"/);
  });
});

describe("public site lock — homepage media", () => {
  it("keeps Il nuovo salone strip and photo assets", () => {
    const landing = read("components/site/LandingSections.tsx");
    expect(landing).toMatch(/SalonLocaleStrip/);
    const aboutIdx = landing.indexOf('id="about"');
    const saloneIdx = landing.indexOf("<SalonLocaleStrip");
    const reelsIdx = landing.indexOf("<VideoReelGrid");
    expect(aboutIdx).toBeGreaterThan(-1);
    expect(saloneIdx).toBeGreaterThan(aboutIdx);
    expect(reelsIdx).toBeGreaterThan(saloneIdx);
    expect(SALON_UTENSILI_PHOTOS.length).toBeGreaterThanOrEqual(7);
    expect(SALON_BRAND_PHOTOS.length).toBeGreaterThanOrEqual(2);
    for (const photo of [...SALON_UTENSILI_PHOTOS, ...SALON_BRAND_PHOTOS]) {
      expect(existsSync(join(root, "public", photo.src.replace(/^\//, "")))).toBe(
        true,
      );
    }
    const chrome = read("components/site/Chrome.tsx");
    expect(chrome).toMatch(/href: "\/#salone", label: "Il salone"/);
  });

  it("keeps booking + listino on the homepage", () => {
    const landing = read("components/site/LandingSections.tsx");
    expect(landing).toMatch(/FreshaBookingFlow/);
    expect(landing).toMatch(/ServiceListino/);
    expect(landing).toMatch(/id="prenota"/);
  });
});
