"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getBarber,
  getRealBarbers,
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
  WEEKDAY_LABELS_IT,
  addMonths,
  formatItalianDate,
  formatItalianMonth,
  getFirstBookableDate,
  getLastBookableDate,
  isDateWithinBookingHorizon,
  listBookableDates,
  listOpenDayChips,
  monthCalendarWeeks,
  startOfMonth,
} from "@/lib/availability";
import {
  BOOKING_DATE_EVENT,
  BOOKING_SERVICE_EVENT,
  BOOKING_SELECTION_SYNC_EVENT,
  BOOKING_HORIZON_DAYS,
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
import { subscribeAgendaLiveReload } from "@/lib/booking-live-sync";

const STEPS = ["Servizio", "Barbiere", "Data", "Orario", "I tuoi dati", "Conferma"] as const;

type PublicBarber = { id: string; name: string; title?: string };

type ApiSlot = {
  start: string;
  end: string;
  label: string;
  barberId: string;
  available?: boolean;
  booked?: boolean;
};

type DayOccupancyChip = { full: boolean };

function isSlotTaken(slot: ApiSlot) {
  return slot.booked === true || slot.available === false;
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
  const [barberId, setBarberId] = useState("felice");
  const [staffBarbers, setStaffBarbers] = useState<PublicBarber[]>(() =>
    getRealBarbers().map((b) => ({ id: b.id, name: b.name, title: b.title })),
  );
  const firstBookable = useMemo(() => getFirstBookableDate(), []);
  const lastBookable = useMemo(() => getLastBookableDate(), []);
  /** Short window for occupancy summary / prefetch (API caps summaryDates). */
  const days = useMemo(() => listOpenDayChips(BOOKING_UI_DAYS), []);
  /** Full horizon — month grid must reach future months (e.g. Dec from November). */
  const bookableDates = useMemo(
    () => listBookableDates(BOOKING_HORIZON_DAYS),
    [],
  );
  const bookableSet = useMemo(() => new Set(bookableDates), [bookableDates]);
  const minMonth = useMemo(() => startOfMonth(firstBookable), [firstBookable]);
  const maxMonth = useMemo(() => startOfMonth(lastBookable), [lastBookable]);
  const [date, setDate] = useState(days[0]?.date || firstBookable);
  const [month, setMonth] = useState(startOfMonth(days[0]?.date || firstBookable));
  const [slots, setSlots] = useState<ApiSlot[]>([]);
  const [dayOccupancy, setDayOccupancy] = useState<Record<string, DayOccupancyChip>>(
    {},
  );
  const [slotsState, setSlotsState] = useState<
    "idle" | "loading" | "error" | "ready"
  >("idle");
  const [slotsWarning, setSlotsWarning] = useState("");
  const [slot, setSlot] = useState<ApiSlot | null>(null);
  /** HH:MM locked when the client picks an orario — survives slot reloads. */
  const [lockedStartTime, setLockedStartTime] = useState<string | null>(null);
  /** Ignore stale /api/availability responses when date/barber/services change mid-flight. */
  const slotsRequestIdRef = useRef(0);
  const slotsAbortRef = useRef<AbortController | null>(null);
  const summaryAbortRef = useRef<AbortController | null>(null);
  /** Prefetch / micro-cache of day slots (same key, ≤1.5s) — cleared on agenda live reload. */
  const slotsMemCacheRef = useRef<
    Map<string, { at: number; slots: ApiSlot[]; warning: string }>
  >(new Map());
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
        setBarberId((curr) =>
          json.barbers!.some((b) => b.id === curr) ? curr : json.barbers![0]!.id,
        );
      } catch {
        /* keep seed barbers */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const apply = (iso: string | null) => {
      if (!iso) return;
      if (bookableSet.has(iso) || isDateWithinBookingHorizon(iso)) {
        setDate(iso);
        setMonth(startOfMonth(iso));
      }
    };
    apply(readBookingDateFromLocation());
    const onPick = (event: Event) => {
      apply((event as CustomEvent<string>).detail);
    };
    window.addEventListener(BOOKING_DATE_EVENT, onPick);
    return () => window.removeEventListener(BOOKING_DATE_EVENT, onPick);
  }, [bookableSet]);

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
        // Sync: barber step immediately — no microtask race with selection sync.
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

  const slotsCacheKey = useCallback(
    (iso: string) => `${iso}|${barberId}|${selectedIds.join(",")}`,
    [barberId, selectedIds],
  );

  const applyAvailableSlots = useCallback(
    (availableOnly: ApiSlot[], warning: string) => {
      setSlots(availableOnly);
      setSlotsWarning(warning);
      setSlotsState("ready");
      setSlot((curr) => {
        const want = lockedStartTime || curr?.label;
        if (!want) return curr;
        const match = availableOnly.find(
          (s) => s.label === want || s.start === curr?.start,
        );
        if (match) return match;
        if (lockedStartTime && !match) {
          setLockedStartTime(null);
          return null;
        }
        return null;
      });
    },
    [lockedStartTime],
  );

  /** Selected-day slots only (`summary=0`) — keeps orari near-instant on date change. */
  const loadSlots = useCallback(
    async (overrideDate?: string) => {
      const targetDate = overrideDate || date;
      if (!targetDate || totals.durationMin <= 0 || onlineBlockedReason) return;

      try {
        slotsAbortRef.current?.abort();
      } catch {
        /* ignore */
      }
      const ac = new AbortController();
      slotsAbortRef.current = ac;
      const requestId = ++slotsRequestIdRef.current;
      const cacheKey = slotsCacheKey(targetDate);

      const cached = slotsMemCacheRef.current.get(cacheKey);
      if (cached && Date.now() - cached.at < 1500) {
        applyAvailableSlots(cached.slots, cached.warning);
      } else {
        // Skeleton path — never flash another day's orari.
        setSlots([]);
        setSlotsState("loading");
        setSlotsWarning("");
      }

      try {
        const params = new URLSearchParams({
          date: targetDate,
          barberId,
          serviceIds: selectedIds.join(","),
          summary: "0",
          _ts: String(Date.now()),
        });
        const res = await fetch(`/api/availability?${params.toString()}`, {
          cache: "no-store",
          signal: ac.signal,
          headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
        });
        if (requestId !== slotsRequestIdRef.current) return;
        const json = (await res.json()) as {
          slots?: ApiSlot[];
          error?: string;
          warning?: string;
          sourceUnavailable?: boolean;
        };
        if (requestId !== slotsRequestIdRef.current) return;
        if (!res.ok || json.sourceUnavailable) {
          setSlots([]);
          setSlotsState("error");
          setSlotsWarning(
            publicAvailabilityMessage(json.warning || json.error) ||
              CALENDAR_UNAVAILABLE_IT,
          );
          return;
        }
        const incoming = Array.isArray(json.slots) ? json.slots : [];
        const availableOnly = incoming.filter((s) => !isSlotTaken(s));
        const warning = publicAvailabilityMessage(json.warning) || "";
        slotsMemCacheRef.current.set(cacheKey, {
          at: Date.now(),
          slots: availableOnly,
          warning,
        });
        applyAvailableSlots(availableOnly, warning);

        // Prefetch adjacent open days in background (feeds micro-cache).
        const idx = days.findIndex((d) => d.date === targetDate);
        for (const neighbor of [days[idx - 1], days[idx + 1]]) {
          if (!neighbor?.date) continue;
          const nKey = slotsCacheKey(neighbor.date);
          const hit = slotsMemCacheRef.current.get(nKey);
          if (hit && Date.now() - hit.at < 1500) continue;
          const nParams = new URLSearchParams({
            date: neighbor.date,
            barberId,
            serviceIds: selectedIds.join(","),
            summary: "0",
            _ts: String(Date.now()),
          });
          void fetch(`/api/availability?${nParams.toString()}`, {
            cache: "no-store",
            headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
          })
            .then(async (nRes) => {
              if (!nRes.ok) return;
              const nJson = (await nRes.json()) as {
                slots?: ApiSlot[];
                warning?: string;
                sourceUnavailable?: boolean;
              };
              if (nJson.sourceUnavailable) return;
              const nSlots = (Array.isArray(nJson.slots) ? nJson.slots : []).filter(
                (s) => !isSlotTaken(s),
              );
              slotsMemCacheRef.current.set(nKey, {
                at: Date.now(),
                slots: nSlots,
                warning: publicAvailabilityMessage(nJson.warning) || "",
              });
            })
            .catch(() => {
              /* ignore prefetch errors */
            });
        }
      } catch {
        if (ac.signal.aborted || requestId !== slotsRequestIdRef.current) return;
        setSlots([]);
        setSlotsState("error");
        setSlotsWarning(CALENDAR_UNAVAILABLE_IT);
      }
    },
    [
      date,
      barberId,
      totals.durationMin,
      selectedIds,
      days,
      onlineBlockedReason,
      slotsCacheKey,
      applyAvailableSlots,
    ],
  );

  /** Calendar "full day" chips — separate from orari so date clicks stay fast. */
  const loadDayOccupancySummary = useCallback(async () => {
    if (!date || totals.durationMin <= 0 || onlineBlockedReason) return;
    try {
      summaryAbortRef.current?.abort();
    } catch {
      /* ignore */
    }
    const ac = new AbortController();
    summaryAbortRef.current = ac;
    try {
      const monthDates = monthCalendarWeeks(month)
        .flat()
        .filter((cell): cell is NonNullable<typeof cell> => Boolean(cell))
        .filter((cell) => bookableSet.has(cell.date))
        .map((cell) => cell.date);
      const params = new URLSearchParams({
        date,
        barberId,
        serviceIds: selectedIds.join(","),
        // Prefer visible month + near-term chips so future-month occupancy loads.
        summaryDates: [...new Set([...monthDates, ...days.map((d) => d.date)])].join(
          ",",
        ),
        _ts: String(Date.now()),
      });
      const res = await fetch(`/api/availability?${params.toString()}`, {
        cache: "no-store",
        signal: ac.signal,
        headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
      });
      if (ac.signal.aborted) return;
      const json = (await res.json()) as {
        days?: { date: string; full?: boolean }[];
        sourceUnavailable?: boolean;
      };
      if (!res.ok || json.sourceUnavailable || !Array.isArray(json.days)) return;
      const next: Record<string, DayOccupancyChip> = {};
      for (const row of json.days) {
        if (row?.date) next[row.date] = { full: Boolean(row.full) };
      }
      setDayOccupancy(next);
    } catch {
      /* summary is non-blocking */
    }
  }, [
    date,
    month,
    barberId,
    selectedIds,
    days,
    bookableSet,
    totals.durationMin,
    onlineBlockedReason,
  ]);

  /** Selecting a calendar day fetches that day's orari immediately (fast path). */
  const selectDate = useCallback(
    (iso: string) => {
      setDate(iso);
      setSlot(null);
      setLockedStartTime(null);
      setSlots([]);
      setSlotsState("loading");
      setSlotsWarning("");
      if (totals.durationMin > 0 && !onlineBlockedReason) {
        void loadSlots(iso);
      }
    },
    [loadSlots, totals.durationMin, onlineBlockedReason],
  );

  // Load orari + occupancy summary when entering date/orario or barber/services change.
  // Date clicks are handled by selectDate — do not depend on `date` here (avoids double fetch).
  useEffect(() => {
    if (step >= 3 && totals.durationMin > 0 && !onlineBlockedReason) {
      void loadSlots();
      void loadDayOccupancySummary();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: skip date-driven refetch
  }, [step, barberId, selectedIds.join("|"), totals.durationMin, onlineBlockedReason]);

  // Mobile / PWA: refresh slots when returning to the tab (gestionale may have
  // changed blocks) or when another tab broadcasts an agenda update.
  useEffect(() => {
    if (step < 3 || totals.durationMin <= 0 || onlineBlockedReason) return;
    return subscribeAgendaLiveReload(() => {
      slotsMemCacheRef.current.clear();
      void loadSlots();
      void loadDayOccupancySummary();
    });
  }, [
    step,
    loadSlots,
    loadDayOccupancySummary,
    totals.durationMin,
    onlineBlockedReason,
  ]);

  useEffect(() => {
    setSlot(null);
    setLockedStartTime(null);
    setSlots([]);
    setSlotsWarning("");
    slotsMemCacheRef.current.clear();
    if (step >= 3 && totals.durationMin > 0 && !onlineBlockedReason) {
      setSlotsState("loading");
    }
  }, [barberId, selectedIds.join("|")]);

  useEffect(() => {
    setMonth(startOfMonth(date));
  }, [date]);

  useEffect(() => {
    return () => {
      try {
        slotsAbortRef.current?.abort();
      } catch {
        /* ignore */
      }
      try {
        summaryAbortRef.current?.abort();
      } catch {
        /* ignore */
      }
    };
  }, []);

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
    if (step === 2) return Boolean(barberId);
    if (step === 3) return Boolean(date);
    if (step === 4) {
      return Boolean((slot && !isSlotTaken(slot)) || lockedStartTime);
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
          setStep(4);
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
            <h3>Scegli il barbiere</h3>
            <div className="barber-grid">
              {staffBarbers.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`barber-card${barberId === b.id ? " selected" : ""}`}
                  onClick={() => setBarberId(b.id)}
                >
                  <span className="barber-avatar">{initials(b.name)}</span>
                  <strong>{b.name}</strong>
                  {b.title ? (
                    <small style={{ color: "var(--silk)" }}>{b.title}</small>
                  ) : null}
                </button>
              ))}
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <h3>Scegli la data</h3>
            <div className="booking-calendar" aria-label="Calendario prenotazione">
              <div className="booking-calendar-nav">
                <button
                  type="button"
                  className="fresha-back"
                  disabled={month <= minMonth}
                  onClick={() =>
                    setMonth((curr) => {
                      const prev = addMonths(curr, -1);
                      return prev < minMonth ? minMonth : prev;
                    })
                  }
                  aria-label="Mese precedente"
                >
                  ‹
                </button>
                <p className="booking-calendar-month">{formatItalianMonth(month)}</p>
                <button
                  type="button"
                  className="fresha-back"
                  disabled={month >= maxMonth}
                  onClick={() =>
                    setMonth((curr) => {
                      const next = addMonths(curr, 1);
                      return next > maxMonth ? maxMonth : next;
                    })
                  }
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
                  const bookable = bookableSet.has(cell.date);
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
                        selectDate(cell.date);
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

        {step === 4 && (
          <>
            <h3>Scegli l&apos;orario</h3>
            <p className="booking-open-note">{formatItalianDate(date)}</p>
            {slotsState === "loading" && slots.length === 0 && (
              <div
                className="slot-grid slot-grid-skeleton"
                role="status"
                aria-label="Caricamento orari"
              >
                {Array.from({ length: 8 }, (_, i) => (
                  <span key={i} className="slot-skeleton" />
                ))}
              </div>
            )}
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
            {slotsState === "ready" && slots.length === 0 && !slotsWarning && (
              <p className="slot-status">{NO_SLOTS_IT}</p>
            )}
            {slots.length > 0 && (
              <div className="slot-grid" role="list" aria-label="Orari disponibili">
                {slots.map((s) => {
                  const selected =
                    lockedStartTime === s.label || slot?.start === s.start;
                  return (
                  <button
                    key={s.start}
                    type="button"
                    className={`slot-btn${selected ? " selected" : ""}`}
                    aria-label={s.label}
                    onClick={() => {
                      setSlot(s);
                      setLockedStartTime(s.label);
                    }}
                  >
                    {s.label}
                  </button>
                  );
                })}
              </div>
            )}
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
        {step >= 4 && (lockedStartTime || slot) ? (
          <p className="appointment-sidebar-when">
            {formatItalianDate(date)} · {lockedStartTime || slot?.label}
            {barber ? ` · ${barber.name}` : ""}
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
        Scegli servizio, barbiere, data e orario — anche prima dell&apos;apertura
        ufficiale.
      </p>
    </div>
  );
}
