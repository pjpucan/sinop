// Monthly report: income, spending vs budget, bills, goals, and plain-Filipino insights.
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { AnyDb } from "@/db";
import * as s from "@/db/schema";
import type { AiProvider } from "@/ai/types";
import { billsForMonth, type BillForMonth } from "./bills";
import { getBudgetLimits, spentByCategory } from "./budgets";
import { getBalances, type BucketWithBalance } from "./family";
import { goalContributionsBetween, listGoals, type GoalView } from "./goals";
import { monthLabel, monthRange, shiftMonth } from "./money";

export interface CategoryLine {
  category: string;
  spentCentavos: number;
  limitCentavos: number | null;
  prevSpentCentavos: number;
  sharePct: number;
}

export interface MonthlyReport {
  period: string;
  label: string;
  incomeCentavos: number;
  incomeByKind: { kind: string; amountCentavos: number }[];
  spentCentavos: number;
  netCentavos: number;
  savingsRatePct: number | null;
  prev: { incomeCentavos: number; spentCentavos: number };
  categories: CategoryLine[];
  bills: BillForMonth[];
  goals: (GoalView & { addedThisMonthCentavos: number })[];
  buckets: BucketWithBalance[];
  topExpenses: { date: Date; category: string; note: string | null; amountCentavos: number }[];
  trend: { period: string; incomeCentavos: number; spentCentavos: number }[];
  insights: string[];
}

async function incomeBetween(db: AnyDb, familyId: string, start: Date, end: Date) {
  const rows = await db
    .select({ kind: s.remittances.kind, total: sql<string>`sum(${s.remittances.amountCentavos})` })
    .from(s.remittances)
    .where(and(eq(s.remittances.familyId, familyId), gte(s.remittances.sentAt, start), lt(s.remittances.sentAt, end)))
    .groupBy(s.remittances.kind);
  return rows.map((r) => ({ kind: r.kind, amountCentavos: Number(r.total) }));
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export async function buildMonthlyReport(db: AnyDb, ai: AiProvider, familyId: string, period: string, now = new Date()): Promise<MonthlyReport> {
  const { start, end } = monthRange(period);
  const prevPeriod = shiftMonth(period, -1);
  const prevRange = monthRange(prevPeriod);

  const [incomeByKind, prevIncome, spent, prevSpent, limits, bills, goals, added, buckets, top] = await Promise.all([
    incomeBetween(db, familyId, start, end),
    incomeBetween(db, familyId, prevRange.start, prevRange.end),
    spentByCategory(db, familyId, start, end),
    spentByCategory(db, familyId, prevRange.start, prevRange.end),
    getBudgetLimits(db, familyId),
    billsForMonth(db, familyId, period, now),
    listGoals(db, familyId, now),
    goalContributionsBetween(db, familyId, start, end),
    getBalances(db, familyId),
    db
      .select()
      .from(s.expenses)
      .where(and(eq(s.expenses.familyId, familyId), gte(s.expenses.spentAt, start), lt(s.expenses.spentAt, end)))
      .orderBy(desc(s.expenses.amountCentavos))
      .limit(5),
  ]);

  // Six-month trend ending at this month.
  const trend = [];
  for (let i = 5; i >= 0; i--) {
    const p = shiftMonth(period, -i);
    const r = monthRange(p);
    const [inc, sp] = await Promise.all([incomeBetween(db, familyId, r.start, r.end), spentByCategory(db, familyId, r.start, r.end)]);
    trend.push({ period: p, incomeCentavos: sum(inc.map((x) => x.amountCentavos)), spentCentavos: sum([...sp.values()]) });
  }

  const incomeC = sum(incomeByKind.map((x) => x.amountCentavos));
  const spentC = sum([...spent.values()]);
  const cats = new Set([...spent.keys(), ...limits.keys()]);
  const categories: CategoryLine[] = [...cats]
    .map((category) => {
      const sp = spent.get(category) ?? 0;
      return {
        category,
        spentCentavos: sp,
        limitCentavos: limits.get(category) ?? null,
        prevSpentCentavos: prevSpent.get(category) ?? 0,
        sharePct: spentC ? Math.round((sp / spentC) * 100) : 0,
      };
    })
    .sort((a, b) => b.spentCentavos - a.spentCentavos);

  const goalsOut = goals.filter((g) => !g.archived).map((g) => ({ ...g, addedThisMonthCentavos: added.get(g.id) ?? 0 }));
  const pastMonths = trend.slice(0, 5).filter((t) => t.spentCentavos > 0);
  const avgSpend = pastMonths.length ? Math.round(sum(pastMonths.map((t) => t.spentCentavos)) / pastMonths.length) : spentC;
  const label = monthLabel(period);

  const insights = await ai.monthlyInsights({
    monthLabel: label,
    incomeCentavos: incomeC,
    spentCentavos: spentC,
    prevIncomeCentavos: sum(prevIncome.map((x) => x.amountCentavos)),
    prevSpentCentavos: sum([...prevSpent.values()]),
    savedToGoalsCentavos: sum(goalsOut.map((g) => g.addedThisMonthCentavos)),
    categories,
    billsUnpaid: bills.filter((b) => b.status !== "paid").length,
    billsOverdue: bills.filter((b) => b.status === "overdue").length,
    emergencyBalanceCentavos: buckets.find((b) => b.kind === "emergency")?.balanceCentavos ?? 0,
    avgMonthlySpendCentavos: avgSpend,
  });

  return {
    period,
    label,
    incomeCentavos: incomeC,
    incomeByKind,
    spentCentavos: spentC,
    netCentavos: incomeC - spentC,
    savingsRatePct: incomeC > 0 ? Math.round(((incomeC - spentC) / incomeC) * 100) : null,
    prev: { incomeCentavos: sum(prevIncome.map((x) => x.amountCentavos)), spentCentavos: sum([...prevSpent.values()]) },
    categories,
    bills,
    goals: goalsOut,
    buckets,
    topExpenses: top.map((e) => ({ date: e.spentAt, category: e.category, note: e.note, amountCentavos: e.amountCentavos })),
    trend,
    insights,
  };
}

function csvCell(v: string | number | null): string {
  const str = v === null ? "" : String(v);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

/** All income and expense rows for a month, for spreadsheets. */
export async function monthCsv(db: AnyDb, familyId: string, period: string): Promise<string> {
  const { start, end } = monthRange(period);
  const inc = await db
    .select()
    .from(s.remittances)
    .where(and(eq(s.remittances.familyId, familyId), gte(s.remittances.sentAt, start), lt(s.remittances.sentAt, end)))
    .orderBy(s.remittances.sentAt);
  const accts = new Map((await db.select().from(s.accounts).where(eq(s.accounts.familyId, familyId))).map((a) => [a.id, a.name]));
  const exp = await db
    .select({ e: s.expenses, bucket: s.buckets.name })
    .from(s.expenses)
    .innerJoin(s.buckets, eq(s.expenses.bucketId, s.buckets.id))
    .where(and(eq(s.expenses.familyId, familyId), gte(s.expenses.spentAt, start), lt(s.expenses.spentAt, end)))
    .orderBy(s.expenses.spentAt);
  const fmtDate = (d: Date) => new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const lines = [["date", "type", "category", "description", "bucket", "account", "amount_php"].join(",")];
  for (const r of inc) {
    lines.push([fmtDate(r.sentAt), "income", r.kind, [r.channel, r.note].filter(Boolean).join(" - "), "", r.accountId ? accts.get(r.accountId) ?? "" : "", (r.amountCentavos / 100).toFixed(2)].map(csvCell).join(","));
  }
  for (const { e, bucket } of exp) {
    lines.push([fmtDate(e.spentAt), "expense", e.category, e.note ?? "", bucket, e.accountId ? accts.get(e.accountId) ?? "" : "", (-e.amountCentavos / 100).toFixed(2)].map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}
