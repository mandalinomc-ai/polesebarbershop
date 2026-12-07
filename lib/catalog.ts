import { SITE } from "./site-config";

export type DayHours = { open: string; close: string } | null;

/** JS weekday: 0 Sunday … 6 Saturday. Sunday closed (hours not provided). */
/** Mon 15:00–19:00; Tue–Wed 09:00–19:00; Thu–Sat 09:00–20:00. */
export const SHOP_HOURS: Record<number, DayHours> = {
  0: null,
  1: { open: "15:00", close: "19:00" },
  2: { open: "09:00", close: "19:00" },
  3: { open: "09:00", close: "19:00" },
  4: { open: "09:00", close: "20:00" },
  5: { open: "09:00", close: "20:00" },
  6: { open: "09:00", close: "20:00" },
};

export type ServiceCategory = "capelli" | "barba" | "colore";

export const SERVICE_CATEGORY_LABEL: Record<ServiceCategory, string> = {
  capelli: "Capelli",
  barba: "Barba",
  colore: "Colore & trattamenti",
};

/**
 * Optional servicing → processing → servicing.
 * Only set when real minutes exist — never invent tinture defaults.
 */
export type ServiceProcessing = {
  servicingBeforeMin: number;
  processingMin: number;
  servicingAfterMin: number;
  /** When true, barber is free during processingMin (another cut can fit). */
  barberFreeDuringProcessing?: boolean;
};

export type Service = {
  id: string;
  name: string;
  category: ServiceCategory;
  priceEuro: number;
  priceMaxEuro: number | null;
  isVariablePrice: boolean;
  /**
   * Catalog duration when durationKnown.
   * Booking occupancy uses this (or DB override / gestionale override).
   */
  durationMin: number;
  /** False = listino/booking must not invent a duration. All 10 official services are known. */
  durationKnown: boolean;
  /** When false, service is hidden from public booking (admin can deactivate). */
  active: boolean;
  /**
   * When true: visible in listino but not online-bookable —
   * CTA opens WhatsApp with consulenza message.
   */
  whatsAppOnly?: boolean;
  description: string;
  /**
   * Optional servicing→processing→servicing. Only set when real minutes exist.
   */
  processing?: ServiceProcessing | null;
};

/**
 * Official listino — exactly these 10 bookable services.
 * Prenota ora (calendario online): Taglio Standard, Taglio Bambino, Barba Standard, Barba Pro, Acconciatura.
 * Consulenza WhatsApp (tempi in sede): Taglio Pro + colori/meches/tinture.
 */
export const SERVICES: Service[] = [
  {
    id: "taglio-pro",
    name: "Taglio Pro",
    category: "capelli",
    priceEuro: 25,
    priceMaxEuro: null,
    isVariablePrice: false,
    durationMin: 30,
    durationKnown: true,
    active: true,
    whatsAppOnly: true,
    description: "Shampoo specifico per tipo di capello + Black Mask · consulenza in sede",
  },
  {
    id: "taglio-standard",
    name: "Taglio Standard",
    category: "capelli",
    priceEuro: 15,
    priceMaxEuro: null,
    isVariablePrice: false,
    durationMin: 30,
    durationKnown: true,
    active: true,
    description: "Taglio classico",
  },
  {
    id: "acconciatura",
    name: "Acconciatura",
    category: "capelli",
    priceEuro: 5,
    priceMaxEuro: null,
    isVariablePrice: false,
    durationMin: 10,
    durationKnown: true,
    active: true,
    description: "Solo styling",
  },
  {
    id: "taglio-bambino",
    name: "Taglio Bambino",
    category: "capelli",
    priceEuro: 12,
    priceMaxEuro: null,
    isVariablePrice: false,
    durationMin: 30,
    durationKnown: true,
    active: true,
    description: "Taglio per bambini · 30 min",
  },
  {
    id: "barba-pro",
    name: "Barba Pro",
    category: "barba",
    priceEuro: 15,
    priceMaxEuro: null,
    isVariablePrice: false,
    durationMin: 20,
    durationKnown: true,
    active: true,
    description: "Panno caldo con vaporizzatore + Oli con fragranze",
  },
  {
    id: "barba-standard",
    name: "Barba Standard",
    category: "barba",
    priceEuro: 5,
    priceMaxEuro: null,
    isVariablePrice: false,
    durationMin: 15,
    durationKnown: true,
    active: true,
    description: "Rifinitura / Modellatura classica",
  },
  {
    id: "decolorazione-meches",
    name: "Decolorazione Meches",
    category: "colore",
    priceEuro: 40,
    priceMaxEuro: 100,
    isVariablePrice: true,
    durationMin: 150,
    durationKnown: true,
    active: true,
    whatsAppOnly: true,
    description: "In base a lunghezza, tipo di capello e tempo · consulenza in sede",
  },
  {
    id: "decolorazione-cutanea",
    name: "Decolorazione Cutanea",
    category: "colore",
    priceEuro: 50,
    priceMaxEuro: 120,
    isVariablePrice: true,
    durationMin: 180,
    durationKnown: true,
    active: true,
    whatsAppOnly: true,
    description: "In base a lunghezza e tipo di capello · consulenza in sede",
  },
  {
    id: "tintura-capelli",
    name: "Tintura Capelli",
    category: "colore",
    priceEuro: 10,
    priceMaxEuro: 30,
    isVariablePrice: true,
    durationMin: 30,
    durationKnown: true,
    active: true,
    whatsAppOnly: true,
    description: "Colore capelli · consulenza in sede",
  },
  {
    id: "tintura-barba",
    name: "Tintura Barba",
    category: "colore",
    priceEuro: 5,
    priceMaxEuro: 15,
    isVariablePrice: true,
    durationMin: 20,
    durationKnown: true,
    active: true,
    whatsAppOnly: true,
    description: "Colore barba · consulenza in sede",
  },
];

export const SERVICE_CATEGORIES: ServiceCategory[] = ["capelli", "barba", "colore"];

/** IDs that must never be offered as bookable catalog rows. */
export const UNOFFICIAL_SERVICE_IDS = [
  "razor-taper",
  "skin-fade",
  "combo-classico",
  "combo-sartoriale",
  "consulenza-sede",
  "taglio-sartoriale",
] as const;

export const BOOKABLE_SERVICE_IDS = SERVICES.map((s) => s.id);

/** Public online checkout excludes these — WhatsApp consulenza only. */
export const WHATSAPP_ONLY_SERVICE_IDS = SERVICES.filter((s) => s.whatsAppOnly).map((s) => s.id);

export function isWhatsAppOnlyService(id: string): boolean {
  return WHATSAPP_ONLY_SERVICE_IDS.includes(id);
}

export function onlineBookableServices(services: Service[] = SERVICES): Service[] {
  return services.filter((s) => s.active !== false && !s.whatsAppOnly);
}

/** Expected booking durations for the 10 official services (source of truth seed). */
export const OFFICIAL_DURATION_MIN: Record<string, number> = Object.fromEntries(
  SERVICES.map((s) => [s.id, s.durationMin]),
);

export type Barber = {
  id: string;
  name: string;
  title: string;
  virtual: boolean;
  hours: Record<number, DayHours>;
  /** When false, hidden from public booking / agenda columns. */
  active?: boolean;
};

export const ANYONE_BARBER_ID = "anyone";

export const BARBERS: Barber[] = [
  {
    id: ANYONE_BARBER_ID,
    name: "Felice",
    title: "Poltrona di Felice",
    virtual: true,
    hours: SHOP_HOURS,
  },
  { id: "felice", name: "Felice", title: "Master barber · " + SITE.name, virtual: false, hours: SHOP_HOURS },
];

/** Display name for archived / legacy barber ids still present on old rows. */
export const ARCHIVED_BARBER_LABEL: Record<string, string> = {
  davide: "Davide (archiviato)",
  francesco: "Francesco (archiviato)",
};

/** Populated by loadRuntimeBarbers() — DB staff + seed. */
let runtimeBarbersOverlay: Barber[] | null = null;

export function setRuntimeBarbersOverlay(barbers: Barber[] | null) {
  runtimeBarbersOverlay = barbers;
}

export function getRuntimeBarbersOverlay(): Barber[] | null {
  return runtimeBarbersOverlay;
}

/**
 * Resolve the barber list for scheduling / agenda.
 * `undefined` → runtime DB overlay (if loaded) → seed BARBERS.
 * Pass an explicit array only when tests or callers want a fixed roster.
 */
export function resolveBarbersList(override?: Barber[]): Barber[] {
  return override ?? runtimeBarbersOverlay ?? BARBERS;
}

export function getService(id: string) {
  return SERVICES.find((s) => s.id === id);
}

function barbersSource(override?: Barber[]): Barber[] {
  return resolveBarbersList(override);
}

export function getBarber(id: string, barbers?: Barber[]) {
  return barbersSource(barbers).find((b) => b.id === id);
}
export function barberDisplayName(id: string, barbers?: Barber[]): string {
  return getBarber(id, barbers)?.name || ARCHIVED_BARBER_LABEL[id] || id;
}
export function getRealBarbers(barbers?: Barber[]) {
  return barbersSource(barbers).filter((b) => !b.virtual && b.active !== false);
}

export function isBookableServiceId(id: string): boolean {
  const s = getService(id);
  return Boolean(s && s.active !== false);
}

export function resolveServices(ids: string[]): Service[] | null {
  const unique = [...new Set(ids)];
  if (!unique.length) return null;
  const found = unique.map((id) => getService(id));
  if (found.some((s) => !s || s.active === false)) return null;
  return found as Service[];
}

export function formatPrice(service: Service): string {
  if (service.isVariablePrice && service.priceMaxEuro != null) {
    return `${service.priceEuro}–${service.priceMaxEuro} €`;
  }
  if (service.priceEuro === 0) return "Gratuita";
  return `${service.priceEuro} €`;
}

export function formatPriceRange(service: Service): string {
  return formatPrice(service);
}

/** Public listino / booking label — expected duration, not a guarantee. */
export function formatDuration(service: Service): string {
  if (!service.durationKnown || !(service.durationMin > 0)) return "—";
  return `Durata prevista: ${service.durationMin} min`;
}

/** Short duration for compact UI (chips, summaries). */
export function formatDurationShort(service: Service): string {
  if (!service.durationKnown || !(service.durationMin > 0)) return "—";
  return `${service.durationMin} min`;
}

export function totalsForServices(services: Service[]) {
  const durationMin = services.reduce((sum, s) => sum + s.durationMin, 0);
  const priceEuro = services.reduce((sum, s) => sum + s.priceEuro, 0);
  const priceMaxEuro = services.reduce((sum, s) => sum + (s.priceMaxEuro ?? s.priceEuro), 0);
  const isVariable = services.some((s) => s.isVariablePrice);
  const names = services.map((s) => s.name).join(" + ");
  const durationKnown = services.every((s) => s.durationKnown);
  const durationLabel = durationKnown
    ? `Durata prevista: ${durationMin} min`
    : "—";
  const priceLabel = isVariable
    ? priceMaxEuro > priceEuro
      ? `${priceEuro}–${priceMaxEuro} €`
      : `${priceEuro} €`
    : priceEuro === 0
      ? "Gratuita"
      : `${priceEuro} €`;
  return { durationMin, priceEuro, priceMaxEuro, isVariable, names, priceLabel, durationLabel, durationKnown };
}

/** Online booking requires every selected service to have a known catalog duration. */
export function servicesAreOnlineBookable(services: Service[]): boolean {
  return (
    services.length > 0 &&
    services.every((s) => s.durationKnown && s.active !== false && !s.whatsAppOnly)
  );
}

/**
 * Block reason for online booking when a selection cannot proceed.
 * Empty selection → null (UI stays silent; Continua stays disabled).
 * Never uses engine jargon (n/d, inventata, durationUnknown).
 */
export function onlineBookingBlockReason(services: Service[]): string | null {
  if (!services.length) return null;
  const inactive = services.filter((s) => s.active === false);
  if (inactive.length) {
    return `Servizio non disponibile: ${inactive.map((s) => s.name).join(", ")}.`;
  }
  const waOnly = services.filter((s) => s.whatsAppOnly);
  if (waOnly.length) {
    return `Prenotabile solo via WhatsApp: ${waOnly.map((s) => s.name).join(", ")}.`;
  }
  const unknown = services.filter((s) => !s.durationKnown);
  if (!unknown.length) return null;
  return "Uno o più servizi non sono prenotabili online. Scegline altri o chiama il salone.";
}
