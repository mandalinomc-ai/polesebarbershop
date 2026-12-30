import { NextResponse } from "next/server";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Rebuild the opening report and email it only to OWNER_REPORT_REVIEW_EMAIL. */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: "Non autorizzato." }, { status: 401 });
  }
  const auth = request.headers.get("authorization") || "";
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Non autorizzato." }, { status: 401 });
  }
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase non configurato." }, { status: 503 });
  }
  const db = getSupabaseAdmin();
  if (!db) {
    return NextResponse.json({ error: "Client non disponibile." }, { status: 503 });
  }
  try {
    const { sendOpeningReportForReview } = await import("@/lib/owner-mail");
    const report = await sendOpeningReportForReview(db);
    return NextResponse.json({ status: "ok", report });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invio report fallito";
    console.error("[cron/owner-report]", message);
    return NextResponse.json({ error: "Invio report fallito." }, { status: 503 });
  }
}
