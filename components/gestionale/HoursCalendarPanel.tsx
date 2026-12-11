"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addMonths, formatItalianDate, formatItalianMonth, startOfMonth } from "@/lib/availability";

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

/** Calendario orari: doppio click sul giorno → modifica turni/operatori solo per quella data. */
export function HoursCalendarPanel() {
  const [month, setMonth] = useState(() => startOfMonth(new Date().toISOString().slice(0, 10)));
  const [weeks, setWeeks] = useState<CalCell[][]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [okMsg, setOkMsg] = useState("");
  const [editorDate, setEditorDate] = useState<string | null>(null);
  const [shifts, setShifts] = useState<ShiftDraft[]>([]);
  const [hasOverride, setHasOverride] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastClick, setLastClick] = useState<{ date: string; at: number } | null>(null);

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
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || "Impossibile aprire il giorno.");
        return;
      }
      setEditorDate(date);
      setShifts(json.shifts || []);
      setHasOverride(Boolean(json.hasOverride));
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

  async function save() {
    if (!editorDate) return;
    setBusy(true);
    setError("");
    setOkMsg("");
    try {
      const res = await fetch("/api/admin/day-schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: editorDate,
          shifts: shifts.map((s) => ({
            barberId: s.barberId,
            working: s.working,
            open: s.open,
            close: s.close,
          })),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error || "Salvataggio fallito.");
        return;
      }
      setOkMsg(`Orari del ${formatItalianDate(editorDate)} salvati. Vale solo per questo giorno.`);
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
          Doppio click su un giorno per impostare i turni di quel giorno solo
          (feste, domenica aperta, mezza giornata) senza cambiare la settimana tipo.
          Scegli quali operatori lavorano e a che ora.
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
                      <input
                        className="input-lux"
                        type="time"
                        value={s.open}
                        onChange={(e) => {
                          const open = e.target.value.slice(0, 5);
                          setShifts((curr) =>
                            curr.map((row, i) => (i === idx ? { ...row, open } : row)),
                          );
                        }}
                      />
                    </label>
                    <label>
                      Chiude
                      <input
                        className="input-lux"
                        type="time"
                        value={s.close}
                        onChange={(e) => {
                          const close = e.target.value.slice(0, 5);
                          setShifts((curr) =>
                            curr.map((row, i) => (i === idx ? { ...row, close } : row)),
                          );
                        }}
                      />
                    </label>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="crm-inline-form">
            <button type="button" className="btn btn-gold" disabled={busy} onClick={() => void save()}>
              {busy ? "Salvataggio…" : "Salva solo questo giorno"}
            </button>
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
