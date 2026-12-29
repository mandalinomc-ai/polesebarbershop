import type { SupabaseClient } from "@supabase/supabase-js";
import { clientKey } from "@/lib/crm";

export const RETENTION_MONTHS = 24;
export const ANONYMIZED_FIRST_NAME = "Cliente";
export const ANONYMIZED_LAST_NAME = "rimosso";

const PAGE = 500;

export type RetentionCleanupResult = {
  cutoff: string;
  appointmentsAnonymized: number;
  subscriptionsAnonymized: number;
  profilesRemoved: number;
  notesRemoved: number;
};

type AppointmentPersonal = {
  id: string;
  customer_first_name: string;
  customer_last_name: string;
  customer_email: string;
  customer_phone: string;
  notes: string | null;
  manage_token: string;
  starts_at: string;
};

/** Instant 24 months before `now` (UTC calendar months). */
export function retentionCutoff(now = new Date()): Date {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
  return cutoff;
}

export function anonymizedManageToken(id: string): string {
  return `anon-${id}`;
}

export function appointmentNeedsAnonymization(row: {
  customer_first_name: string;
  customer_last_name: string;
  customer_email: string;
  customer_phone: string;
  notes: string | null;
  manage_token: string;
  id: string;
}): boolean {
  return !(
    row.customer_first_name === ANONYMIZED_FIRST_NAME &&
    row.customer_last_name === ANONYMIZED_LAST_NAME &&
    row.customer_email === "" &&
    row.customer_phone === "" &&
    !row.notes &&
    row.manage_token === anonymizedManageToken(row.id)
  );
}

function missingRelation(message: string | undefined) {
  return /schema cache|Could not find the table|does not exist|PGRST205/i.test(message || "");
}

async function fetchPages<T>(
  load: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await load(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

/**
 * Remove identifying booking data older than 24 months.
 * Keeps date, service, price, barber and status for accounting.
 * Does not delete current appointments.
 */
export async function runRetentionCleanup(
  db: SupabaseClient,
  now = new Date(),
): Promise<RetentionCleanupResult> {
  const cutoff = retentionCutoff(now);
  const cutoffIso = cutoff.toISOString();
  const cutoffDate = cutoffIso.slice(0, 10);

  const stale = await fetchPages<AppointmentPersonal>(async (from, to) => {
    const { data, error } = await db
      .from("appointments")
      .select(
        "id, customer_first_name, customer_last_name, customer_email, customer_phone, notes, manage_token, starts_at",
      )
      .lt("starts_at", cutoffIso)
      .order("starts_at", { ascending: true })
      .range(from, to);
    return { data: data as AppointmentPersonal[] | null, error };
  });

  let appointmentsAnonymized = 0;
  for (const row of stale) {
    if (!appointmentNeedsAnonymization(row)) continue;
    const { error } = await db
      .from("appointments")
      .update({
        customer_first_name: ANONYMIZED_FIRST_NAME,
        customer_last_name: ANONYMIZED_LAST_NAME,
        customer_email: "",
        customer_phone: "",
        notes: null,
        gdpr_consent_at: null,
        manage_token: anonymizedManageToken(row.id),
      })
      .eq("id", row.id)
      .lt("starts_at", cutoffIso);
    if (error) throw new Error(error.message);
    appointmentsAnonymized += 1;
  }

  let subscriptionsAnonymized = 0;
  let subscriptions: {
    id: string;
    ends_on: string;
    customer_first_name: string;
    customer_last_name: string;
    customer_email: string;
    customer_phone: string;
    notes: string | null;
  }[] = [];
  try {
    subscriptions = await fetchPages(async (from, to) => {
      const { data, error } = await db
        .from("booking_subscriptions")
        .select(
          "id, ends_on, customer_first_name, customer_last_name, customer_email, customer_phone, notes",
        )
        .lt("ends_on", cutoffDate)
        .order("ends_on", { ascending: true })
        .range(from, to);
      if (error && missingRelation(error.message)) return { data: [], error: null };
      return { data, error };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!missingRelation(message)) throw error;
  }
  for (const row of subscriptions) {
    const already =
      row.customer_first_name === ANONYMIZED_FIRST_NAME &&
      row.customer_last_name === ANONYMIZED_LAST_NAME &&
      !row.customer_email &&
      !row.customer_phone &&
      !row.notes;
    if (already) continue;
    const { error } = await db
      .from("booking_subscriptions")
      .update({
        active: false,
        customer_first_name: ANONYMIZED_FIRST_NAME,
        customer_last_name: ANONYMIZED_LAST_NAME,
        customer_email: "",
        customer_phone: "",
        notes: null,
      })
      .eq("id", row.id)
      .lt("ends_on", cutoffDate);
    if (error) throw new Error(error.message);
    subscriptionsAnonymized += 1;
  }

  const recent = await fetchPages<{
    id: string;
    customer_first_name: string;
    customer_last_name: string;
    customer_email: string;
    customer_phone: string;
  }>(async (from, to) => {
    const { data, error } = await db
      .from("appointments")
      .select("id, customer_first_name, customer_last_name, customer_email, customer_phone")
      .gte("starts_at", cutoffIso)
      .order("id", { ascending: true })
      .range(from, to);
    return { data, error };
  });

  const activeKeys = new Set(
    recent.map((row) =>
      clientKey({
        id: row.id,
        firstName: row.customer_first_name,
        lastName: row.customer_last_name,
        phone: row.customer_phone,
        email: row.customer_email,
      }),
    ),
  );

  const profilesRemoved = await removeStaleKeyedRows(db, "customer_profiles", activeKeys, cutoffIso);
  const notesRemoved = await removeStaleKeyedRows(db, "customer_notes", activeKeys, cutoffIso);

  return {
    cutoff: cutoffIso,
    appointmentsAnonymized,
    subscriptionsAnonymized,
    profilesRemoved,
    notesRemoved,
  };
}

async function removeStaleKeyedRows(
  db: SupabaseClient,
  table: "customer_profiles" | "customer_notes",
  activeKeys: Set<string>,
  cutoffIso: string,
): Promise<number> {
  const rows = await fetchPages<{ client_key: string; updated_at: string }>(async (from, to) => {
    const { data, error } = await db.from(table).select("client_key, updated_at").range(from, to);
    if (error && missingRelation(error.message)) return { data: [], error: null };
    return { data, error };
  }).catch((error: Error) => {
    if (missingRelation(error.message)) return [];
    throw error;
  });

  let removed = 0;
  for (const row of rows) {
    if (activeKeys.has(row.client_key)) continue;
    if (row.updated_at >= cutoffIso) continue;
    const { error } = await db.from(table).delete().eq("client_key", row.client_key);
    if (error) throw new Error(error.message);
    removed += 1;
  }
  return removed;
}
