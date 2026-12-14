"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addMonths, formatItalianDate, formatItalianMonth, startOfMonth } from "@/lib/availability";
import {
  SALON_EXCLUSIVE_TIME_OPTIONS,
  SALON_STANDARD_TIME_OPTIONS,
  isExclusiveSalonTime,
  normalizeSalonTime,
  salonHoursSaveError,
} from "@/lib/salon-time-options";

type CalCell = {
  date: string;
  closed: boolean;
  hasOverride: boolean;
  label: string;
} | null;

type ShiftDraft = {
  barberId: string;
  name: string;
  working: boolean;
  open: string;
  close: string;
};

type LunchDraft = {
  enabled: boolean;
  start: string;
  end: string;
};

function TimeSelect({
  value,
  onChange,
  allowExclusive,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  /** When false, only 06:00–23:30. Exclusive night stays visible if already selected. */
  allowExclusive?: boolean;
  "aria-label"?: string;
}) {
  const safe = normalizeSalonTime(value, "09:00");
  const showExclusive = Boolean(allowExclusive) || isExclusiveSalonTime(safe);
  return (
    <select
      className="input-lux"
      aria-label={ariaLabel}
      value={safe}
      onChange={(e) => onChange(e.target.value)}
    >
      {showExclusive ? (
        <optgroup label="Orario esclusivo (notte)">
          {SALON_EXCLUSIVE_TIME_OPTIONS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </optgroup>
      ) : null}
      <optgroup label="Fascia normale">
        {SALON_STANDARD_TIME_OPTIONS.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

/** Calendario orari: doppio click sul giorno → turni, pausa pranzo, offline giornata. */
export function HoursCalendarPanel() {
  const [month, setMonth] = useState(() => startOfMonth(new Date().toISOString().slice(0, 10)));
  const [weeks, setWeeks] = useState<CalCell[][]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [okMsg, setOkMsg] = useState("");
  const [editorDate, setEditorDate] = useState<string | null>(null);
  const [shifts, setShifts] = useState<ShiftDraft[]>([]);
  const [lunch, setLunch] = useState<LunchDraft>({
    enabled: true,
    start: "13:00",
    end: "14:00",
  });
  const [hasOverride, setHasOverride] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastClick, setLastClick] = useState<{ date: string; at: number } | null>(null);
  /** Unlock 00:00–05:30 picks (es. 04:00) — not the normal list. */
  const [exclusiveHours, setExclusiveHours] = useState(false);

  const offlineDay = useMemo(
    () => shifts.length > 0 && shifts.every((s) => !s.working),
    [shifts],
  );
  const anyoneWorking = useMemo(() => shifts.some((s) => s.working), [shifts]);
  const usingExclusive = useMemo(() => {
    const shiftHit = shifts.some(
      (s) => s.working && (isExclusiveSalonTime(s.open) || isExclusiveSalonTime(s.close)),
    );
    const lunchHit =
      lunch.enabled &&
      (isExclusiveSalonTime(lunch.start) || isExclusiveSalonTime(lunch.end));
    return shiftHit || lunchHit;
  }, [shifts, lunch]);

  const loadMonth = useCallback(async (m: string) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/day-schedule?month=${encodeURIComponent(m)}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as {
        weeks?: CalCell[][];
        month?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || "Impossibile caricare il calendario orari.");
        return;
      }
      setWeeks(json.weeks || []);
      if (json.month) setMonth(json.month);
    } catch {
      setError("Connessione non disponibile.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMonth(month);
  }, [loadMonth, month]);

  async function openEditor(date: string) {
    setError("");
    setOkMsg("");
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/day-schedule?date=${encodeURIComponent(date)}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as {
        shifts?: ShiftDraft[];
        hasOverride?: boolean;
        lunch?: LunchDraft;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || "Impossibile aprire il giorno.");
        return;
      }
      setEditorDate(date);
      const nextShifts = (json.shifts || []).map((s) => ({
        ...s,
        open: normalizeSalonTime(s.open, "09:00"),
        close: normalizeSalonTime(s.close, "19:00"),
      }));
      const nextLunch = {
        enabled: json.lunch?.enabled ?? true,
        start: normalizeSalonTime(json.lunch?.start, "13:00"),
        end: normalizeSalonTime(json.lunch?.end, "14:00"),
      };
      setShifts(nextShifts);
      setHasOverride(Boolean(json.hasOverride));
      setLunch(nextLunch);
      setExclusiveHours(
        nextShifts.some(
          (s) => s.working && (isExclusiveSalonTime(s.open) || isExclusiveSalonTime(s.close)),
        ) ||
          (nextLunch.enabled &&
            (isExclusiveSalonTime(nextLunch.start) || isExclusiveSalonTime(nextLunch.end))),
      );
    } catch {
      setError("Connessione non disponibile.");
    } finally {
      setBusy(false);
    }
  }

  function onDayClick(date: string) {
    const now = Date.now();
    if (lastClick && lastClick.date === date && now - lastClick.at < 450) {
      setLastClick(null);
      void openEditor(date);
      return;
    }
    setLastClick({ date, at: now });
  }

  function setOfflineDay(offline: boolean) {
    setShifts((curr) =>
      curr.map((row) => ({
        ...row,
        working: !offline,
      })),
    );
    if (offline) {
      setLunch((l) => ({ ...l, enabled: false }));
    } else {
      setLunch((l) => ({ ...l, enabled: true }));
    }
  }

  async function save(opts?: { offlineDay?: boolean }) {
    if (!editorDate) return;
    setBusy(true);
    setError("");
    setOkMsg("");
    const forceOffline = Boolean(opts?.offlineDay);
    const normalizedShifts = shifts.map((s) => ({
      ...s,
      open: normalizeSalonTime(s.open, "09:00"),
      close: normalizeSalonTime(s.close, "19:00"),
    }));
    if (!forceOffline) {
      for (const s of normalizedShifts) {
        if (!s.working) continue;
        const err = salonHoursSaveError(s.open, s.close, s.name || s.barberId);
        if (err) {
          setError(err);
          setBusy(false);
          return;
        }
      }
    }
    const payloadShifts = forceOffline
      ? normalizedShifts.map((s) => ({ ...s, working: false }))
      : normalizedShifts;
    const payloadLunch = forceOffline
      ? {
          enabled: false,
          start: normalizeSalonTime(lunch.start, "13:00"),
          end: normalizeSalonTime(lunch.end, "14:00"),
        }
      : {
          enabled: lunch.enabled,
          start: normalizeSalonTime(lunch.start, "13:00"),
          end: normalizeSalonTime(lunch.end, "14:00"),
        };
    try {
      const res = await fetch("/api/admin/day-schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: editorDate,
          offlineDay: forceOffline,
          shifts: payloadShifts.map((s) => ({
            barberId: s.barberId,
            working: s.working,
            open: s.open,
            close: s.close,
          })),
          lunch: payloadLunch,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        lunch?: LunchDraft;
        offlineDay?: boolean;
      };
      if (!res.ok) {
        setError(json.error || "Salvataggio fallito.");
        return;
      }
      if (forceOffline) {
        setShifts((curr) => curr.map((s) => ({ ...s, working: false })));
        setLunch((l) => ({ ...l, enabled: false }));
        setOkMsg(
          `${formatItalianDate(editorDate)}: salone offline tutta la giornata (non prenotabile).`,
        );
      } else {
        setOkMsg(
          `Orari del ${formatItalianDate(editorDate)} salvati` +
            (payloadLunch.enabled
              ? ` · pausa pranzo ${payloadLunch.start}–${payloadLunch.end}`
              : " · senza pausa pranzo") +
            ". Vale solo per questo giorno.",
        );
      }
      if (json.lunch) {
        setLunch({
          enabled: json.lunch.enabled,
          start: json.lunch.start || lunch.start,
          end: json.lunch.end || lunch.end,
        });
      }
      setHasOverride(true);
      await loadMonth(month);
    } catch {
      setError("Salvataggio fallito.");
    } finally {
      setBusy(false);
    }
  }

  async function resetDay() {
    if (!editorDate) return;
    setBusy(true);
    setError("");
    setOkMsg("");
    try {
      const res = await fetch("/api/admin/day-schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: editorDate, reset: true }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error || "Ripristino fallito.");
        return;
      }
      setOkMsg("Giorno ripristinato agli orari settimanali.");
      setEditorDate(null);
      await loadMonth(month);
    } catch {
      setError("Ripristino fallito.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="crm-stack">
      <section className="crm-card">
        <h2 className="font-serif">Orari giorno per giorno</h2>
        <p className="crm-confirm-lead">
          Doppio click su un giorno: apri con orari a scelta (e pausa pranzo), oppure
          offline tutta la giornata — senza cambiare la settimana tipo.
        </p>
        <div className="hours-cal-nav">
          <button
            type="button"
            className="btn btn-outline"
            aria-label="Mese precedente"
            onClick={() => setMonth(addMonths(month, -1))}
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          <strong className="hours-cal-month">{formatItalianMonth(month)}</strong>
          <button
            type="button"
            className="btn btn-outline"
            aria-label="Mese successivo"
            onClick={() => setMonth(addMonths(month, 1))}
          >
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
        {loading ? <p className="slot-status">Caricamento…</p> : null}
        <div className="hours-cal-weekdays" aria-hidden>
          {["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"].map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="hours-cal-grid" role="grid" aria-label="Calendario orari">
          {weeks.map((week, wi) =>
            week.map((cell, di) =>
              cell ? (
                <button
                  key={cell.date}
                  type="button"
                  role="gridcell"
                  className={[
                    "hours-cal-day",
                    cell.closed ? "is-closed" : "",
                    cell.hasOverride ? "has-override" : "",
                    editorDate === cell.date ? "is-selected" : "",
                    lastClick?.date === cell.date ? "is-armed" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => onDayClick(cell.date)}
                  title={`${cell.label}${cell.hasOverride ? " · orario speciale" : ""} — doppio click per modificare`}
                >
                  <span className="hours-cal-num">{Number(cell.date.slice(8, 10))}</span>
                  {cell.hasOverride ? <span className="hours-cal-dot" aria-hidden /> : null}
                </button>
              ) : (
                <span key={`e-${wi}-${di}`} className="hours-cal-empty" />
              ),
            ),
          )}
        </div>
        <p className="slot-status">
          Punto oro = giorno con orario speciale. Doppio click per aprire i turni.
        </p>
      </section>

      {editorDate ? (
        <section className="crm-card hours-cal-editor">
          <h3 className="font-serif">Turni · {formatItalianDate(editorDate)}</h3>
          <p className="crm-confirm-lead">
            {hasOverride
              ? "Questo giorno ha già un orario speciale (non modifica gli altri giorni)."
              : "Parti dagli orari settimanali: salva per applicare solo a questa data."}
          </p>

          <div className="hours-cal-day-actions">
            <button
              type="button"
              className={offlineDay ? "offline-day-btn is-on" : "offline-day-btn"}
              disabled={busy}
              onClick={() => {
                if (offlineDay) {
                  setOfflineDay(false);
                } else {
                  setOfflineDay(true);
                }
              }}
            >
              {offlineDay ? "Riattiva apertura" : "Offline tutta la giornata"}
            </button>
            {offlineDay ? (
              <button
                type="button"
                className="btn btn-dark"
                disabled={busy}
                onClick={() => void save({ offlineDay: true })}
              >
                {busy ? "Salvataggio…" : "Conferma: non aprire"}
              </button>
            ) : null}
          </div>
          {offlineDay ? (
            <p className="slot-status">
              Salone chiuso / non prenotabile in questa data. Conferma per salvare, oppure
              «Riattiva apertura» per scegliere orari e pausa pranzo.
            </p>
          ) : null}

          {!offlineDay ? (
            <>
              <label className="hours-cal-work hours-cal-exclusive">
                <input
                  type="checkbox"
                  checked={exclusiveHours || usingExclusive}
                  onChange={(e) => setExclusiveHours(e.target.checked)}
                />
                <strong>Orario esclusivo</strong>
                <span>Sblocca la notte (es. 04:00) — solo se serve</span>
              </label>
              {usingExclusive ? (
                <p className="booking-open-note hours-cal-exclusive-note">
                  Stai usando un orario esclusivo notturno: vale solo per questo giorno, non è
                  l&apos;orario normale del salone.
                </p>
              ) : null}

              <ul className="hours-cal-shifts">
                {shifts.map((s, idx) => (
                  <li key={s.barberId} className="hours-cal-shift">
                    <label className="hours-cal-work">
                      <input
                        type="checkbox"
                        checked={s.working}
                        onChange={(e) => {
                          const working = e.target.checked;
                          setShifts((curr) =>
                            curr.map((row, i) => (i === idx ? { ...row, working } : row)),
                          );
                        }}
                      />
                      <strong>{s.name}</strong>
                      <span>{s.working ? "In turno" : "Assente"}</span>
                    </label>
                    {s.working ? (
                      <div className="hours-cal-times">
                        <label>
                          Apre
                          <TimeSelect
                            aria-label={`Apertura ${s.name}`}
                            allowExclusive={exclusiveHours || usingExclusive}
                            value={s.open}
                            onChange={(open) =>
                              setShifts((curr) =>
                                curr.map((row, i) => (i === idx ? { ...row, open } : row)),
                              )
                            }
                          />
                        </label>
                        <label>
                          Chiude
                          <TimeSelect
                            aria-label={`Chiusura ${s.name}`}
                            allowExclusive={exclusiveHours || usingExclusive}
                            value={s.close}
                            onChange={(close) =>
                              setShifts((curr) =>
                                curr.map((row, i) => (i === idx ? { ...row, close } : row)),
                              )
                            }
                          />
                        </label>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>

              {anyoneWorking ? (
                <div className="hours-cal-lunch">
                  <label className="hours-cal-work">
                    <input
                      type="checkbox"
                      checked={lunch.enabled}
                      onChange={(e) =>
                        setLunch((l) => ({ ...l, enabled: e.target.checked }))
                      }
                    />
                    <strong>Pausa pranzo</strong>
                    <span>{lunch.enabled ? "Attiva" : "Nessuna"}</span>
                  </label>
                  {lunch.enabled ? (
                    <div className="hours-cal-times">
                      <label>
                        Inizio pausa
                        <TimeSelect
                          aria-label="Inizio pausa pranzo"
                          allowExclusive={exclusiveHours || usingExclusive}
                          value={lunch.start}
                          onChange={(start) => setLunch((l) => ({ ...l, start }))}
                        />
                      </label>
                      <label>
                        Fine pausa
                        <TimeSelect
                          aria-label="Fine pausa pranzo"
                          allowExclusive={exclusiveHours || usingExclusive}
                          value={lunch.end}
                          onChange={(end) => setLunch((l) => ({ ...l, end }))}
                        />
                      </label>
                    </div>
                  ) : (
                    <p className="slot-status">Nessuna pausa: prenotabile in continuo negli orari scelti.</p>
                  )}
                </div>
              ) : null}
            </>
          ) : null}

          <div className="crm-inline-form">
            {!offlineDay ? (
              <button
                type="button"
                className="btn btn-gold"
                disabled={busy || !anyoneWorking}
                onClick={() => void save()}
              >
                {busy ? "Salvataggio…" : "Salva solo questo giorno"}
              </button>
            ) : null}
            {hasOverride ? (
              <button
                type="button"
                className="btn btn-outline"
                disabled={busy}
                onClick={() => void resetDay()}
              >
                Ripristina settimana tipo
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-outline"
              disabled={busy}
              onClick={() => setEditorDate(null)}
            >
              Chiudi
            </button>
          </div>
        </section>
      ) : null}

      {error ? <p className="field-error">{error}</p> : null}
      {okMsg ? <p className="booking-open-note">{okMsg}</p> : null}
    </div>
  );
}
