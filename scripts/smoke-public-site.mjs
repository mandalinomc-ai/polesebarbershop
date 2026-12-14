#!/usr/bin/env node
/**
 * Post-deploy / pre-release smoke for the public .it site.
 * Usage: BASE_URL=https://felicepolesebarbershop.it node scripts/smoke-public-site.mjs
 * Exit 0 only if every critical check passes.
 */
const BASE = (process.env.BASE_URL || "https://felicepolesebarbershop.it").replace(
  /\/$/,
  "",
);

function fail(msg) {
  console.error(`FAIL  ${msg}`);
  process.exitCode = 1;
}
function ok(msg) {
  console.log(`OK    ${msg}`);
}

async function getJson(path) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { res, json, text };
}

function nextOpenIso(from = new Date()) {
  // Prefer a mid-week day at least 1 day ahead (avoid "today almost closed").
  const d = new Date(from);
  for (let i = 1; i <= 10; i += 1) {
    const t = new Date(d);
    t.setUTCDate(d.getUTCDate() + i);
    const wd = t.getUTCDay(); // 0 Sun
    if (wd === 0) continue;
    const y = t.getUTCFullYear();
    const m = String(t.getUTCMonth() + 1).padStart(2, "0");
    const day = String(t.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  return null;
}

async function main() {
  console.log(`Smoke → ${BASE}`);

  // Homepage markers
  {
    const res = await fetch(`${BASE}/`, { cache: "no-store" });
    const html = await res.text();
    if (!res.ok) fail(`GET / → ${res.status}`);
    else ok(`GET / → ${res.status}`);
    for (const needle of [
      'id="prenota"',
      'id="salone"',
      'id="gallery"',
      "Il nuovo salone",
      "FreshaBookingFlow",
      "taglio-standard",
    ]) {
      // FreshaBookingFlow is client bundle — may not appear as string in HTML.
      if (needle === "FreshaBookingFlow") continue;
      if (!html.includes(needle)) fail(`homepage missing ${needle}`);
      else ok(`homepage has ${needle}`);
    }
  }

  // Salon images
  for (const path of [
    "/assets/images/salone/utensili-01.jpg",
    "/assets/images/salone/logo-muro.jpg",
    "/assets/images/salone/targhetta-apertura.jpg",
  ]) {
    const res = await fetch(`${BASE}${path}`, { method: "HEAD", cache: "no-store" });
    if (!res.ok) fail(`HEAD ${path} → ${res.status}`);
    else ok(`HEAD ${path} → ${res.status}`);
  }

  // Catalog: Chiunque + real chairs
  {
    const { res, json } = await getJson("/api/catalog");
    if (!res.ok || !json) fail(`/api/catalog → ${res.status}`);
    else {
      const ids = (json.barbers || []).map((b) => b.id);
      if (!ids.includes("felice")) fail("catalog missing felice");
      else ok("catalog has felice");
      if (ids.includes("zair") && ids[0] !== "anyone") {
        fail(`catalog with zair must lead with anyone, got ${ids.join(",")}`);
      } else if (ids.includes("anyone")) {
        ok("catalog has Chiunque/anyone first-or-present");
      } else if (!ids.includes("zair")) {
        ok("catalog single-chair mode (no zair) — anyone optional");
      }
      if (!(json.services || []).some((s) => s.id === "taglio-standard")) {
        fail("catalog missing taglio-standard");
      } else ok("catalog has taglio-standard");
    }
  }

  // Availability: anyone on a future open day must have slots
  {
    const date = nextOpenIso();
    const { res, json } = await getJson(
      `/api/availability?date=${date}&barberId=anyone&serviceIds=taglio-standard&summary=0`,
    );
    if (!res.ok || !json) fail(`/api/availability → ${res.status}`);
    else if (json.shopOpen === false) {
      // closed override — try +1 day loop already prefers open weekdays; warn soft
      fail(`availability ${date} shopOpen=false (unexpected for weekday probe)`);
    } else if (!(json.availableCount > 0) || !(json.slots || []).length) {
      fail(
        `availability ${date} anyone availableCount=${json.availableCount} slots=${(json.slots || []).length}`,
      );
    } else {
      ok(
        `availability ${date} anyone → ${json.availableCount} slots (e.g. ${json.slots[0].label})`,
      );
    }
  }

  // Gestionale shell up; day-schedule protected
  {
    const g = await fetch(`${BASE}/gestionale`, { cache: "no-store" });
    if (!g.ok) fail(`/gestionale → ${g.status}`);
    else ok(`/gestionale → ${g.status}`);
    const ds = await fetch(`${BASE}/api/admin/day-schedule`, { cache: "no-store" });
    if (ds.status !== 401 && ds.status !== 403) {
      fail(`/api/admin/day-schedule expected 401/403, got ${ds.status}`);
    } else ok(`/api/admin/day-schedule protected → ${ds.status}`);
  }

  if (process.exitCode) {
    console.error("\nSmoke FAILED — do not ship.");
    process.exit(process.exitCode);
  }
  console.log("\nSmoke PASSED.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
