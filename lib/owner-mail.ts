import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatWallDate, formatWallTime } from "@/lib/availability";
import { namesFromSnapshot } from "@/lib/appointments";
import { barberDisplayName } from "@/lib/catalog";
import {
  aggregateClients,
  hasExcludeFromStatsNote,
  isPaidStatus,
  type ClientRecord,
  type CrmAppointment,
} from "@/lib/crm";
import { parseSubscriptionSeriesId } from "@/lib/subscriptions";
import { sendEmail } from "@/lib/email";
import { SITE, getBookingNotificationEmail } from "@/lib/site-config";

/** From the codice fiscale already published on the site: 21 November. */
export const OWNER_BIRTHDAY = { month: 11, day: 21 };
export const BOOKING_MILESTONE = 10_000;

export type OwnerMailLog = Record<string, string>;

type AppointmentExportRow = {
  id: string;
  status: string;
  barber_id: string;
  service_ids: string[] | null;
  services_snapshot: unknown;
  customer_first_name: string;
  customer_last_name: string;
  customer_email: string;
  customer_phone: string;
  starts_at: string;
  ends_at: string;
  duration_min: number;
  price_cents: number;
  is_walk_in: boolean;
  notes: string | null;
};

export function romeToday(now = new Date()): string {
  return formatWallDate(now);
}

export function birthdayDue(today: string, log: OwnerMailLog): string | null {
  const year = today.slice(0, 4);
  const month = Number(today.slice(5, 7));
  const day = Number(today.slice(8, 10));
  if (month !== OWNER_BIRTHDAY.month || day < OWNER_BIRTHDAY.day) return null;
  const id = `birthday-${year}`;
  return log[id] ? null : id;
}

/** Previous calendar year, from 2 January onward if that report was not sent. */
export function annualReportYear(today: string, log: OwnerMailLog): number | null {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const day = Number(today.slice(8, 10));
  if (month !== 1 || day < 2) return null;
  const reportYear = year - 1;
  return log[`annual-${reportYear}`] ? null : reportYear;
}

export function milestoneDue(bookedCount: number, log: OwnerMailLog): string | null {
  if (bookedCount < BOOKING_MILESTONE) return null;
  const id = `milestone-${BOOKING_MILESTONE}`;
  return log[id] ? null : id;
}

export function archiveDue(log: OwnerMailLog): string | null {
  return log["archive-opening"] ? null : "archive-opening";
}

function mailDir() {
  return process.env.OWNER_MAIL_DIR?.trim() || "/data/owner-mail";
}

async function readLog(): Promise<OwnerMailLog> {
  try {
    const raw = await readFile(path.join(mailDir(), "log.json"), "utf8");
    const parsed = JSON.parse(raw) as OwnerMailLog;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function writeLog(log: OwnerMailLog) {
  await mkdir(mailDir(), { recursive: true });
  await writeFile(path.join(mailDir(), "log.json"), JSON.stringify(log, null, 2));
}

function csvCell(value: string | number) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function csv(rows: (string | number)[][]) {
  return rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

function euro(cents: number) {
  return (cents / 100).toFixed(2).replace(".", ",");
}

async function loadAppointments(db: SupabaseClient): Promise<AppointmentExportRow[]> {
  const rows: AppointmentExportRow[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await db
      .from("appointments")
      .select(
        "id, status, barber_id, service_ids, services_snapshot, customer_first_name, customer_last_name, customer_email, customer_phone, starts_at, ends_at, duration_min, price_cents, is_walk_in, notes",
      )
      .order("starts_at", { ascending: true })
      .range(from, from + 499);
    if (error) throw new Error(error.message);
    const page = (data || []) as AppointmentExportRow[];
    rows.push(...page);
    if (page.length < 500) break;
  }
  return rows;
}

function toCrm(row: AppointmentExportRow): CrmAppointment {
  const start = new Date(row.starts_at);
  return {
    id: row.id,
    status: row.status,
    barberId: row.barber_id,
    barberName: barberDisplayName(row.barber_id),
    serviceIds: row.service_ids || [],
    serviceNames: namesFromSnapshot(row.services_snapshot),
    firstName: row.customer_first_name,
    lastName: row.customer_last_name,
    phone: row.customer_phone,
    email: row.customer_email,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timeLabel: formatWallTime(start),
    dateLabel: formatWallDate(start),
    durationMin: row.duration_min,
    priceCents: row.price_cents,
    isWalkIn: row.is_walk_in,
    notes: row.notes,
  };
}

function inYear(startsAt: string, year: number) {
  return formatWallDate(new Date(startsAt)).startsWith(String(year));
}

function phoneDigits(phone: string) {
  return phone.replace(/\D/g, "");
}

/** Drop a second non-cancelled row for the same phone, time and barber. */
export function dedupeAppointments(rows: AppointmentExportRow[]) {
  const seen = new Set<string>();
  const kept: AppointmentExportRow[] = [];
  let dropped = 0;
  for (const row of rows) {
    if (row.status === "cancelled") {
      kept.push(row);
      continue;
    }
    const phone = phoneDigits(row.customer_phone);
    const key =
      phone.length >= 8 ? `${phone}|${row.starts_at}|${row.barber_id}` : row.id;
    if (seen.has(key)) {
      dropped += 1;
      continue;
    }
    seen.add(key);
    kept.push(row);
  }
  return { rows: kept, dropped };
}

function isSubscriptionRow(row: AppointmentExportRow) {
  return Boolean(parseSubscriptionSeriesId(row.notes));
}

function normalizedName(value: string | null | undefined) {
  return (value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Always omitted from the visit report. Not removed from the live agenda. */
export function isHiddenReportClient(row: {
  customer_first_name?: string | null;
  customer_last_name?: string | null;
}) {
  const first = normalizedName(row.customer_first_name);
  const last = normalizedName(row.customer_last_name);
  return (first === "eugenio" && last === "ciullo") || first === "eugenio ciullo";
}

/** Report rows: confirmed visits only. Pending and cancelled/deleted stay out. */
export function isConfirmedReportRow(row: { status: string; notes?: string | null }) {
  if (hasExcludeFromStatsNote(row.notes)) return false;
  return row.status === "confirmed" || row.status === "walk_in" || row.status === "completed";
}

function countsAsTakings(row: AppointmentExportRow, nowIso: string) {
  return (
    isPaidStatus(row.status) &&
    !hasExcludeFromStatsNote(row.notes) &&
    row.starts_at <= nowIso
  );
}

function clientPastSpend(client: ClientRecord, nowIso: string) {
  return client.history
    .filter((item) => !item.cancelled && isPaidStatus(item.status) && item.startsAt <= nowIso)
    .reduce((sum, item) => sum + item.priceCents, 0);
}

function clientPastVisits(client: ClientRecord, nowIso: string) {
  return client.history.filter(
    (item) => !item.cancelled && isPaidStatus(item.status) && item.startsAt <= nowIso,
  ).length;
}

export function buildOwnerReport(
  rows: AppointmentExportRow[],
  year: number | "all",
  now = new Date(),
) {
  const nowIso = now.toISOString();
  const inScope = year === "all" ? rows : rows.filter((row) => inYear(row.starts_at, year));
  const excludedUnconfirmed = inScope.filter((row) => row.status === "pending").length;
  const excludedDeleted = inScope.filter(
    (row) => row.status === "cancelled" || hasExcludeFromStatsNote(row.notes),
  ).length;
  const excludedHidden = inScope.filter(
    (row) => isConfirmedReportRow(row) && isHiddenReportClient(row),
  ).length;
  const scopedRaw = inScope.filter((row) => isConfirmedReportRow(row) && !isHiddenReportClient(row));
  const deduped = dedupeAppointments(scopedRaw);
  const scoped = deduped.rows;
  const paid = scoped.filter((row) => countsAsTakings(row, nowIso));
  const booked = scoped;
  const future = booked.filter((row) => row.starts_at > nowIso);
  const revenueCents = paid.reduce((sum, row) => sum + (row.price_cents || 0), 0);
  const futureCents = future
    .filter((row) => isPaidStatus(row.status) && !hasExcludeFromStatsNote(row.notes))
    .reduce((sum, row) => sum + (row.price_cents || 0), 0);
  const subscriptionRows = scoped.filter(isSubscriptionRow);
  const subscriptionPast = subscriptionRows.filter((row) => countsAsTakings(row, nowIso));
  const subscriptionFuture = subscriptionRows.filter((row) => row.starts_at > nowIso);
  const clients = aggregateClients(scoped.map(toCrm))
    .map((client) => ({
      ...client,
      spendCents: clientPastSpend(client, nowIso),
      pastVisits: clientPastVisits(client, nowIso),
    }))
    .sort((a, b) => b.spendCents - a.spendCents);

  const clientCsv = csv([
    [
      "nome",
      "cognome",
      "telefono",
      "email",
      "visite",
      "spesa_euro",
      "ultimo_appuntamento",
      "servizio_principale",
      "barbiere",
    ],
    ...clients.map((client) => [
      client.firstName,
      client.lastName,
      client.phone,
      client.email,
      client.pastVisits,
      euro(client.spendCents),
      client.lastVisitAt ? formatWallDate(new Date(client.lastVisitAt)) : "",
      client.topService || "",
      client.topBarber || "",
    ]),
  ]);

  const agendaCsv = csv([
    [
      "data",
      "ora",
      "cliente",
      "telefono",
      "email",
      "servizio",
      "barbiere",
      "stato",
      "prezzo_euro",
    ],
    ...scoped.map((row) => [
      formatWallDate(new Date(row.starts_at)),
      formatWallTime(new Date(row.starts_at)),
      `${row.customer_first_name} ${row.customer_last_name}`.trim(),
      row.customer_phone,
      row.customer_email,
      namesFromSnapshot(row.services_snapshot),
      barberDisplayName(row.barber_id),
      row.status,
      euro(row.price_cents || 0),
    ]),
  ]);

  const label = year === "all" ? "dall'apertura" : String(year);
  const top = clients.slice(0, 15);
  const textLines = [
    `Report ${label} — ${SITE.name}`,
    `Esclusi dal report: ${excludedUnconfirmed} da confermare, ${excludedDeleted} eliminati o disdetti, ${excludedHidden} visite tolte.`,
    `Appuntamenti confermati già svolti: ${paid.length}`,
    `Incasso già maturato: ${euro(revenueCents)} €`,
    `Prenotazioni future confermate: ${future.length}, valore ${euro(futureCents)} € (non è incasso)`,
    `Abbonamenti: ${subscriptionPast.length} visite già svolte per ${euro(subscriptionPast.reduce((sum, row) => sum + (row.price_cents || 0), 0))} €; ${subscriptionFuture.length} date future`,
    `Righe doppie escluse: ${deduped.dropped}`,
    `Clienti: ${clients.length}`,
    "",
    "Clienti con più spesa già maturata:",
    ...top.map(
      (client, index) =>
        `${index + 1}. ${client.name} — ${euro(client.spendCents)} € — ${client.pastVisits} visite — ${client.phone || client.email || "senza contatto"}`,
    ),
    "",
    "In allegato: elenco clienti e agenda completa.",
  ];

  return {
    label,
    booked: booked.length,
    revenueCents,
    futureCents,
    excludedUnconfirmed,
    excludedDeleted,
    excludedHidden,
    duplicatesDropped: deduped.dropped,
    clientCount: clients.length,
    subject: `Report ${label} — ${SITE.name}`,
    text: textLines.join("\n"),
    html: `<p><strong>Report ${label}</strong></p><p>Esclusi: ${excludedUnconfirmed} da confermare, ${excludedDeleted} eliminati o disdetti, ${excludedHidden} visite tolte.<br/>Appuntamenti confermati già svolti: ${paid.length}<br/>Incasso già maturato: ${euro(revenueCents)} €<br/>Prenotazioni future confermate: ${future.length}, valore ${euro(futureCents)} €, non conteggiato come incasso<br/>Abbonamenti già svolti: ${subscriptionPast.length}<br/>Righe doppie escluse: ${deduped.dropped}<br/>Clienti: ${clients.length}</p><p>In allegato trovi l'elenco clienti e l'agenda completa.</p>`,
    files: [
      {
        filename: `clienti-${label.replace(/[^a-z0-9]+/gi, "-")}.csv`,
        content: clientCsv,
        contentType: "text/csv; charset=utf-8",
      },
      {
        filename: `agenda-${label.replace(/[^a-z0-9]+/gi, "-")}.csv`,
        content: agendaCsv,
        contentType: "text/csv; charset=utf-8",
      },
    ],
  };
}

async function markSent(log: OwnerMailLog, id: string) {
  log[id] = new Date().toISOString();
  await writeLog(log);
}

function reportRecipient() {
  return process.env.OWNER_REPORT_REVIEW_EMAIL?.trim() || getBookingNotificationEmail();
}

/** Send the opening report to the review inbox only. Does not write the CSV files. */
export async function sendOpeningReportForReview(db: SupabaseClient) {
  const review = process.env.OWNER_REPORT_REVIEW_EMAIL?.trim();
  const salon = getBookingNotificationEmail().trim();
  if (!review || review.toLowerCase() === salon.toLowerCase()) {
    throw new Error("Il report va solo all'indirizzo di revisione.");
  }
  const rows = await loadAppointments(db);
  const report = buildOwnerReport(rows, "all");
  await sendOwner(report.subject, report.text, report.html, report.files);
  return {
    booked: report.booked,
    revenueCents: report.revenueCents,
    futureCents: report.futureCents,
    clientCount: report.clientCount,
    excludedUnconfirmed: report.excludedUnconfirmed,
    excludedDeleted: report.excludedDeleted,
    excludedHidden: report.excludedHidden,
  };
}

async function sendOwner(subject: string, text: string, html: string, files?: { filename: string; content: string; contentType: string }[]) {
  const result = await sendEmail({
    to: reportRecipient(),
    subject,
    text,
    html,
    files,
  });
  if (!result.ok) throw new Error(result.error || "Invio email titolare fallito");
}

export async function runOwnerMail(db: SupabaseClient, now = new Date()) {
  const today = romeToday(now);
  const log = await readLog();
  const rows = await loadAppointments(db);
  const bookedCount = rows.filter((row) => isConfirmedReportRow(row) && !isHiddenReportClient(row)).length;
  const sent: string[] = [];

  const birthdayId = birthdayDue(today, log);
  if (birthdayId) {
    await sendOwner(
      `Buon compleanno, Felice`,
      `Buon compleanno Felice. Oggi è il 21 novembre.\n\n${SITE.name}`,
      `<p>Buon compleanno Felice.</p><p>Oggi è il 21 novembre.</p>`,
    );
    await markSent(log, birthdayId);
    sent.push(birthdayId);
  }

  const milestoneId = milestoneDue(bookedCount, log);
  if (milestoneId) {
    await sendOwner(
      `10.000 appuntamenti — ${SITE.name}`,
      `Complimenti Felice. Dal sito risultano ${bookedCount} appuntamenti prenotati, senza contare le disdette.`,
      `<p>Complimenti Felice.</p><p>Dal sito risultano <strong>${bookedCount}</strong> appuntamenti prenotati, senza contare le disdette.</p>`,
    );
    await markSent(log, milestoneId);
    sent.push(milestoneId);
  }

  const archiveId = archiveDue(log);
  if (archiveId) {
    const report = buildOwnerReport(rows, "all");
    await sendOwner(report.subject, report.text, report.html, report.files);
    await markSent(log, archiveId);
    sent.push(archiveId);
  }

  const reportYear = annualReportYear(today, log);
  if (reportYear) {
    const report = buildOwnerReport(rows, reportYear);
    await sendOwner(report.subject, report.text, report.html, report.files);
    await markSent(log, `annual-${reportYear}`);
    sent.push(`annual-${reportYear}`);
  }

  return { today, bookedCount, sent };
}
