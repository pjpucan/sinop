// Monthly spending limits per category, and how the month is tracking against them.
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { AnyDb } from "@/db";
import * as s from "@/db/schema";
import { daysInMonth, monthKey, monthRange, phDayOfMonth } from "./money";

export interface BudgetLine {
  category: string;
  limitCentavos: number | null;
  spentCentavos: number;
  pct: number | null;
  /** "ok" | "watch" (ahead of the month's pace or 80%+) | "over" */
  state: "ok" | "watch" | "over" | "none";
}

export async function getBudgetLimits(db: AnyDb, familyId: string) {
  const rows = await db.select().from(s.categoryBudgets).where(eq(s.categoryBudgets.familyId, familyId));
  return new Map(rows.map((r) => [r.category, r.limitCentavos]));
}

/** Replaces limits: null or 0 removes the limit for that category. */
export async function setBudgetLimits(db: AnyDb, familyId: string, limits: Record<string, number | null>) {
  await db.transaction(async (tx) => {
    for (const [category, limit] of Object.entries(limits)) {
      if (!limit || limit <= 0) {
        await tx.delete(s.categoryBudgets).where(and(eq(s.categoryBudgets.familyId, familyId), eq(s.categoryBudgets.category, category)));
      } else {
        await tx
          .insert(s.categoryBudgets)
          .values({ familyId, category, limitCentavos: limit })
          .onConflictDoUpdate({ target: [s.categoryBudgets.familyId, s.categoryBudgets.category], set: { limitCentavos: limit } });
      }
    }
  });
}

export async function spentByCategory(db: AnyDb, familyId: string, start: Date, end: Date) {
  const rows = await db
    .select({ category: s.expenses.category, total: sql<string>`sum(${s.expenses.amountCentavos})` })
    .from(s.expenses)
    .where(and(eq(s.expenses.familyId, familyId), gte(s.expenses.spentAt, start), lt(s.expenses.spentAt, end)))
    .groupBy(s.expenses.category);
  return new Map(rows.map((r) => [r.category, Number(r.total)]));
}

export function budgetState(limit: number | null, spent: number, period: string, now = new Date()): BudgetLine["state"] {
  if (!limit) return "none";
  if (spent > limit) return "over";
  if (spent >= limit * 0.8) return "watch";
  // Ahead of pace: spent a bigger share of the budget than of the month (current month only).
  if (period === monthKey(now)) {
    const share = phDayOfMonth(now) / daysInMonth(period);
    if (spent / limit > share + 0.15) return "watch";
  }
  return "ok";
}

export async function budgetStatus(db: AnyDb, familyId: string, period: string, now = new Date()): Promise<BudgetLine[]> {
  const { start, end } = monthRange(period);
  const [limits, spent] = await Promise.all([getBudgetLimits(db, familyId), spentByCategory(db, familyId, start, end)]);
  const cats = new Set([...limits.keys(), ...spent.keys()]);
  return [...cats]
    .map((category) => {
      const limit = limits.get(category) ?? null;
      const sp = spent.get(category) ?? 0;
      return {
        category,
        limitCentavos: limit,
        spentCentavos: sp,
        pct: limit ? Math.round((sp / limit) * 100) : null,
        state: budgetState(limit, sp, period, now),
      };
    })
    .sort((a, b) => b.spentCentavos - a.spentCentavos);
}
