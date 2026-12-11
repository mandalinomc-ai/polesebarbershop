import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdminRequest } from "@/lib/admin-auth";
import {
  clearDaySchedule,
  listDayScheduleOverrides,
  saveDaySchedule,
} from "@/lib/day-schedule-db";
import {
  defaultEditorShifts,
  templateHoursForDate,
} from "@/lib/day-schedule";
import { buildDayScheduleMap } from "@/lib/day-schedule";
import { ensureRuntimeBarbers } from "@/lib/runtime-barbers";
import { revalidateBookingPaths } from "@/lib/revalidate-booking";
import { flattenZodError } from "@/lib/validations";
import { formatItalianDate, monthCalendarWeeks, startOfMonth } from "@/lib/availability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const saveSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shifts: z
    .array(
      z.object({
        barberId: z.string().min(1),
        working: z.boolean(),
        open: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        close: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      }),
    )
    .min(1),
});

const clearSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reset: z.literal(true),
});

/** Month calendar + overrides, or single-day editor payload. */
export async function GET(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: "Non autorizzato." }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const date = searchParams.get("date") || "";
  const month = searchParams.get("month") || "";

  const barbers = await ensureRuntimeBarbers();

  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const overrides = await listDayScheduleOverrides({ date });
    const map = buildDayScheduleMap(overrides);
    return NextResponse.json({
      date,
      template: templateHoursForDate(date),
      hasOverride: overrides.length > 0,
      overrides,
      shifts: defaultEditorShifts(date, barbers, map),
    });
  }

  const monthStart = /^\d{4}-\d{2}-\d{2}$/.test(month)
    ? startOfMonth(month)
    : startOfMonth(new Date().toISOString().slice(0, 10));
  const { y, m } = (() => {
    const [yy, mm] = monthStart.split("-").map(Number);
    return { y: yy!, m: mm! };
  })();
  const daysInMonth = new Date(Date.UTC(y, m, 0, 12, 0, 0)).getUTCDate();
  const monthEnd = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
  const overrides = await listDayScheduleOverrides({ from: monthStart, to: monthEnd });
  const map = buildDayScheduleMap(overrides);
  const overrideDates = new Set(overrides.map((o) => o.date));

  const weeks = monthCalendarWeeks(monthStart).map((week) =>
    week.map((cell) => {
      if (!cell) return null;
      const closed = (() => {
        const real = barbers.filter((b) => !b.virtual && b.active !== false);
        return !real.some((b) => {
          const o = map[cell.date]?.[b.id];
          if (o !== undefined) return o !== null;
          return templateHoursForDate(cell.date) !== null;
        });
      })();
      return {
        date: cell.date,
        closed,
        hasOverride: overrideDates.has(cell.date),
        label: formatItalianDate(cell.date),
      };
    }),
  );

  return NextResponse.json({
    month: monthStart,
    overrides,
    weeks,
  });
}

/** Save day shifts (replace) or reset to weekly template. */
export async function PUT(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: "Non autorizzato." }, { status: 401 });
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Richiesta non valida." }, { status: 400 });
  }

  const clearParsed = clearSchema.safeParse(raw);
  if (clearParsed.success) {
    const result = await clearDaySchedule(clearParsed.data.date);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 503 });
    revalidateBookingPaths();
    return NextResponse.json({ ok: true, date: clearParsed.data.date, reset: true });
  }

  const parsed = saveSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: flattenZodError(parsed.error) }, { status: 400 });
  }
  const result = await saveDaySchedule(parsed.data.date, parsed.data.shifts);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 503 });
  revalidateBookingPaths();
  return NextResponse.json({
    ok: true,
    date: parsed.data.date,
    overrides: result.overrides,
  });
}
