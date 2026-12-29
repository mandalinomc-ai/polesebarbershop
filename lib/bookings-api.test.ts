import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/bookings/route";
import { DELETE, GET } from "@/app/api/bookings/[token]/route";
import { resetRateLimitStore } from "./rate-limit";

const ENV_KEYS = [
  "SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SECRET_KEY",
  "GMAIL_USER",
  "GMAIL_APP_PASSWORD",
];

let ipCounter = 0;

function withoutCloud() {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    resetRateLimitStore();
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });
  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    resetRateLimitStore();
  });
}

/** Open weekday far enough ahead of wall-clock so getFirstBookableDate does not 400. */
function futureOpenTuesday(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 14);
  // Advance to Tuesday (UTC weekday 2 ≈ civil Tue for midday Rome dates)
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    serviceIds: ["taglio-standard"],
    barberId: "felice",
    date: futureOpenTuesday(),
    startTime: "09:30",
    firstName: "Mario",
    lastName: "Rossi",
    email: "mario@example.com",
    phone: "+393331112233",
    gdprConsent: true,
    ...overrides,
  };
}

async function postBooking(body: unknown) {
  ipCounter += 1;
  return POST(
    new Request("http://localhost/api/bookings", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `203.0.113.${ipCounter % 200}`,
      },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/bookings", () => {
  withoutCloud();
  it("rejects missing GDPR consent (Zod, server-side)", async () => {
    const res = await postBooking(payload({ gdprConsent: false }));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toMatch(/informativa privacy/i);
  });

  it("rejects Razor Taper and Skin Fade as bookable leftover services", async () => {
    expect((await postBooking(payload({ serviceIds: ["razor-taper"] }))).status).toBe(400);
    expect((await postBooking(payload({ serviceIds: ["skin-fade"] }))).status).toBe(400);
  });

  it("rejects unknown leftover services such as Taglio sartoriale", async () => {
    const res = await postBooking(payload({ serviceIds: ["taglio-sartoriale"] }));
    expect(res.status).toBe(400);
  });

  it("rejects booking when appointments source of truth is unavailable", async () => {
    const res = await postBooking(payload());
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error: string };
    expect(json.error).toMatch(/calendario|database|riprova/i);
  });

  it("rejects GDPR and unofficial services before calendar checks", async () => {
    expect((await postBooking(payload({ gdprConsent: false }))).status).toBe(400);
    expect((await postBooking(payload({ serviceIds: ["razor-taper"] }))).status).toBe(400);
  });

  it("silently accepts honeypot spam without hitting the calendar", async () => {
    const res = await postBooking(payload({ website: "http://spam.example" }));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok?: boolean; persisted?: boolean; honeypot?: boolean };
    expect(json.ok).toBe(true);
    expect(json.persisted).toBe(false);
    expect(json.honeypot).toBe(true);
  });
});

describe("POST /api/bookings — validation (no calendar)", () => {
  withoutCloud();
  it("rejects missing GDPR consent (Zod, server-side)", async () => {
    const res = await postBooking(payload({ gdprConsent: false }));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toMatch(/informativa privacy/i);
  });

  it("rejects Razor Taper and Skin Fade as bookable leftover services", async () => {
    expect((await postBooking(payload({ serviceIds: ["razor-taper"] }))).status).toBe(400);
    expect((await postBooking(payload({ serviceIds: ["skin-fade"] }))).status).toBe(400);
  });

  it("rejects unknown leftover services such as Taglio sartoriale", async () => {
    const res = await postBooking(payload({ serviceIds: ["taglio-sartoriale"] }));
    expect(res.status).toBe(400);
  });
});

/* ICS VALARM / Dante 44 covered in lib/ics.test.ts when calendar is available. */

describe("GET/DELETE /api/bookings/[token]", () => {
  withoutCloud();
  it("exposes Italian manage/cancel endpoints even without Supabase", async () => {
    const token = "a".repeat(48);
    const ctx = { params: Promise.resolve({ token }) };
    const getRes = await GET(new Request(`http://localhost/api/bookings/${token}`), ctx);
    expect(getRes.status).toBe(503);
    const delRes = await DELETE(
      new Request(`http://localhost/api/bookings/${token}`, { method: "DELETE" }),
      ctx,
    );
    expect(delRes.status).toBe(503);
    const json = (await delRes.json()) as { error: string };
    expect(json.error).toMatch(/prenotazione|database/i);
  });

  it("rejects a short manage token as non valido", async () => {
    const ctx = { params: Promise.resolve({ token: "short" }) };
    const getRes = await GET(new Request("http://localhost/api/bookings/short"), ctx);
    expect(getRes.status).toBe(400);
    const json = (await getRes.json()) as { error: string };
    expect(json.error).toMatch(/token non valido/i);
    const delRes = await DELETE(
      new Request("http://localhost/api/bookings/short", { method: "DELETE" }),
      ctx,
    );
    expect(delRes.status).toBe(400);
  });
});
