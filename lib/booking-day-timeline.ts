import { ANYONE_BARBER_ID } from "@/lib/catalog";

export type TimelineApiSlot = {
  start: string;
  end: string;
  label: string;
  barberId: string;
  available?: boolean;
  booked?: boolean;
};

export type DayTimeOption = {
  label: string;
  /** Real barber ids free at this wall-clock start. */
  freeBarberIds: string[];
  /** Real barber ids busy/booked at this start. */
  busyBarberIds: string[];
  /** Representative slot payload for booking POST (one free chair). */
  bookSlot: TimelineApiSlot | null;
  fullyBooked: boolean;
};

function isTaken(slot: TimelineApiSlot): boolean {
  return slot.booked === true || slot.available === false;
}

/**
 * Merge per-barber availability into a single day timeline:
 * free times stay selectable; fully booked times stay visible as occupied.
 */
export function buildDayTimeOptions(
  perBarberSlots: { barberId: string; slots: TimelineApiSlot[] }[],
): DayTimeOption[] {
  const real = perBarberSlots.filter((row) => row.barberId !== ANYONE_BARBER_ID);
  const byLabel = new Map<
    string,
    {
      free: TimelineApiSlot[];
      busy: TimelineApiSlot[];
    }
  >();

  for (const row of real) {
    for (const slot of row.slots) {
      const label = slot.label;
      if (!/^\d{2}:\d{2}$/.test(label)) continue;
      let bucket = byLabel.get(label);
      if (!bucket) {
        bucket = { free: [], busy: [] };
        byLabel.set(label, bucket);
      }
      if (isTaken(slot)) bucket.busy.push(slot);
      else bucket.free.push({ ...slot, barberId: row.barberId });
    }
  }

  return [...byLabel.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, bucket]) => {
      const freeBarberIds = [...new Set(bucket.free.map((s) => s.barberId))];
      const busyBarberIds = [...new Set(bucket.busy.map((s) => s.barberId))];
      const fullyBooked = freeBarberIds.length === 0 && busyBarberIds.length > 0;
      return {
        label,
        freeBarberIds,
        busyBarberIds,
        bookSlot: bucket.free[0] || null,
        fullyBooked,
      };
    });
}

/** Staff choices after an orario is picked: free chairs + Chiunque if useful. */
export function barbersForTimeOption(
  option: DayTimeOption | null,
  staff: { id: string; name: string; title?: string }[],
): { id: string; name: string; title?: string; disabled: boolean }[] {
  if (!option) {
    return staff.map((b) => ({ ...b, disabled: true }));
  }
  const free = new Set(option.freeBarberIds);
  const out: { id: string; name: string; title?: string; disabled: boolean }[] = [];
  for (const b of staff) {
    if (b.id === ANYONE_BARBER_ID) {
      out.push({
        ...b,
        disabled: free.size === 0,
        title: b.title || "Primo disponibile tra i liberi",
      });
      continue;
    }
    out.push({
      ...b,
      disabled: !free.has(b.id),
    });
  }
  return out;
}
