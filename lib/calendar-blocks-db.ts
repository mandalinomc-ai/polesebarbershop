/**
 * Load optional calendar_blocks from Supabase and merge with CONFIG_CALENDAR_BLOCKS.
 * Additive / read-only — never mutates appointments.
 */
import {
  CONFIG_CALENDAR_BLOCKS,
  SHOP_HOURS_BLOCK_LABEL,
  SUPPRESS_WEEKDAY_LUNCH_LABEL,
  isLunchBlock,
  type CalendarBlock,
} from "@/lib/booking/calendar-blocks";
import {
  isOperatorOfflineBlock,
  isRealOperatorId,
  OPERATOR_OFFLINE_LABEL,
  shopHoursForDate,
} from "@/lib/operator-offline";
import { loadDayScheduleMap } from "@/lib/day-schedule-db";
import { weekdayOfIsoDate } from "@/lib/day-schedule";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";

export type DayLunchState = {
  enabled: boolean;
  start: string;
  end: string;
  /** True when a date-specific lunch / suppress row exists in DB. */
  customized: boolean;
};

type BlockRow = {
  id: string;
  block_date: string | null;
  weekday: number | null;
  barber_id: string | null;
  start_time: string;
  end_time: string;
  kind: string;
  label: string | null;
};

function hhmm(time: string): string {
  // Postgres time may be "13:00:00"
  return String(time || "").slice(0, 5);
}

function rowToBlock(row: BlockRow): CalendarBlock {
  return {
    id: row.id,
    date: row.block_date,
    weekday: row.weekday,
    barberId: row.barber_id,
    start: hhmm(row.start_time),
    end: hhmm(row.end_time),
    kind: (row.kind as CalendarBlock["kind"]) || "custom",
    label: row.label || undefined,
  };
}

/** Config lunch + DB custom blocks. Falls back to config-only if table missing. */
export async function loadMergedCalendarBlocks(): Promise<CalendarBlock[]> {
  if (!isSupabaseConfigured()) return [...CONFIG_CALENDAR_BLOCKS];
  const db = getSupabaseAdmin();
  if (!db) return [...CONFIG_CALENDAR_BLOCKS];
  try {
    const { data, error } = await db
      .from("calendar_blocks")
      .select("id, block_date, weekday, barber_id, start_time, end_time, kind, label")
      .order("created_at", { ascending: true });
    if (error || !data) return [...CONFIG_CALENDAR_BLOCKS];
    const fromDb = (data as BlockRow[])
      .map(rowToBlock)
      // Legacy __shop_hours__ rows encode open hours, not busy time.
      // Keep SUPPRESS_WEEKDAY_LUNCH_LABEL markers — blocksForDate needs them
      // to drop weekly CONFIG/DB lunch when Orari sets «Nessuna pausa».
      .filter((b) => b.label !== SHOP_HOURS_BLOCK_LABEL);
    return [...CONFIG_CALENDAR_BLOCKS, ...fromDb];
  } catch {
    return [...CONFIG_CALENDAR_BLOCKS];
  }
}

export async function listDbCalendarBlocks(): Promise<CalendarBlock[]> {
  if (!isSupabaseConfigured()) return [];
  const db = getSupabaseAdmin();
  if (!db) return [];
  const { data, error } = await db
    .from("calendar_blocks")
    .select("id, block_date, weekday, barber_id, start_time, end_time, kind, label")
    .order("block_date", { ascending: true });
  if (error || !data) return [];
  return (data as BlockRow[])
    .map(rowToBlock)
    .filter((b) => b.label !== SHOP_HOURS_BLOCK_LABEL);
}

export async function insertCalendarBlock(input: {
  date: string;
  start: string;
  end: string;
  barberId?: string | null;
  label?: string;
  kind?: CalendarBlock["kind"];
}): Promise<{ ok: true; block: CalendarBlock } | { ok: false; error: string }> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: "Database non collegato." };
  }
  const db = getSupabaseAdmin();
  if (!db) return { ok: false, error: "Database non collegato." };
  const start = input.start.slice(0, 5);
  const end = input.end.slice(0, 5);
  if (!(end > start)) {
    return { ok: false, error: "L'orario di fine deve essere dopo l'inizio." };
  }
  const payload = {
    block_date: input.date,
    weekday: null,
    barber_id: input.barberId || null,
    start_time: start,
    end_time: end,
    kind: input.kind || "custom",
    label: input.label || "Blocco orario",
  };
  const { data, error } = await db
    .from("calendar_blocks")
    .insert(payload)
    .select("id, block_date, weekday, barber_id, start_time, end_time, kind, label")
    .single();
  if (error || !data) {
    return {
      ok: false,
      error:
        /relation|does not exist|schema cache/i.test(error?.message || "")
          ? "Tabella calendar_blocks assente. Esegui la migration 008 in Supabase SQL Editor."
          : error?.message || "Impossibile salvare il blocco.",
    };
  }
  return { ok: true, block: rowToBlock(data as BlockRow) };
}

export async function deleteCalendarBlock(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: "Database non collegato." };
  }
  const db = getSupabaseAdmin();
  if (!db) return { ok: false, error: "Database non collegato." };
  const { error } = await db.from("calendar_blocks").delete().eq("id", id);
  if (error) return { ok: false, error: error.message || "Eliminazione non riuscita." };
  return { ok: true };
}

function isDayLunchManagedBlock(b: CalendarBlock, date: string): boolean {
  if (b.date !== date) return false;
  return isLunchBlock(b) || b.label === SUPPRESS_WEEKDAY_LUNCH_LABEL;
}

/** Default lunch for editor: DB date row, else weekly CONFIG (13–14 on open weekdays). */
export async function getDayLunchState(date: string): Promise<DayLunchState> {
  const defaults = { enabled: false, start: "13:00", end: "14:00", customized: false };
  const wd = weekdayOfIsoDate(date);
  const weekly = CONFIG_CALENDAR_BLOCKS.find((b) => b.weekday === wd && isLunchBlock(b));
  if (weekly) {
    defaults.enabled = true;
    defaults.start = weekly.start;
    defaults.end = weekly.end;
  }
  const blocks = await listDbCalendarBlocks();
  const day = blocks.filter((b) => isDayLunchManagedBlock(b, date));
  if (!day.length) return defaults;
  const lunch = day.find((b) => isLunchBlock(b));
  if (lunch) {
    return { enabled: true, start: lunch.start, end: lunch.end, customized: true };
  }
  if (day.some((b) => b.label === SUPPRESS_WEEKDAY_LUNCH_LABEL)) {
    return { enabled: false, start: defaults.start, end: defaults.end, customized: true };
  }
  return defaults;
}

async function clearDayLunchManagedBlocks(date: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const blocks = await listDbCalendarBlocks();
  for (const b of blocks.filter((x) => isDayLunchManagedBlock(x, date))) {
    const del = await deleteCalendarBlock(b.id);
    if (!del.ok) return del;
  }
  return { ok: true };
}

/**
 * Persist lunch for one civil date (all chairs).
 * enabled=true → date lunch block (overrides weekly CONFIG).
 * enabled=false → suppress weekly lunch for that date only.
 */
export async function setDayLunchBreak(input: {
  date: string;
  enabled: boolean;
  start?: string;
  end?: string;
}): Promise<{ ok: true; lunch: DayLunchState } | { ok: false; error: string }> {
  const cleared = await clearDayLunchManagedBlocks(input.date);
  if (!cleared.ok) return cleared;

  if (input.enabled) {
    const start = (input.start || "13:00").slice(0, 5);
    const end = (input.end || "14:00").slice(0, 5);
    if (!(end > start)) {
      return { ok: false, error: "La pausa pranzo deve avere fine dopo l'inizio." };
    }
    const inserted = await insertCalendarBlock({
      date: input.date,
      start,
      end,
      barberId: null,
      label: "Pausa pranzo",
      kind: "lunch",
    });
    if (!inserted.ok) return inserted;
    return { ok: true, lunch: { enabled: true, start, end, customized: true } };
  }

  const marker = await insertCalendarBlock({
    date: input.date,
    start: "00:00",
    end: "00:01",
    barberId: null,
    label: SUPPRESS_WEEKDAY_LUNCH_LABEL,
    kind: "custom",
  });
  if (!marker.ok) return marker;
  return {
    ok: true,
    lunch: { enabled: false, start: input.start || "13:00", end: input.end || "14:00", customized: true },
  };
}

export async function clearDayLunchBreak(
  date: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return clearDayLunchManagedBlocks(date);
}

/**
 * Full-day offline for a real barber (Felice / team).
 * Uses calendar_blocks so public availability + gestionale share the same source.
 *
 * Touches ONLY «Operatore offline» day blocks — never half-hour «Non disponibile».
 * offline=true  → replace any existing Operatore offline with one closed day block.
 * offline=false → remove Operatore offline only (Non disponibile slots stay).
 */
export async function setOperatorOfflineDay(input: {
  date: string;
  barberId: string;
  offline: boolean;
}): Promise<
  | { ok: true; offline: boolean; block?: CalendarBlock; removed: number }
  | { ok: false; error: string }
> {
  if (!isRealOperatorId(input.barberId)) {
    return { ok: false, error: "Seleziona un barbiere reale." };
  }
  const daySchedules = await loadDayScheduleMap({ date: input.date });
  const hours = shopHoursForDate(input.date, daySchedules, input.barberId);
  if (!hours) {
    return {
      ok: false,
      error:
        "Nessun orario per questo barbiere in questa data. Imposta i turni dal calendario Orari.",
    };
  }
  if (!isSupabaseConfigured()) {
    return { ok: false, error: "Database non collegato." };
  }

  const existing = await listDbCalendarBlocks();
  // Only Operatore offline / closed day markers — leave Non disponibile alone.
  const toRemove = existing.filter((b) =>
    isOperatorOfflineBlock(b, input.date, input.barberId),
  );
  for (const b of toRemove) {
    const del = await deleteCalendarBlock(b.id);
    if (!del.ok) return del;
  }

  if (!input.offline) {
    return { ok: true, offline: false, removed: toRemove.length };
  }

  const result = await insertCalendarBlock({
    date: input.date,
    start: hours.open,
    end: hours.close,
    barberId: input.barberId,
    label: OPERATOR_OFFLINE_LABEL,
    kind: "closed",
  });
  if (!result.ok) return result;
  return { ok: true, offline: true, block: result.block, removed: toRemove.length };
}
