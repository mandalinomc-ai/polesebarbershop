import { NextResponse } from "next/server";
import {
  addDays,
  getFirstBookableDate,
  listOpenDayChips,
} from "@/lib/availability";
import { loadDayScheduleMap } from "@/lib/day-schedule-db";
import { ensureRuntimeBarbers } from "@/lib/runtime-barbers";
import { BOOKING_HORIZON_DAYS, BOOKING_UI_DAYS } from "@/lib/site-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Public open-day chips including special one-off openings. */
export async function GET(request: Request) {
  const countRaw = Number(new URL(request.url).searchParams.get("count") || BOOKING_UI_DAYS);
  const count = Math.min(
    Math.max(Number.isFinite(countRaw) ? Math.floor(countRaw) : BOOKING_UI_DAYS, 1),
    BOOKING_UI_DAYS + 14,
  );
  const barbers = await ensureRuntimeBarbers();
  const from = getFirstBookableDate();
  const to = addDays(from, Math.min(BOOKING_HORIZON_DAYS, count * 3 + 21));
  const daySchedules = await loadDayScheduleMap({ from, to });
  const days = listOpenDayChips(count, new Date(), daySchedules, barbers);
  return NextResponse.json({ days, firstBookableDate: from });
}
