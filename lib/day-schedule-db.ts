/**
 * Persist / load day_schedule_overrides from Supabase.
 */
import {
  buildDayScheduleMap,
  type DayScheduleMap,
  type DayScheduleOverride,
} from "@/lib/day-schedule";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";

type Row = {
  id: string;
  schedule_date: string;
  barber_id: string;
  closed: boolean;
  open_time: string | null;
  close_time: string | null;
};

function hhmm(time: string | null): string | null {
  if (!time) return null;
  return String(time).slice(0, 5);
}

function rowToOverride(row: Row): DayScheduleOverride {
  return {
    id: row.id,
    date: row.schedule_date,
    barberId: row.barber_id,
    closed: Boolean(row.closed),
    open: hhmm(row.open_time),
    close: hhmm(row.close_time),
  };
}

export async function listDayScheduleOverrides(opts?: {
  from?: string;
  to?: string;
  date?: string;
}): Promise<DayScheduleOverride[]> {
  if (!isSupabaseConfigured()) return [];
  const db = getSupabaseAdmin();
  if (!db) return [];
  let q = db
    .from("day_schedule_overrides")
    .select("id, schedule_date, barber_id, closed, open_time, close_time")
    .order("schedule_date", { ascending: true });
  if (opts?.date) q = q.eq("schedule_date", opts.date);
  if (opts?.from) q = q.gte("schedule_date", opts.from);
  if (opts?.to) q = q.lte("schedule_date", opts.to);
  const { data, error } = await q;
  if (error || !data) {
    if (/relation|does not exist|schema cache/i.test(error?.message || "")) return [];
    return [];
  }
  return (data as Row[]).map(rowToOverride);
}

export async function loadDayScheduleMap(opts?: {
  from?: string;
  to?: string;
  date?: string;
}): Promise<DayScheduleMap> {
  return buildDayScheduleMap(await listDayScheduleOverrides(opts));
}

export type DayShiftInput = {
  barberId: string;
  working: boolean;
  open?: string;
  close?: string;
};

/**
 * Replace all overrides for one date with the given shifts.
 * working=false → closed row; working=true → open/close row.
 */
export async function saveDaySchedule(
  date: string,
  shifts: DayShiftInput[],
): Promise<
  | { ok: true; overrides: DayScheduleOverride[] }
  | { ok: false; error: string }
> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, error: "Data non valida." };
  }
  if (!isSupabaseConfigured()) {
    return { ok: false, error: "Database non collegato." };
  }
  const db = getSupabaseAdmin();
  if (!db) return { ok: false, error: "Database non collegato." };

  const normalized: {
    schedule_date: string;
    barber_id: string;
    closed: boolean;
    open_time: string | null;
    close_time: string | null;
  }[] = [];

  for (const s of shifts) {
    const barberId = String(s.barberId || "").trim();
    if (!barberId) continue;
    if (!s.working) {
      normalized.push({
        schedule_date: date,
        barber_id: barberId,
        closed: true,
        open_time: null,
        close_time: null,
      });
      continue;
    }
    const open = String(s.open || "").slice(0, 5);
    const close = String(s.close || "").slice(0, 5);
    if (!/^\d{2}:\d{2}$/.test(open) || !/^\d{2}:\d{2}$/.test(close)) {
      return { ok: false, error: `Orari non validi per ${barberId}.` };
    }
    if (!(close > open)) {
      return { ok: false, error: `La fine deve essere dopo l'inizio (${barberId}).` };
    }
    // Guard against broken mobile time pickers (e.g. 00:30–05:30) wiping fasce.
    if (open < "06:00" || close > "23:30" || open > "22:00") {
      return {
        ok: false,
        error: `Orario fuori fascia salone per ${barberId} (apertura 06:00–22:00, chiusura entro 23:30).`,
      };
    }
    normalized.push({
      schedule_date: date,
      barber_id: barberId,
      closed: false,
      open_time: open,
      close_time: close,
    });
  }

  const { error: delErr } = await db
    .from("day_schedule_overrides")
    .delete()
    .eq("schedule_date", date);
  if (delErr) {
    return {
      ok: false,
      error: /relation|does not exist|schema cache/i.test(delErr.message || "")
        ? "Tabella day_schedule_overrides assente. Esegui la migration 020 in Supabase SQL Editor."
        : delErr.message || "Impossibile aggiornare gli orari.",
    };
  }

  if (!normalized.length) {
    return { ok: true, overrides: [] };
  }

  const { data, error } = await db
    .from("day_schedule_overrides")
    .insert(normalized)
    .select("id, schedule_date, barber_id, closed, open_time, close_time");
  if (error || !data) {
    return {
      ok: false,
      error: error?.message || "Impossibile salvare gli orari del giorno.",
    };
  }
  return { ok: true, overrides: (data as Row[]).map(rowToOverride) };
}

/** Remove all overrides for a date (back to weekly template). */
export async function clearDaySchedule(
  date: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: "Database non collegato." };
  }
  const db = getSupabaseAdmin();
  if (!db) return { ok: false, error: "Database non collegato." };
  const { error } = await db
    .from("day_schedule_overrides")
    .delete()
    .eq("schedule_date", date);
  if (error) {
    return {
      ok: false,
      error: /relation|does not exist|schema cache/i.test(error.message || "")
        ? "Tabella day_schedule_overrides assente. Esegui la migration 020 in Supabase SQL Editor."
        : error.message || "Impossibile ripristinare il giorno.",
    };
  }
  // Also drop date-specific lunch / "nessuna pausa" markers.
  const { clearDayLunchBreak } = await import("@/lib/calendar-blocks-db");
  const lunch = await clearDayLunchBreak(date);
  if (!lunch.ok) return lunch;
  return { ok: true };
}
