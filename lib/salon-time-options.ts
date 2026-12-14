/** Half-hour options for gestionale Orari (mobile-safe; no native time spinner). */

/** Normal daytime window starts here — earlier is exclusive/night only. */
export const SALON_STANDARD_MIN = "06:00";

export const SALON_OPEN_MIN = "00:00";
export const SALON_OPEN_MAX = "23:00";
export const SALON_CLOSE_MAX = "23:30";

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function halfHoursFromTo(startMin: number, endMin: number): string[] {
  const out: string[] = [];
  for (let min = startMin; min <= endMin; min += 30) {
    out.push(`${pad(Math.floor(min / 60))}:${pad(min % 60)}`);
  }
  return out;
}

/** Exclusive / night half-hours (00:00–05:30). Not the default list. */
export const SALON_EXCLUSIVE_TIME_OPTIONS: string[] = halfHoursFromTo(0, 5 * 60 + 30);

/** Everyday salon half-hours (06:00–23:30). */
export const SALON_STANDARD_TIME_OPTIONS: string[] = halfHoursFromTo(6 * 60, 23 * 60 + 30);

/** Full set: exclusive + standard (00:00–23:30). */
export const SALON_TIME_OPTIONS: string[] = [
  ...SALON_EXCLUSIVE_TIME_OPTIONS,
  ...SALON_STANDARD_TIME_OPTIONS,
];

function isHalfHourLabel(value: string): boolean {
  return SALON_TIME_OPTIONS.includes(value);
}

/** True for night / fuori-orario picks like 04:00. */
export function isExclusiveSalonTime(value: string): boolean {
  return /^\d{2}:\d{2}$/.test(value) && value < SALON_STANDARD_MIN;
}

export function isValidSalonOpen(open: string): boolean {
  return isHalfHourLabel(open) && open >= SALON_OPEN_MIN && open <= SALON_OPEN_MAX;
}

export function isValidSalonClose(close: string): boolean {
  return isHalfHourLabel(close) && close > SALON_OPEN_MIN && close <= SALON_CLOSE_MAX;
}

/** Snap to nearest half-hour option; fall back if outside salon window. */
export function normalizeSalonTime(raw: string | null | undefined, fallback: string): string {
  const v = String(raw || "").slice(0, 5);
  if (SALON_TIME_OPTIONS.includes(v)) return v;
  if (!/^\d{2}:\d{2}$/.test(v)) return fallback;
  const [hs, ms] = v.split(":");
  const h = Number(hs);
  const m = Number(ms);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallback;
  const total = h * 60 + m;
  const snapped = Math.round(total / 30) * 30;
  if (snapped < 0 || snapped > 23 * 60 + 30) return fallback;
  const label = `${pad(Math.floor(snapped / 60))}:${pad(snapped % 60)}`;
  if (SALON_TIME_OPTIONS.includes(label)) return label;
  return fallback;
}

export function salonHoursSaveError(open: string, close: string, barberId: string): string | null {
  if (!isValidSalonOpen(open) || !isValidSalonClose(close)) {
    return `Orario fuori fascia salone per ${barberId} (apertura ${SALON_OPEN_MIN}–${SALON_OPEN_MAX}, chiusura entro ${SALON_CLOSE_MAX}).`;
  }
  if (!(close > open)) {
    return `La fine deve essere dopo l'inizio (${barberId}).`;
  }
  return null;
}
