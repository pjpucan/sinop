import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { runReminders } from "@/lib/reminders";
import { liveSenders } from "@/lib/notify";

// Runs once a day (see vercel.json; 00:00 UTC = 8:00 AM in the Philippines).
// Protected by CRON_SECRET: Vercel Cron sends "Authorization: Bearer <CRON_SECRET>" automatically.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") return new NextResponse("CRON_SECRET is not set", { status: 500 });
  } else if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const db = await getDb();
  const appUrl = process.env.APP_URL || req.nextUrl.origin;
  const result = await runReminders(db, liveSenders, { appUrl });
  return NextResponse.json({ ok: true, ...result });
}
