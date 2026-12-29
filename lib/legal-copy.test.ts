import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const privacy = readFileSync("app/privacy-policy/page.tsx", "utf8");
const booking = readFileSync("components/booking/FreshaBookingFlow.tsx", "utf8");
const bookingsRoute = readFileSync("app/api/bookings/route.ts", "utf8");
const cron = readFileSync("app/api/cron/keep-alive/route.ts", "utf8");

describe("public legal copy", () => {
  it("names the live host and does not publish internal compliance notes", () => {
    expect(privacy).toContain("Aruba Cloud");
    expect(privacy).not.toMatch(/Vercel/);
    expect(privacy).not.toMatch(/DPO|registro trattamenti|lacune documentali/i);
    expect(privacy).toMatch(/WhatsApp/);
    expect(privacy).toMatch(/10 anni/);
    expect(privacy).not.toMatch(/24 mesi/);
    expect(privacy).toMatch(/Non è un consenso/);
  });

  it("asks the customer to confirm they read the privacy notice", () => {
    expect(booking).toContain("Ho letto l&apos;informativa privacy");
    expect(booking).not.toMatch(/Acconsento al trattamento/);
  });

  it("returns the real booking email result", () => {
    expect(bookingsRoute).toContain("emailSent: Boolean(mail.customer.ok && !mail.customer.skipped)");
    expect(bookingsRoute).not.toMatch(/emailSent: true/);
  });

  it("runs retention only when the cron secret is configured", () => {
    expect(cron).toContain("cron_secret_required");
    expect(cron).toContain("runRetentionCleanup");
    expect(cron).toContain("runOwnerMail");
  });
});
