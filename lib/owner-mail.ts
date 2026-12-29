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
  type CrmAppointment,
} from "@/lib/crm";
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

export function buildOwnerReport(rows: AppointmentExportRow[], year: number | "all") {
  const scoped = year === "all" ? rows : rows.filter((row) => inYear(row.starts_at, year));
  const paid = scoped.filter(
    (row) => isPaidStatus(row.status) && !hasExcludeFromStatsNote(row.notes),
  );
  const booked = scoped.filter((row) => row.status !== "cancelled");
  const revenueCents = paid.reduce((sum, row) => sum + (row.price_cents || 0), 0);
  const clients = aggregateClients(scoped.map(toCrm)).sort((a, b) => b.spendCents - a.spendCents);

  const clientCsv = csv([
    [
      "nome",
      "cognome",
      "telefono",
      "email",
      "visite",
      "disdette",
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
      client.visitCount - client.cancelledCount,
      client.cancelledCount,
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
    `Appuntamenti non disdetti: ${booked.length}`,
    `Incasso: ${euro(revenueCents)} €`,
    `Clienti: ${clients.length}`,
    "",
    "Clienti con più spesa:",
    ...top.map(
      (client, index) =>
        `${index + 1}. ${client.name} — ${euro(client.spendCents)} € — ${client.visitCount - client.cancelledCount} visite — ${client.phone || client.email || "senza contatto"}`,
    ),
    "",
    "In allegato: elenco clienti e agenda completa, da conservare e da poter ricaricare.",
  ];

  return {
    label,
    booked: booked.length,
    revenueCents,
    clientCount: clients.length,
    subject: `Report ${label} — ${SITE.name}`,
    text: textLines.join("\n"),
    html: `<p><strong>Report ${label}</strong></p><p>Appuntamenti non disdetti: ${booked.length}<br/>Incasso: ${euro(revenueCents)} €<br/>Clienti: ${clients.length}</p><p>In allegato trovi l'elenco clienti e l'agenda completa.</p>`,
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

async function sendOwner(subject: string, text: string, html: string, files?: { filename: string; content: string; contentType: string }[]) {
  const result = await sendEmail({
    to: getBookingNotificationEmail(),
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
  const bookedCount = rows.filter((row) => row.status !== "cancelled").length;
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
    await mkdir(mailDir(), { recursive: true });
    for (const file of report.files) {
      await writeFile(path.join(mailDir(), file.filename), file.content);
    }
    await sendOwner(report.subject, report.text, report.html, report.files);
    await markSent(log, archiveId);
    sent.push(archiveId);
  }

  const reportYear = annualReportYear(today, log);
  if (reportYear) {
    const report = buildOwnerReport(rows, reportYear);
    await mkdir(mailDir(), { recursive: true });
    for (const file of report.files) {
      await writeFile(path.join(mailDir(), `${reportYear}-${file.filename}`), file.content);
    }
    await sendOwner(report.subject, report.text, report.html, report.files);
    await markSent(log, `annual-${reportYear}`);
    sent.push(`annual-${reportYear}`);
  }

  return { today, bookedCount, sent };
}
