"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ANYONE_BARBER_ID,
  getBarber,
  SERVICE_CATEGORIES,
  SERVICE_CATEGORY_LABEL,
  SERVICES,
  formatDuration,
  formatPriceRange,
  totalsForServices,
  servicesAreOnlineBookable,
  onlineBookingBlockReason,
  isWhatsAppOnlyService,
  type Service,
} from "@/lib/catalog";
import {
  defaultPublicBarberId,
  publicBookingBarbers,
} from "@/lib/public-booking-barbers";
import {
  WEEKDAY_LABELS_IT,
  addMonths,
  formatItalianDate,
  formatItalianMonth,
  getFirstBookableDate,
  listOpenDayChips,
  monthCalendarWeeks,
  startOfMonth,
} from "@/lib/availability";
import {
  BOOKING_DATE_EVENT,
  BOOKING_SERVICE_EVENT,
  BOOKING_SELECTION_SYNC_EVENT,
  BOOKING_UI_DAYS,
  CANCEL_NOTICE_IT,
  SITE,
  getBookingConfirmWhatsAppUrl,
  getWhatsAppUrl,
  getWhatsAppConsulenzaUrl,
  readBookingDateFromLocation,
  readBookingServiceFromLocation,
} from "@/lib/site-config";
import { normalizeItalianPhone, resolveBookingPhone } from "@/lib/phone";
import {
  CALENDAR_UNAVAILABLE_IT,
  NO_SLOTS_IT,
  publicAvailabilityMessage,
  publicBookingWarnings,
} from "@/lib/booking";
import {
  barbersForTimeOption,
  buildDayTimeOptions,
  type DayTimeOption,
  type TimelineApiSlot,
} from "@/lib/booking-day-timeline";

/** Data first, then orario (liberi/sbarrati), then barbiere libero in quell'ora. */
const STEPS = ["Servizio", "Data", "Orario", "Barbiere", "I tuoi dati", "Conferma"] as const;

type PublicBarber = { id: string; name: string; title?: string };

type ApiSlot = TimelineApiSlot;

type DayOccupancyChip = { full: boolean };

function realStaff(barbers: PublicBarber[]) {
  return barbers.filter((b) => b.id !== ANYONE_BARBER_ID);
}

function initials(name: string) {
  return name
    .split(" ")
    .filter((p) => p !== "&")
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();
}

function downloadIcs(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function FreshaBookingFlow({
  listinoBeside = false,
}: {
  listinoBeside?: boolean;
}) {
  const [step, setStep] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [barberId, setBarberId] = useState(() => defaultPublicBarberId());
  const [staffBarbers, setStaffBarbers] = useState<PublicBarber[]>(() =>
    publicBookingBarbers(),
  );
  const firstBookable = useMemo(() => getFirstBookableDate(), []);
  const [days, setDays] = useState(() => listOpenDayChips(BOOKING_UI_DAYS));
  const [date, setDate] = useState(days[0]?.date || firstBookable);
  const [month, setMonth] = useState(startOfMonth(days[0]?.date || firstBookable));
  const [dayTimeOptions, setDayTimeOptions] = useState<DayTimeOption[]>([]);
  const [dayOccupancy, setDayOccupancy] = useState<Record<string, DayOccupancyChip>>(
    {},
  );
  const [slotsState, setSlotsState] = useState<
    "idle" | "loading" | "error" | "ready"
  >("idle");
  const [slotsWarning, setSlotsWarning] = useState("");
  const emptyDayRedirectNote = useRef<string>("");
  /** Ignore stale /api/availability responses when date/service changes mid-flight. */
  const slotsLoadGen = useRef(0);
  /** Last date we successfully painted Orario for — avoid reload loops. */
  const slotsLoadedDateRef = useRef<string | null>(null);
  /** Date currently being fetched — prevents effect re-entry canceling in-flight loads. */
  const slotsLoadingDateRef = useRef<string | null>(null);
  const lockedStartTimeRef = useRef<string | null>(null);
  const [slot, setSlot] = useState<ApiSlot | null>(null);
  /** HH:MM locked when the client picks an orario — survives slot reloads. */
  const [lockedStartTime, setLockedStartTime] = useState<string | null>(null);
  const selectedTimeOption = useMemo(
    () => dayTimeOptions.find((o) => o.label === lockedStartTime) || null,
    [dayTimeOptions, lockedStartTime],
  );
  const barberChoices = useMemo(
    () => barbersForTimeOption(selectedTimeOption, staffBarbers),
    [selectedTimeOption, staffBarbers],
  );
  const freeSlotCount = useMemo(
    () => dayTimeOptions.filter((o) => !o.fullyBooked).length,
    [dayTimeOptions],
  );
  const bookedSlotCount = useMemo(
    () => dayTimeOptions.filter((o) => o.fullyBooked).length,
    [dayTimeOptions],
  );
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [gdpr, setGdpr] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [success, setSuccess] = useState<{
    manageUrl: string;
    barberName: string;
    ics: string;
    icsFilename: string;
    googleCalendarUrl: string;
    whatsappUrl: string;
    warnings: string[];
    persisted: boolean;
  } | null>(null);

  const selectedServices = useMemo(
    () =>
      selectedIds
        .map((id) => SERVICES.find((s) => s.id === id))
        .filter(Boolean) as Service[],
    [selectedIds],
  );

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(BOOKING_SELECTION_SYNC_EVENT, { detail: selectedIds }),
    );
  }, [selectedIds]);
  const totals = useMemo(
    () => totalsForServices(selectedServices),
    [selectedServices],
  );
  const onlineBlockedReason = useMemo(
    () => onlineBookingBlockReason(selectedServices),
    [selectedServices],
  );
  const barber =
    staffBarbers.find((b) => b.id === barberId) ||
    getBarber(barberId) ||
    null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/catalog", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as {
          barbers?: PublicBarber[];
        };
        if (cancelled || !Array.isArray(json.barbers) || !json.barbers.length) return;
        setStaffBarbers(json.barbers);
        setBarberId((curr) => {
          if (json.barbers!.some((b) => b.id === curr)) return curr;
          return (
            json.barbers!.find((b) => b.id === ANYONE_BARBER_ID)?.id ||
            json.barbers![0]!.id
          );
        });
      } catch {
        /* keep seed barbers */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/open-days?count=${BOOKING_UI_DAYS}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          days?: { date: string; dow: string; day: string }[];
        };
        if (cancelled || !json.days?.length) return;
        setDays(json.days);
        setDate((curr) =>
          json.days!.some((d) => d.date === curr) ? curr : json.days![0]!.date,
        );
        setMonth(startOfMonth(json.days[0]!.date));
      } catch {
        /* keep template open days */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const apply = (iso: string | null) => {
      if (!iso) return;
      if (days.some((d) => d.date === iso)) setDate(iso);
    };
    apply(readBookingDateFromLocation());
    const onPick = (event: Event) => {
      apply((event as CustomEvent<string>).detail);
    };
    window.addEventListener(BOOKING_DATE_EVENT, onPick);
    return () => window.removeEventListener(BOOKING_DATE_EVENT, onPick);
  }, [days]);

  useEffect(() => {
    const apply = (serviceId: string | null, opts?: { replace?: boolean }) => {
      if (!serviceId) return;
      if (!SERVICES.some((s) => s.id === serviceId)) return;
      if (isWhatsAppOnlyService(serviceId)) {
        // WA-only: do not add to cart — open consulenza (listino CTA handles primary path).
        return;
      }
      setSelectedIds((curr) => {
        if (opts?.replace) return [serviceId];
        return curr.includes(serviceId)
          ? curr.filter((x) => x !== serviceId)
          : [...curr, serviceId];
      });
      // Stay on service step so the client can add more before Continua.
      setStep(1);
    };
    apply(readBookingServiceFromLocation(), { replace: true });
    const onPick = (event: Event) => {
      apply((event as CustomEvent<string>).detail);
    };
    const onSync = (event: Event) => {
      const ids = (event as CustomEvent<string[]>).detail;
      if (!Array.isArray(ids)) return;
      const clean = ids.filter(
        (id) => SERVICES.some((s) => s.id === id) && !isWhatsAppOnlyService(id),
      );
      setSelectedIds((curr) => {
        if (curr.join("|") === clean.join("|")) return curr;
        return clean;
      });
      // Do not force step 1 — listino / mini-cart drive calendar via go-calendar.
    };
    window.addEventListener(BOOKING_SERVICE_EVENT, onPick);
    window.addEventListener(BOOKING_SELECTION_SYNC_EVENT, onSync);
    const onGoCalendar = (event: Event) => {
      const detail = (event as CustomEvent<{ ids?: string[] }>).detail;
      const fromEvent = Array.isArray(detail?.ids)
        ? detail.ids.filter(
            (id) => SERVICES.some((s) => s.id === id) && !isWhatsAppOnlyService(id),
          )
        : [];
      if (fromEvent.length) {
        setSelectedIds(fromEvent);
        // Sync: date/calendar step immediately — no microtask race with selection sync.
        setStep(2);
        return;
      }
      // Legacy callers without ids: advance only if wizard already has bookable selection.
      setSelectedIds((curr) => {
        const services = SERVICES.filter((s) => curr.includes(s.id));
        if (curr.length && servicesAreOnlineBookable(services)) {
          queueMicrotask(() => setStep(2));
        }
        return curr;
      });
    };
    window.addEventListener("polese-booking-go-calendar", onGoCalendar);
    return () => {
      window.removeEventListener(BOOKING_SERVICE_EVENT, onPick);
      window.removeEventListener(BOOKING_SELECTION_SYNC_EVENT, onSync);
      window.removeEventListener("polese-booking-go-calendar", onGoCalendar);
    };
  }, []);

  const loadSlots = useCallback(async () => {
    if (!date || totals.durationMin <= 0 || onlineBlockedReason) return;
    const gen = ++slotsLoadGen.current;
    const requestDate = date;
    slotsLoadingDateRef.current = requestDate;
    // Only show the blocking "Caricamento…" when we have nothing for this day yet.
    // Do not clear dayTimeOptions here — that re-triggered the load effect in a loop.
    if (slotsLoadedDateRef.current !== requestDate) {
      setSlotsState("loading");
    }
    setSlotsWarning("");
    try {
      const redirectNote = emptyDayRedirectNote.current;
      emptyDayRedirectNote.current = "";
      const chairs = realStaff(staffBarbers);
      if (!chairs.length) {
        setDayTimeOptions([]);
        slotsLoadingDateRef.current = null;
        setSlotsState("error");
        setSlotsWarning(CALENDAR_UNAVAILABLE_IT);
        return;
      }
      const summaryDates = days.map((d) => d.date).join(",");
      const fetchOne = async (id: string, withSummary: boolean) => {
        const params = new URLSearchParams({
          date: requestDate,
          barberId: id,
          serviceIds: selectedIds.join(","),
          duration: String(totals.durationMin),
        });
        // summaryDates is expensive — only for Chiunque occupancy chips.
        if (withSummary) params.set("summaryDates", summaryDates);
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 20000);
        try {
          const res = await fetch(`/api/availability?${params.toString()}`, {
            signal: controller.signal,
          });
          const json = (await res.json()) as {
            slots?: ApiSlot[];
            days?: { date: string; full?: boolean; availableCount?: number }[];
            error?: string;
            warning?: string;
            sourceUnavailable?: boolean;
          };
          return { res, json, id };
        } finally {
          window.clearTimeout(timer);
        }
      };

      // Progressive merge: paint as each chair returns (slow chairs must not block UI).
      const chairSlots = new Map<string, ApiSlot[]>();
      const paint = () => {
        if (gen !== slotsLoadGen.current) return;
        const options = buildDayTimeOptions(
          [...chairSlots.entries()].map(([barberId, slots]) => ({
            barberId,
            slots,
          })),
        );
        setDayTimeOptions(options);
        const locked = lockedStartTimeRef.current;
        setSlot((curr) => {
          const want = locked || curr?.label;
          if (!want) return curr;
          const match = options.find((o) => o.label === want && o.bookSlot);
          if (match?.bookSlot) return match.bookSlot;
          if (locked && curr) return curr;
          return null;
        });
        if (options.length) {
          slotsLoadedDateRef.current = requestDate;
          setSlotsState("ready");
        }
        return options;
      };

      const chairFetches = chairs.map(async (b) => {
        try {
          const row = await fetchOne(b.id, false);
          if (gen !== slotsLoadGen.current) return row;
          if (row.res.ok && !row.json.sourceUnavailable) {
            chairSlots.set(
              b.id,
              Array.isArray(row.json.slots) ? row.json.slots : [],
            );
            paint();
          }
          return row;
        } catch {
          return {
            res: { ok: false } as Response,
            json: { sourceUnavailable: true },
            id: b.id,
          };
        }
      });

      // Occupancy chips in background — never block Orario on summaryDates.
      void fetchOne(ANYONE_BARBER_ID, true)
        .then((anyone) => {
          if (gen !== slotsLoadGen.current) return;
          if (!Array.isArray(anyone.json.days)) return;
          const next: Record<string, DayOccupancyChip> = {};
          for (const row of anyone.json.days) {
            if (row?.date) next[row.date] = { full: Boolean(row.full) };
          }
          setDayOccupancy(next);
        })
        .catch(() => {
          /* occupancy is optional */
        });

      const chairRows = await Promise.all(chairFetches);
      if (gen !== slotsLoadGen.current) return;

      if (
        chairRows.every((r) => !r.res.ok || r.json.sourceUnavailable) ||
        chairSlots.size === 0
      ) {
        setDayTimeOptions([]);
        slotsLoadedDateRef.current = null;
        slotsLoadingDateRef.current = null;
        setSlotsState("error");
        const fail = chairRows.find((r) => !r.res.ok || r.json.sourceUnavailable);
        setSlotsWarning(
          publicAvailabilityMessage(fail?.json.warning || fail?.json.error) ||
            CALENDAR_UNAVAILABLE_IT,
        );
        return;
      }

      const options = paint() || [];
      const freeLabels = options.filter((o) => !o.fullyBooked);
      if (freeLabels.length === 0 && !lockedStartTimeRef.current) {
        const nextChip = days.find((d) => d.date > requestDate);
        if (nextChip?.date) {
          emptyDayRedirectNote.current = `Nessun orario libero il ${formatItalianDate(requestDate)}. Ti mostriamo ${formatItalianDate(nextChip.date)}.`;
          slotsLoadedDateRef.current = null;
          slotsLoadingDateRef.current = null;
          setDayTimeOptions([]);
          setSlot(null);
          setSlotsState("loading");
          setDate(nextChip.date);
          setMonth(startOfMonth(nextChip.date));
          return;
        }
      }

      setSlotsWarning(redirectNote || "");
      slotsLoadedDateRef.current = requestDate;
      slotsLoadingDateRef.current = null;
      setSlotsState("ready");
    } catch {
      if (gen !== slotsLoadGen.current) return;
      setDayTimeOptions([]);
      slotsLoadedDateRef.current = null;
      slotsLoadingDateRef.current = null;
      setSlotsState("error");
      setSlotsWarning(CALENDAR_UNAVAILABLE_IT);
    }
  }, [
    date,
    totals.durationMin,
    selectedIds,
    days,
    onlineBlockedReason,
    staffBarbers,
  ]);

  useEffect(() => {
    lockedStartTimeRef.current = lockedStartTime;
  }, [lockedStartTime]);

  useEffect(() => {
    // Load once per date/service — never key off dayTimeOptions.length (reload loop).
    if (step < 2 || totals.durationMin <= 0 || onlineBlockedReason) return;
    if (slotsLoadedDateRef.current === date) return;
    if (slotsLoadingDateRef.current === date) return;
    void loadSlots();
  }, [
    step,
    date,
    selectedIds.join("|"),
    loadSlots,
    totals.durationMin,
    onlineBlockedReason,
  ]);

  useEffect(() => {
    setSlot(null);
    setLockedStartTime(null);
    lockedStartTimeRef.current = null;
    slotsLoadedDateRef.current = null;
    slotsLoadingDateRef.current = null;
    setDayTimeOptions([]);
    setSlotsState("loading");
  }, [date, selectedIds.join("|")]);

  useEffect(() => {
    // If the chosen barber is busy at the locked time, fall back to a free chair / Chiunque.
    if (!selectedTimeOption || !lockedStartTime) return;
    const free = new Set(selectedTimeOption.freeBarberIds);
    if (barberId === ANYONE_BARBER_ID && free.size > 0) return;
    if (free.has(barberId)) return;
    const next =
      staffBarbers.find((b) => b.id === ANYONE_BARBER_ID && free.size > 0)?.id ||
      selectedTimeOption.freeBarberIds[0] ||
      barberId;
    if (next !== barberId) setBarberId(next);
    if (selectedTimeOption.bookSlot) setSlot(selectedTimeOption.bookSlot);
  }, [selectedTimeOption, lockedStartTime, barberId, staffBarbers]);

  useEffect(() => {
    setMonth(startOfMonth(date));
  }, [date]);

  function toggleService(id: string) {
    if (isWhatsAppOnlyService(id)) return;
    setSelectedIds((curr) =>
      curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id],
    );
  }

  function canContinue(): boolean {
    if (step === 1) {
      return selectedIds.length > 0 && servicesAreOnlineBookable(selectedServices);
    }
    if (step === 2) return Boolean(date);
    if (step === 3) {
      return Boolean(
        lockedStartTime &&
          selectedTimeOption &&
          !selectedTimeOption.fullyBooked &&
          selectedTimeOption.freeBarberIds.length > 0,
      );
    }
    if (step === 4) {
      if (!barberId || !selectedTimeOption) return false;
      if (barberId === ANYONE_BARBER_ID) {
        return selectedTimeOption.freeBarberIds.length > 0;
      }
      return selectedTimeOption.freeBarberIds.includes(barberId);
    }
    if (step === 5) {
      return (
        firstName.trim().length > 1 &&
        lastName.trim().length > 1 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
        Boolean(resolveBookingPhone(phone)) &&
        gdpr
      );
    }
    if (step === 6) {
      return Boolean(lockedStartTime || slot?.label);
    }
    return true;
  }

  async function confirm() {
    const startTime = lockedStartTime || slot?.label || "";
    if (!startTime) {
      setSubmitError("Seleziona di nuovo l'orario e riprova.");
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceIds: selectedIds,
          barberId,
          date,
          startTime,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: email.trim(),
          phone: resolveBookingPhone(phone) || phone,
          gdprConsent: true,
          // Never send honeypot from the UI — browser autofill on hidden
          // "website" fields was silently accepting without saving the booking.
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        manageUrl?: string;
        barberName?: string;
        ics?: string;
        icsFilename?: string;
        googleCalendarUrl?: string;
        warnings?: string[];
        persisted?: boolean;
        honeypot?: boolean;
        customerWhatsAppUrl?: string | null;
        salonWhatsAppUrl?: string | null;
      };
      if (!res.ok && !json.ics) {
        setSubmitError(
          publicAvailabilityMessage(json.error) ||
            "Prenotazione non riuscita.",
        );
        if (res.status === 409) {
          setLockedStartTime(null);
          setSlot(null);
          void loadSlots();
          setStep(3);
        }
        return;
      }
      if (json.honeypot || (res.ok && json.persisted === false && !json.ics)) {
        setSubmitError("Prenotazione non riuscita. Riprova tra un momento.");
        return;
      }
      const bookingWhatsAppUrl = getBookingConfirmWhatsAppUrl({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: resolveBookingPhone(phone) || phone.trim(),
        email: email.trim(),
        service: totals.names,
        dateLabel: formatItalianDate(date),
        timeLabel: startTime,
        barberName: json.barberName || barber?.name || "",
        priceLabel: totals.priceLabel,
        durationMin: totals.durationMin > 0 ? totals.durationMin : undefined,
        manageUrl: json.manageUrl,
      });
      setSuccess({
        manageUrl: json.manageUrl || "#",
        barberName: json.barberName || barber?.name || "",
        ics: json.ics || "",
        icsFilename: json.icsFilename || "polese-barbershop.ics",
        googleCalendarUrl: json.googleCalendarUrl || "",
        whatsappUrl:
          json.salonWhatsAppUrl ||
          json.customerWhatsAppUrl ||
          bookingWhatsAppUrl,
        warnings: publicBookingWarnings(
          json.warnings || (json.error ? [json.error] : []),
        ),
        persisted: Boolean(json.persisted),
      });
    } catch {
      setSubmitError(CALENDAR_UNAVAILABLE_IT);
    } finally {
      setSubmitting(false);
    }
  }

  function onPrimary() {
    if (step < 6) {
      if (!canContinue()) return;
      setStep((s) => s + 1);
      return;
    }
    if (!canContinue()) {
      setSubmitError("Seleziona di nuovo l'orario e riprova.");
      return;
    }
    void confirm();
  }

  if (success) {
    return (
      <div className="fresha-booking" id="booking-wizard">
        <div className="fresha-body success-box">
          <h3 className="font-serif">Prenotazione confermata</h3>
          <p className="prose">
            Ecco il riepilogo della prenotazione confermata. Ti aspettiamo in
            salone all&apos;orario scelto.
          </p>
          <ul className="success-details">
            <li>
              <span>Servizio</span>
              <strong>{totals.names}</strong>
            </li>
            <li>
              <span>Data</span>
              <strong>{formatItalianDate(date)}</strong>
            </li>
            <li>
              <span>Ora</span>
              <strong>{lockedStartTime || slot?.label}</strong>
            </li>
            <li>
              <span>Barbiere</span>
              <strong>{success.barberName}</strong>
            </li>
            <li>
              <span>Prezzo</span>
              <strong>{totals.priceLabel}</strong>
            </li>
            <li>
              <span>Indirizzo</span>
              <strong>{SITE.addressFull}</strong>
            </li>
          </ul>
          <div className="success-whatsapp-row">
            <a
              className="btn btn-whatsapp"
              href={success.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Invia il promemoria
            </a>
            <p className="booking-open-note">
              Apre WhatsApp con il riepilogo/promemoria già compilato.
            </p>
          </div>
          <div className="success-actions" aria-label="Aggiungi il promemoria al tuo calendario">
            {success.ics ? (
              <button
                type="button"
                className="btn btn-dark"
                onClick={() => downloadIcs(success.icsFilename, success.ics)}
              >
                Aggiungi il promemoria al tuo calendario
              </button>
            ) : success.googleCalendarUrl ? (
              <a
                className="btn btn-dark"
                href={success.googleCalendarUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Aggiungi il promemoria al tuo calendario
              </a>
            ) : null}
          </div>
          {success.warnings.map((w) => (
            <p key={w} className="booking-open-note">
              {w}
            </p>
          ))}
          {success.persisted && success.manageUrl !== "#" ? (
            <p>
              <a href={success.manageUrl}>Gestisci o disdici l&apos;appuntamento</a>
              {" — "}puoi annullare fino a {CANCEL_NOTICE_IT} prima; lo
              slot si libera e il promemoria di 30 minuti non parte.
            </p>
          ) : (
            <p className="booking-open-note">
              Se non trovi lo slot in agenda, chiama il {SITE.phone}.
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="fresha-layout">
      <div className="fresha-booking" id="booking-wizard">
      <div className="fresha-booking-head">
        <button
          type="button"
          className="fresha-back"
          disabled={step === 1}
          onClick={() => setStep((s) => Math.max(1, s - 1))}
        >
          Indietro
        </button>
        <p className="fresha-step-label">
          Passo {step} di {STEPS.length} · {STEPS[step - 1]}
        </p>
        <div className="fresha-progress" aria-hidden="true">
          {STEPS.map((_, i) => (
            <i
              key={STEPS[i]}
              className={i + 1 < step ? "done" : i + 1 === step ? "on" : ""}
            />
          ))}
        </div>
      </div>

      <div className="fresha-body">
        {step === 1 && listinoBeside && (
          <>
            <h3>Servizi scelti</h3>
            <p className="booking-open-note">
              Seleziona i servizi per aggiungerli o rimuoverli.
            </p>
            {onlineBlockedReason ? (
              <p className="field-error">{onlineBlockedReason}</p>
            ) : null}
            {selectedServices.length === 0 ? (
              <p className="slot-status">Seleziona un servizio per iniziare.</p>
            ) : (
              selectedServices.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="fresha-option selected"
                  onClick={() => toggleService(s.id)}
                  aria-pressed="true"
                >
                  <span>
                    <strong>{s.name}</strong>
                    <small>
                      {s.description}
                      {` · ${formatDuration(s)}`}
                    </small>
                  </span>
                  <span className="meta">{formatPriceRange(s)}</span>
                </button>
              ))
            )}
          </>
        )}

        {step === 1 && !listinoBeside && (
          <>
            <h3>Scegli il servizio</h3>
            <p className="booking-open-note">
              Seleziona uno o più servizi. La durata prevista si somma in
              automatico. I prezzi a fascia si definiscono in salone.
            </p>
            {onlineBlockedReason ? (
              <p className="field-error">{onlineBlockedReason}</p>
            ) : null}
            <p className="fresha-cat">Listino prenota ora</p>
            {SERVICE_CATEGORIES.map((cat) => {
              const rows = SERVICES.filter(
                (s) =>
                  s.category === cat &&
                  s.active !== false &&
                  !s.whatsAppOnly &&
                  !isWhatsAppOnlyService(s.id),
              );
              if (!rows.length) return null;
              return (
                <div key={`online-${cat}`}>
                  <p className="fresha-cat fresha-cat--sub">{SERVICE_CATEGORY_LABEL[cat]}</p>
                  {rows.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`fresha-option${selectedIds.includes(s.id) ? " selected" : ""}`}
                      onClick={() => toggleService(s.id)}
                      aria-pressed={selectedIds.includes(s.id)}
                    >
                      <span>
                        <strong>{s.name}</strong>
                        <small>
                          {s.description}
                          {` · ${formatDuration(s)}`}
                        </small>
                      </span>
                      <span className="meta">{formatPriceRange(s)}</span>
                    </button>
                  ))}
                </div>
              );
            })}
            <p className="fresha-cat">Listino consulenza</p>
            <p className="booking-open-note">
              Questi trattamenti li inserisce il barbiere in agenda (tempistiche in salone). Dal sito
              apri la consulenza WhatsApp.
            </p>
            {SERVICE_CATEGORIES.map((cat) => {
              const rows = SERVICES.filter(
                (s) =>
                  s.category === cat &&
                  s.active !== false &&
                  (s.whatsAppOnly || isWhatsAppOnlyService(s.id)),
              );
              if (!rows.length) return null;
              return (
                <div key={`wa-${cat}`}>
                  <p className="fresha-cat fresha-cat--sub">{SERVICE_CATEGORY_LABEL[cat]}</p>
                  {rows.map((s) => (
                    <a
                      key={s.id}
                      className="fresha-option fresha-option--wa"
                      href={getWhatsAppConsulenzaUrl(s.name)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>
                        <strong>{s.name}</strong>
                        <small>Consulenza WhatsApp · {formatDuration(s)} · tempi in salone</small>
                      </span>
                      <span className="meta">WhatsApp</span>
                    </a>
                  ))}
                </div>
              );
            })}
          </>
        )}

        {step === 2 && (
          <>
            <h3>Scegli la data</h3>
            <p className="booking-open-note">
              Prima il giorno, poi vedi gli orari liberi e quelli già prenotati.
            </p>
            <div className="booking-calendar" aria-label="Calendario prenotazione">
              <div className="booking-calendar-nav">
                <button
                  type="button"
                  className="fresha-back"
                  onClick={() => setMonth((curr) => addMonths(curr, -1))}
                  aria-label="Mese precedente"
                >
                  ‹
                </button>
                <p className="booking-calendar-month">{formatItalianMonth(month)}</p>
                <button
                  type="button"
                  className="fresha-back"
                  onClick={() => setMonth((curr) => addMonths(curr, 1))}
                  aria-label="Mese successivo"
                >
                  ›
                </button>
              </div>
              <div className="booking-calendar-weekdays">
                {WEEKDAY_LABELS_IT.map((label) => (
                  <span key={label}>{label}</span>
                ))}
              </div>
              <div className="booking-calendar-grid" role="grid" aria-label="Giorni del mese">
                {monthCalendarWeeks(month).flat().map((cell, index) => {
                  if (!cell) {
                    return <span key={`pad-${index}`} className="cal-day pad" />;
                  }
                  const bookable = days.some((d) => d.date === cell.date);
                  const full = Boolean(dayOccupancy[cell.date]?.full);
                  const selected = date === cell.date;
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      className={`cal-day${selected ? " selected" : ""}${!bookable || cell.closed ? " muted" : ""}${full ? " full" : ""}`}
                      disabled={!bookable}
                      onClick={() => {
                        if (!bookable) return;
                        setDate(cell.date);
                      }}
                      aria-label={
                        full
                          ? `${formatItalianDate(cell.date)}, completamente prenotato`
                          : formatItalianDate(cell.date)
                      }
                    >
                      {Number(cell.date.slice(8))}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <h3>Scegli l&apos;orario</h3>
            <p className="booking-open-note">{formatItalianDate(date)}</p>
            {slotsState === "ready" && dayTimeOptions.length > 0 ? (
              <p className="slot-status">
                {freeSlotCount} orari liberi
                {bookedSlotCount > 0
                  ? ` · ${bookedSlotCount} prenotati (sbarrati)`
                  : ""}
              </p>
            ) : null}
            {slotsState === "loading" && dayTimeOptions.length === 0 ? (
              <p className="slot-status">Caricamento orari…</p>
            ) : null}
            {slotsWarning ? (
              <p className="slot-status">{slotsWarning}</p>
            ) : null}
            {slotsState === "error" ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void loadSlots()}
              >
                Riprova
              </button>
            ) : null}
            {slotsState === "ready" &&
              freeSlotCount === 0 &&
              !slotsWarning && (
                <p className="slot-status">{NO_SLOTS_IT}</p>
              )}
            {dayTimeOptions.length > 0 && (
              <div className="slot-grid" role="list" aria-label="Orari del giorno">
                {dayTimeOptions.map((opt) => {
                  const selected = lockedStartTime === opt.label;
                  const booked = opt.fullyBooked;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      className={`slot-btn${selected ? " selected" : ""}${booked ? " booked" : ""}`}
                      disabled={booked}
                      aria-label={
                        booked
                          ? `${opt.label}, già prenotato`
                          : `${opt.label}, ${opt.freeBarberIds.length} barbiere${opt.freeBarberIds.length === 1 ? "" : "i"} liber${opt.freeBarberIds.length === 1 ? "o" : "i"}`
                      }
                      onClick={() => {
                        if (booked || !opt.bookSlot) return;
                        setLockedStartTime(opt.label);
                        setSlot(opt.bookSlot);
                        const free = new Set(opt.freeBarberIds);
                        setBarberId((curr) => {
                          if (curr === ANYONE_BARBER_ID && free.size > 0) return curr;
                          if (free.has(curr)) return curr;
                          return (
                            staffBarbers.find((b) => b.id === ANYONE_BARBER_ID)?.id ||
                            opt.freeBarberIds[0] ||
                            curr
                          );
                        });
                      }}
                    >
                      <span
                        className={
                          booked ? "slot-time slot-time--struck" : "slot-time"
                        }
                      >
                        {opt.label}
                      </span>
                      {booked ? (
                        <span className="slot-booked-hint">Prenotato</span>
                      ) : opt.freeBarberIds.length > 0 ? (
                        <span className="slot-free-hint">
                          {opt.freeBarberIds.length === 1
                            ? "1 libero"
                            : `${opt.freeBarberIds.length} liberi`}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}

        {step === 4 && (
          <>
            <h3>Scegli il barbiere</h3>
            <p className="booking-open-note">
              Orario {lockedStartTime || "—"} · solo chi è libero in quell&apos;ora.
            </p>
            <div className="barber-grid">
              {barberChoices.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`barber-card${barberId === b.id ? " selected" : ""}${b.disabled ? " busy" : ""}`}
                  disabled={b.disabled}
                  aria-disabled={b.disabled}
                  onClick={() => {
                    if (b.disabled) return;
                    setBarberId(b.id);
                    if (!selectedTimeOption?.bookSlot) return;
                    setSlot(
                      b.id === ANYONE_BARBER_ID
                        ? selectedTimeOption.bookSlot
                        : { ...selectedTimeOption.bookSlot, barberId: b.id },
                    );
                  }}
                >
                  <span className="barber-avatar">{initials(b.name)}</span>
                  <strong className={b.disabled ? "barber-name--struck" : undefined}>
                    {b.name}
                  </strong>
                  {b.disabled ? (
                    <small className="barber-busy-hint">Impegnato</small>
                  ) : b.title ? (
                    <small style={{ color: "var(--silk)" }}>{b.title}</small>
                  ) : null}
                </button>
              ))}
            </div>
          </>
        )}

        {step === 5 && (
          <>
            <h3>I tuoi dati</h3>
            <div className="customer-fields">
              <input
                className="input-lux"
                placeholder="Nome"
                autoComplete="given-name"
                autoCapitalize="words"
                enterKeyHint="next"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                required
              />
              <input
                className="input-lux"
                placeholder="Cognome"
                autoComplete="family-name"
                autoCapitalize="words"
                enterKeyHint="next"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                required
              />
              <input
                className="input-lux"
                type="email"
                inputMode="email"
                placeholder="Email"
                autoComplete="email"
                enterKeyHint="next"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <div className="phone-row">
                <input
                  className="input-lux phone-prefix"
                  value="+39"
                  readOnly
                  tabIndex={-1}
                  aria-label="Prefisso Italia"
                />
                <input
                  className="input-lux"
                  type="tel"
                  inputMode="tel"
                  placeholder="327 015 6225"
                  autoComplete="tel-national"
                  enterKeyHint="done"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
              </div>
              <label className="gdpr-row">
                <input
                  type="checkbox"
                  checked={gdpr}
                  onChange={(e) => setGdpr(e.target.checked)}
                  required
                />
                <span>
                  Acconsento al trattamento dei dati per la prenotazione, ai
                  sensi del GDPR (UE 2016/679).{" "}
                  <a href="/privacy-policy">Informativa privacy</a>.
                </span>
              </label>
            </div>
          </>
        )}

        {step === 6 && (
          <>
            <h3>Conferma</h3>
            <ul className="summary-list">
              <li>
                Servizi <strong>{totals.names}</strong>
              </li>
              <li>
                Barbiere <strong>{barber?.name}</strong>
              </li>
              <li>
                Quando{" "}
                <strong>
                  {formatItalianDate(date)} · {lockedStartTime || slot?.label}
                </strong>
              </li>
              <li>
                Durata <strong>{totals.durationLabel}</strong>
              </li>
              <li>
                Totale <strong>{totals.priceLabel}</strong>
              </li>
              <li>
                Cliente{" "}
                <strong>
                  {firstName} {lastName}
                </strong>
              </li>
              <li>
                Telefono{" "}
                <strong>
                  {normalizeItalianPhone(phone) || resolveBookingPhone(phone) || `+39 ${phone}`}
                </strong>
              </li>
            </ul>
            {submitError ? <p className="field-error">{submitError}</p> : null}
            <p className="booking-open-note" style={{ marginTop: "1rem" }}>
              Dopo la prenotazione vedi subito il riepilogo: puoi inviare il
              promemoria su WhatsApp e aggiungerlo al calendario. Promemoria
              unico: 30 minuti prima. Puoi disdire dal link di gestione.
              {" "}{SITE.pricesIncludeVat}
            </p>
          </>
        )}
      </div>

      <div className="fresha-footer" aria-label="Riepilogo ordine">
        <div className="fresha-totals">
          <span>
            {totals.durationMin ? totals.durationLabel : "Seleziona un servizio per iniziare."}
            {selectedIds.length
              ? ` · ${selectedIds.length} selezionat${selectedIds.length === 1 ? "o" : "i"}`
              : ""}
          </span>
          <strong>{selectedIds.length ? totals.priceLabel : "—"}</strong>
        </div>
        <button
          type="button"
          className="btn btn-dark"
          disabled={!canContinue() || submitting}
          onClick={onPrimary}
        >
          {step === 6
            ? submitting
              ? "Invio…"
              : "Conferma prenotazione"
            : "Continua"}
        </button>
      </div>
    </div>

      <aside className="appointment-sidebar" aria-label="Il tuo appuntamento">
        <h3 className="appointment-sidebar-title font-serif">Il tuo appuntamento</h3>
        {selectedIds.length === 0 ? (
          <p className="appointment-sidebar-empty">
            Seleziona i servizi per aggiungerli o rimuoverli.
          </p>
        ) : (
          <ul className="appointment-sidebar-list">
            {selectedServices.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong>
                <span>{formatDuration(s)} · {formatPriceRange(s)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="appointment-sidebar-totals">
          <span>
            {totals.durationMin ? totals.durationLabel : "—"}
            {selectedIds.length
              ? ` · ${selectedIds.length} ${selectedIds.length === 1 ? "servizio" : "servizi"}`
              : ""}
          </span>
          <strong>{selectedIds.length ? totals.priceLabel : "—"}</strong>
        </div>
        {step >= 3 && (lockedStartTime || slot) ? (
          <p className="appointment-sidebar-when">
            {formatItalianDate(date)} · {lockedStartTime || slot?.label}
            {step >= 4 && barber ? ` · ${barber.name}` : ""}
          </p>
        ) : null}
        <a
          className="btn btn-whatsapp appointment-sidebar-wa"
          href={getWhatsAppUrl()}
          target="_blank"
          rel="noopener noreferrer"
        >
          Hai dubbi? Scrivici su WhatsApp
        </a>
      </aside>
    </div>
  );
}

export function BookingSectionNote() {
  return (
    <div className="booking-open-note booking-open-note--stack">
      <p className="booking-note-headline">Prenota già ora</p>
      <p className="booking-note-lead">
        Scegli servizio, data e orario: poi vedi chi è libero — anche prima
        dell&apos;apertura ufficiale.
      </p>
    </div>
  );
}
