import {
  ANYONE_BARBER_ID,
  getBarber,
  getRealBarbers,
  type Barber,
} from "@/lib/catalog";

export type PublicBookingBarber = {
  id: string;
  name: string;
  title: string;
};

/**
 * Public booking staff list.
 * With 2+ real chairs, Chiunque (anyone) comes first so clients always see
 * free slots on any open chair — never a silent empty day on one barber.
 */
export function publicBookingBarbers(barbers?: Barber[]): PublicBookingBarber[] {
  const real = getRealBarbers(barbers).map((b) => ({
    id: b.id,
    name: b.name,
    title: b.title,
  }));
  if (real.length <= 1) return real;
  const anyone = getBarber(ANYONE_BARBER_ID, barbers);
  return [
    {
      id: ANYONE_BARBER_ID,
      name: anyone?.name === "Felice" ? "Chiunque" : anyone?.name || "Chiunque",
      title:
        anyone && anyone.name !== "Felice"
          ? anyone.title
          : "Primo disponibile",
    },
    ...real,
  ];
}

export function defaultPublicBarberId(barbers?: Barber[]): string {
  const list = publicBookingBarbers(barbers);
  const anyone = list.find((b) => b.id === ANYONE_BARBER_ID);
  return anyone?.id || list[0]?.id || ANYONE_BARBER_ID;
}
