import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { getAi } from "@/ai";
import { handleBotMessage } from "@/lib/bot";

// Facebook Messenger webhook.
// Setup: create a Meta app + Facebook Page, add the Messenger product, set the webhook
// URL to https://<your-domain>/api/messenger with MESSENGER_VERIFY_TOKEN, and subscribe
// to "messages". Note Meta's 24-hour messaging window: replies are fine, but scheduled
// pushes (e.g. the weekly summary) need an approved message tag or another channel.

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const token = process.env.MESSENGER_VERIFY_TOKEN;
  if (token && p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === token) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

function validSignature(raw: string, header: string | null): boolean {
  const secret = process.env.MESSENGER_APP_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production"; // allow local testing without a secret
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from("sha256=" + createHmac("sha256", secret).update(raw).digest("hex"));
  const got = Buffer.from(header);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

async function sendReply(psid: string, text: string) {
  const token = process.env.MESSENGER_PAGE_ACCESS_TOKEN;
  if (!token) {
    console.log(`[messenger] (no token, not sent) to ${psid}: ${text}`);
    return;
  }
  await fetch(`https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } }),
  });
}

interface MessagingEvent {
  sender?: { id?: string };
  message?: { text?: string; is_echo?: boolean; attachments?: { type: string }[] };
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!validSignature(raw, req.headers.get("x-hub-signature-256"))) {
    return new NextResponse("Bad signature", { status: 401 });
  }
  let body: { object?: string; entry?: { messaging?: MessagingEvent[] }[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad JSON", { status: 400 });
  }
  if (body.object !== "page") return new NextResponse("Ignored", { status: 404 });

  const db = await getDb();
  const ai = getAi();
  const replies: { psid: string; text: string }[] = [];
  for (const entry of body.entry ?? []) {
    for (const ev of entry.messaging ?? []) {
      const psid = ev.sender?.id;
      if (!psid || ev.message?.is_echo) continue;
      let reply: string;
      if (ev.message?.text) {
        reply = await handleBotMessage(db, ai, psid, ev.message.text);
      } else if (ev.message?.attachments?.length) {
        // Photo of a resibo / voice note: needs a real AI provider (see src/ai/index.ts).
        reply = "Got your file! Photos and voice notes can't be read yet. For now, type it, e.g. \"500 electricity\".";
      } else continue;
      replies.push({ psid, text: reply });
      await sendReply(psid, reply);
    }
  }
  // Replies are echoed in the response body to make local testing easy.
  return NextResponse.json({ ok: true, replies });
}
