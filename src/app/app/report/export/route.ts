import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { getSessionUserId } from "@/lib/auth";
import { getMembership } from "@/lib/family";
import { monthCsv } from "@/lib/report";
import { isMonthKey, monthKey } from "@/lib/money";

export async function GET(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return new NextResponse("Unauthorized", { status: 401 });
  const db = await getDb();
  const m = await getMembership(db, userId);
  if (!m) return new NextResponse("No family", { status: 404 });
  const month = req.nextUrl.searchParams.get("month");
  const period = isMonthKey(month) ? month : monthKey();
  const csv = await monthCsv(db, m.family.id, period);
  return new NextResponse("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="report-${period}.csv"`,
    },
  });
}
