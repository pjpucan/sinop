// Named savings goals, funded from the family's "goal" bucket.
import { and, eq, inArray, sql, gte, lt } from "drizzle-orm";
import type { AnyDb } from "@/db";
import * as s from "@/db/schema";
import { getBalances } from "./family";

export interface GoalView {
  id: string;
  name: string;
  targetCentavos: number;
  targetDate: string | null;
  group: string | null;
  savedCentavos: number;
  pct: number;
  /** Suggested monthly amount to reach the target by the target date, if set. */
  monthlyNeededCentavos: number | null;
  archived: boolean;
}

function monthsUntil(dateStr: string, now = new Date()): number {
  const d = new Date(dateStr + "T00:00:00+08:00");
  const months = (d.getFullYear() - now.getFullYear()) * 12 + (d.getMonth() - now.getMonth());
  return Math.max(1, months);
}

export async function createGoal(
  db: AnyDb,
  input: { familyId: string; name: string; targetCentavos: number; targetDate?: string | null; group?: string | null },
) {
  if (!input.name.trim()) throw new Error("Goal needs a name");
  if (!Number.isSafeInteger(input.targetCentavos) || input.targetCentavos <= 0) throw new Error("Invalid target");
  const [row] = await db
    .insert(s.savingsGoals)
    .values({
      familyId: input.familyId,
      name: input.name.trim(),
      targetCentavos: input.targetCentavos,
      targetDate: input.targetDate || null,
      goalGroup: input.group || null,
    })
    .returning();
  return row;
}

export async function listGoals(db: AnyDb, familyId: string, now = new Date()): Promise<GoalView[]> {
  const goals = await db.select().from(s.savingsGoals).where(eq(s.savingsGoals.familyId, familyId)).orderBy(s.savingsGoals.createdAt);
  if (!goals.length) return [];
  const sums = await db
    .select({ goalId: s.goalContributions.goalId, total: sql<string>`coalesce(sum(${s.goalContributions.amountCentavos}), 0)` })
    .from(s.goalContributions)
    .where(inArray(s.goalContributions.goalId, goals.map((g) => g.id)))
    .groupBy(s.goalContributions.goalId);
  const saved = new Map(sums.map((r) => [r.goalId, Number(r.total)]));
  return goals.map((g) => {
    const sv = saved.get(g.id) ?? 0;
    const remaining = Math.max(0, g.targetCentavos - sv);
    return {
      id: g.id,
      name: g.name,
      targetCentavos: g.targetCentavos,
      targetDate: g.targetDate,
      group: g.goalGroup,
      savedCentavos: sv,
      pct: Math.min(100, Math.round((sv / g.targetCentavos) * 100)),
      monthlyNeededCentavos: g.targetDate && remaining > 0 ? Math.ceil(remaining / monthsUntil(g.targetDate, now)) : null,
      archived: g.archived,
    };
  });
}

/** Money in the goal bucket that hasn't been set aside for a named goal yet. */
export async function unassignedGoalMoney(db: AnyDb, familyId: string): Promise<number> {
  const balances = await getBalances(db, familyId);
  const goalBucket = balances.find((b) => b.kind === "goal")?.balanceCentavos ?? 0;
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${s.goalContributions.amountCentavos}), 0)` })
    .from(s.goalContributions)
    .innerJoin(s.savingsGoals, eq(s.goalContributions.goalId, s.savingsGoals.id))
    .where(eq(s.savingsGoals.familyId, familyId));
  return goalBucket - Number(row?.total ?? 0);
}

/** Set aside (positive) or take back (negative) money for a goal. */
export async function contributeToGoal(
  db: AnyDb,
  input: { familyId: string; goalId: string; amountCentavos: number; note?: string | null },
) {
  if (!Number.isSafeInteger(input.amountCentavos) || input.amountCentavos === 0) throw new Error("Invalid amount");
  const goals = await listGoals(db, input.familyId);
  const goal = goals.find((g) => g.id === input.goalId);
  if (!goal) throw new Error("Goal not found");
  if (input.amountCentavos > 0) {
    const free = await unassignedGoalMoney(db, input.familyId);
    if (input.amountCentavos > free) throw new Error("Not enough unassigned money in the savings bucket for this.");
  } else if (-input.amountCentavos > goal.savedCentavos) {
    throw new Error("That is more than what has been saved for this goal.");
  }
  const [row] = await db
    .insert(s.goalContributions)
    .values({ goalId: input.goalId, amountCentavos: input.amountCentavos, note: input.note ?? null })
    .returning();
  return row;
}

export async function setGoalArchived(db: AnyDb, familyId: string, goalId: string, archived: boolean) {
  await db.update(s.savingsGoals).set({ archived }).where(and(eq(s.savingsGoals.id, goalId), eq(s.savingsGoals.familyId, familyId)));
}

/** Net amount set aside for each goal within a period. */
export async function goalContributionsBetween(db: AnyDb, familyId: string, start: Date, end: Date) {
  const rows = await db
    .select({ goalId: s.goalContributions.goalId, total: sql<string>`coalesce(sum(${s.goalContributions.amountCentavos}), 0)` })
    .from(s.goalContributions)
    .innerJoin(s.savingsGoals, eq(s.goalContributions.goalId, s.savingsGoals.id))
    .where(and(eq(s.savingsGoals.familyId, familyId), gte(s.goalContributions.createdAt, start), lt(s.goalContributions.createdAt, end)))
    .groupBy(s.goalContributions.goalId);
  return new Map(rows.map((r) => [r.goalId, Number(r.total)]));
}
