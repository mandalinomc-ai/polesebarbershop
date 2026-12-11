import { SHOP_HOURS, getBarber, getRealBarbers } from "@/lib/catalog";
import type { CalendarBlock } from "@/lib/booking/calendar-blocks";
import {
  resolveHoursForBarber,
  templateHoursForDate,
  type DayScheduleMap,
} from "@/lib/day-schedule";

/** Stable label stored on calendar_blocks for full-day operator offline. */
export const OPERATOR_OFFLINE_LABEL = "Operatore offline";

export function isRealOperatorId(barberId: string): boolean {
  const b = getBarber(barberId);
  return Boolean(b && !b.virtual);
}

export function shopHoursForDate(
  date: string,
  daySchedules?: DayScheduleMap | null,
  barberId?: string,
): { open: string; close: string } | null {
  if (barberId) {
    const barber = getBarber(barberId);
    if (barber) {
      return resolveHoursForBarber(barber, date, daySchedules);
    }
  }
  const template = templateHoursForDate(date);
  if (template) return template;
  // Special open day: any override with hours opens the shop window.
  const day = daySchedules?.[date];
  if (day) {
    let openMin: number | null = null;
    let closeMin: number | null = null;
    for (const hours of Object.values(day)) {
      if (!hours) continue;
      const o = Number(hours.open.slice(0, 2)) * 60 + Number(hours.open.slice(3, 5));
      const c = Number(hours.close.slice(0, 2)) * 60 + Number(hours.close.slice(3, 5));
      openMin = openMin == null ? o : Math.min(openMin, o);
      closeMin = closeMin == null ? c : Math.max(closeMin, c);
    }
    if (openMin != null && closeMin != null && closeMin > openMin) {
      const fmt = (m: number) =>
        `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      return { open: fmt(openMin), close: fmt(closeMin) };
    }
  }
  const wd = new Date(`${date}T12:00:00`).getDay();
  return SHOP_HOURS[wd] ?? null;
}

/**
 * Full-day offline marker only («Operatore offline» / closed barber day).
 * Half-hour «Non disponibile» blocks are separate and never count as day offline.
 */
export function isOperatorOfflineBlock(
  block: Pick<CalendarBlock, "label" | "kind" | "barberId" | "date">,
  date: string,
  barberId?: string,
): boolean {
  if (block.date !== date) return false;
  if (barberId && block.barberId && block.barberId !== barberId) return false;
  if (barberId && !block.barberId) return false;
  return (
    block.label === OPERATOR_OFFLINE_LABEL ||
    (block.kind === "closed" && Boolean(block.barberId))
  );
}

/** True only when an Operatore offline day block exists — not for Non disponibile slots. */
export function isBarberOfflineOnDate(
  blocks: CalendarBlock[],
  date: string,
  barberId: string,
): boolean {
  return blocks.some((b) => isOperatorOfflineBlock(b, date, barberId));
}

export function offlineOperatorsForDate(
  blocks: CalendarBlock[],
  date: string,
): { barberId: string; blockId: string }[] {
  const out: { barberId: string; blockId: string }[] = [];
  for (const b of getRealBarbers()) {
    const hit = blocks.find((block) => isOperatorOfflineBlock(block, date, b.id));
    if (!hit) continue;
    out.push({ barberId: hit.barberId || b.id, blockId: hit.id });
  }
  return out;
}
