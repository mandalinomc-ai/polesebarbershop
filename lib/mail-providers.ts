import nodemailer from "nodemailer";
import { getAdminEmail, isResendTestFrom, SITE } from "./site-config";

const FORMSUBMIT_HOST = ["formsubmit", "co"].join(".");

function mailAttachments(
  ics?: { filename: string; content: string },
  files?: { filename: string; content: string; contentType: string }[],
) {
  const attachments = [
    ...(ics
      ? [{
          filename: ics.filename,
          content: ics.content,
          contentType: "text/calendar; charset=utf-8",
        }]
      : []),
    ...(files || []).map((file) => ({
      filename: file.filename,
      content: file.content,
      contentType: file.contentType,
    })),
  ];
  return attachments.length ? attachments : undefined;
}

export function isMailgunConfigured(): boolean {
  const key = process.env.MAILGUN_API_KEY?.trim() || "";
  const domain = process.env.MAILGUN_DOMAIN?.trim() || "";
  return Boolean(key && domain && !domain.includes("example.com"));
}

/** Salon HTML form relay (FormSubmit) — last resort when Resend test-mode 403s Felice. */
export function isSalonFormRelayEnabled(): boolean {
  const raw = (process.env.SALON_FORM_RELAY || "").trim().toLowerCase();
  if (raw === "off" || raw === "false" || raw === "0") return false;
  if (raw === "formsubmit" || raw === "on" || raw === "true") return true;
  // Production default: Felice still gets salon alerts without a verified domain.
  return process.env.NODE_ENV === "production";
}

export function mailgunFromAddress(): string {
  const from = process.env.MAILGUN_FROM?.trim() || "";
  if (from && from.includes("@")) return from;
  const domain = process.env.MAILGUN_DOMAIN?.trim() || "mg.localhost";
  return `Felice Polese Barber Shop <noreply@${domain}>`;
}

export function isResendTestRecipientError(error: string): boolean {
  return /testing emails|only send testing|invalid_access|resend\.dev/i.test(error);
}

export function isResendAllowedRecipient(to: string): boolean {
  if (!isResendTestFrom()) return true;
  const notify = process.env.NOTIFY_EMAIL?.trim().toLowerCase() || "";
  if (notify && to.trim().toLowerCase() === notify) return true;
  return false;
}

export type ProviderSendResult =
  | { ok: true; id?: string; provider: "gmail" | "smtp" | "mailgun" | "formsubmit" | "resend" }
  | { ok: false; error: string; provider: "gmail" | "smtp" | "mailgun" | "formsubmit" | "resend" };

export function gmailSmtpUser(): string {
  return process.env.GMAIL_USER?.trim() || getAdminEmail();
}

/** Gmail "password per le app" — sends as the salon inbox to any recipient. */
export function isGmailSmtpConfigured(): boolean {
  const pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  const user = gmailSmtpUser();
  return pass.length >= 8 && user.includes("@");
}

/** Aruba (or generic) SMTP — SMTP_HOST + SMTP_USER + SMTP_PASS. */
export function isSmtpConfigured(): boolean {
  const host = process.env.SMTP_HOST?.trim() || "";
  const user = process.env.SMTP_USER?.trim() || "";
  const pass = process.env.SMTP_PASS?.trim() || "";
  return Boolean(host && user.includes("@") && pass.length >= 4);
}

export function smtpFromAddress(): string {
  const from = process.env.SMTP_FROM?.trim() || "";
  if (from.includes("@")) return from;
  const user = process.env.SMTP_USER?.trim() || "";
  return user ? `${SITE.name} <${user}>` : `${SITE.name} <noreply@localhost>`;
}

export async function sendViaSmtp(opts: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  ics?: { filename: string; content: string };
  files?: { filename: string; content: string; contentType: string }[];
}): Promise<ProviderSendResult> {
  if (!isSmtpConfigured()) {
    return { ok: false, provider: "smtp", error: "SMTP non configurato." };
  }
  const host = process.env.SMTP_HOST!.trim();
  const port = Number(process.env.SMTP_PORT || "465");
  const secureRaw = (process.env.SMTP_SECURE || "true").trim().toLowerCase();
  const secure = secureRaw === "true" || secureRaw === "1" || port === 465;
  const user = process.env.SMTP_USER!.trim();
  const pass = process.env.SMTP_PASS!.trim();
  try {
    const transporter = nodemailer.createTransport({
      host,
      port: Number.isFinite(port) ? port : 465,
      secure,
      auth: { user, pass },
    });
    const info = await transporter.sendMail({
      from: smtpFromAddress(),
      to: opts.to,
      replyTo: opts.replyTo || process.env.MAIL_REPLY_TO?.trim() || getAdminEmail(),
      subject: opts.subject,
      html: opts.html,
      text: opts.text,
      attachments: mailAttachments(opts.ics, opts.files),
    });
    return { ok: true, provider: "smtp", id: info.messageId };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invio SMTP fallito";
    return { ok: false, provider: "smtp", error: message };
  }
}

export async function sendViaGmail(opts: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  ics?: { filename: string; content: string };
  files?: { filename: string; content: string; contentType: string }[];
}): Promise<ProviderSendResult> {
  if (!isGmailSmtpConfigured()) {
    return { ok: false, provider: "gmail", error: "Gmail non configurato." };
  }
  const user = gmailSmtpUser();
  const pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  try {
    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user, pass },
    });
    const info = await transporter.sendMail({
      from: `${SITE.name} <${user}>`,
      to: opts.to,
      replyTo: opts.replyTo || getAdminEmail(),
      subject: opts.subject,
      html: opts.html,
      text: opts.text,
      attachments: mailAttachments(opts.ics, opts.files),
    });
    return { ok: true, provider: "gmail", id: info.messageId };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invio Gmail fallito";
    return { ok: false, provider: "gmail", error: message };
  }
}

export async function sendViaMailgun(opts: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  ics?: { filename: string; content: string };
}): Promise<ProviderSendResult> {
  const key = process.env.MAILGUN_API_KEY?.trim() || "";
  const domain = process.env.MAILGUN_DOMAIN?.trim() || "";
  if (!key || !domain) {
    return { ok: false, provider: "mailgun", error: "Mailgun non configurato." };
  }
  const region = (process.env.MAILGUN_REGION || "").trim().toLowerCase();
  const host = region === "eu" ? "api.eu.mailgun.net" : "api.mailgun.net";
  const body = new FormData();
  body.append("from", mailgunFromAddress());
  body.append("to", opts.to);
  body.append("subject", opts.subject);
  body.append("html", opts.html);
  if (opts.text) body.append("text", opts.text);
  body.append("h:Reply-To", opts.replyTo || getAdminEmail());
  if (opts.ics) {
    body.append(
      "attachment",
      new Blob([opts.ics.content], { type: "text/calendar; charset=utf-8" }),
      opts.ics.filename,
    );
  }
  try {
    const res = await fetch(`https://${host}/v3/${domain}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`api:${key}`).toString("base64")}`,
      },
      body,
    });
    const raw = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        provider: "mailgun",
        error: mailgunErrorMessage(res.status, raw),
      };
    }
    let id: string | undefined;
    try {
      id = (JSON.parse(raw) as { id?: string }).id;
    } catch {
      /* ignore */
    }
    return { ok: true, provider: "mailgun", id };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invio Mailgun fallito";
    return { ok: false, provider: "mailgun", error: message };
  }
}

function mailgunErrorMessage(status: number, raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { message?: string };
    if (parsed.message) return parsed.message;
  } catch {
    /* ignore */
  }
  return raw?.slice(0, 240) || `Mailgun HTTP ${status}`;
}

export function salonFormSubmitUrl(to: string): string {
  return `https://${FORMSUBMIT_HOST}/ajax/${encodeURIComponent(to.trim().toLowerCase())}`;
}

export async function sendViaFormSubmit(opts: {
  to: string;
  subject: string;
  text: string;
}): Promise<ProviderSendResult> {
  if (!isSalonFormRelayEnabled()) {
    return { ok: false, provider: "formsubmit", error: "Relay salone disattivato." };
  }
  try {
    const res = await fetch(salonFormSubmitUrl(opts.to), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        _subject: opts.subject,
        _template: "box",
        _captcha: "false",
        message: opts.text,
      }),
    });
    const raw = await res.text();
    if (res.ok && !/just a moment|cloudflare/i.test(raw)) {
      let parsed: { success?: string; message?: string; error?: string } = {};
      try {
        parsed = JSON.parse(raw) as typeof parsed;
      } catch {
        /* HTML thank-you still counts as delivered/activation */
      }
      const note = `${parsed.success || ""} ${parsed.message || ""}`.toLowerCase();
      if (/activat|confirm your email|check your email/.test(note)) {
        console.warn("[email] relay salone: prima attivazione, Felice deve cliccare il link nella mail", {
          to: opts.to,
        });
      }
      return { ok: true, provider: "formsubmit" };
    }
    return sendViaFormSubmitUrlEncoded(opts, raw, res.status);
  } catch (error) {
    return sendViaFormSubmitUrlEncoded(opts, error instanceof Error ? error.message : "Relay salone fallito", 0);
  }
}

async function sendViaFormSubmitUrlEncoded(
  opts: { to: string; subject: string; text: string },
  previousError: string,
  previousStatus: number,
): Promise<ProviderSendResult> {
  try {
    const body = new URLSearchParams({
      _subject: opts.subject,
      _template: "box",
      _captcha: "false",
      message: opts.text,
    });
    const res = await fetch(`https://${FORMSUBMIT_HOST}/${encodeURIComponent(opts.to.trim().toLowerCase())}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/html,application/json",
      },
      body,
      redirect: "follow",
    });
    const raw = await res.text();
    if (res.ok && !/just a moment|cloudflare/i.test(raw)) {
      return { ok: true, provider: "formsubmit" };
    }
    return {
      ok: false,
      provider: "formsubmit",
      error: previousError?.slice(0, 180) || `Relay HTTP ${previousStatus || res.status}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : previousError;
    return { ok: false, provider: "formsubmit", error: message };
  }
}

export async function sendViaResend(opts: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}): Promise<ProviderSendResult> {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return { ok: false, provider: "resend", error: "RESEND_API_KEY mancante" };
  const from =
    process.env.RESEND_FROM?.trim() ||
    `${SITE.name} <prenotazioni@felicepolesebarbershop.it>`;
  const replyTo = opts.replyTo?.trim() || process.env.MAIL_REPLY_TO?.trim() || getAdminEmail();
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: opts.to,
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
        reply_to: replyTo,
      }),
    });
    const data = (await res.json()) as { id?: string; message?: string };
    if (res.ok && data.id) return { ok: true, provider: "resend", id: data.id };
    return { ok: false, provider: "resend", error: data.message || `HTTP ${res.status}` };
  } catch (error) {
    return { ok: false, provider: "resend", error: error instanceof Error ? error.message : "Resend error" };
  }
}
