// Delivery channels for reminders: Web Push (phones and browsers) and email (SMTP).
// Both are optional: without configuration they report "off" and nothing is sent.
import * as webpush from "web-push";
import { createTransport, type Transporter } from "nodemailer";
import type { Senders } from "./reminders";

export function pushConfigured(): boolean {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

let vapidSet = false;
function ensureVapid() {
  if (vapidSet) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:reminders@example.com",
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  vapidSet = true;
}

export const pushSender: Senders["push"] = async (sub, payload) => {
  if (!pushConfigured()) return "off";
  ensureVapid();
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
      { TTL: 60 * 60 * 24, urgency: "normal" },
    );
    return "sent";
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return "gone"; // the phone unsubscribed
    console.error("[push] failed", status ?? e);
    return "failed";
  }
};

export function emailConfigured(): boolean {
  return !!process.env.SMTP_URL;
}

let transport: Transporter | null = null;

export const emailSender: Senders["email"] = async (to, subject, text, html) => {
  if (!emailConfigured()) {
    console.log(`[email] (SMTP_URL not set, not sent) to ${to}: ${subject}\n${text}`);
    return "off";
  }
  transport ??= createTransport(process.env.SMTP_URL);
  try {
    await transport.sendMail({ from: process.env.EMAIL_FROM || "Sinop <reminders@example.com>", to, subject, text, html });
    return "sent";
  } catch (e) {
    console.error("[email] failed", e);
    return "failed";
  }
};

export const liveSenders: Senders = { push: pushSender, email: emailSender };
