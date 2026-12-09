// Data access for families, buckets, remittances, expenses and requests.
// Every function takes the db handle so it can run against Supabase or PGlite (tests).
import { and, desc, eq, gte, lt, sql, inArray } from "drizzle-orm";
import { randomInt } from "node:crypto";
import type { AnyDb } from "@/db";
import * as s from "@/db/schema";
import { DEFAULT_BUCKETS, type IncomeKind } from "./config";
import { splitAmount } from "./money";
import type { AiProvider, BucketBalance, BucketKind, RequestAdvice } from "@/ai/types";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function makeCode(length = 6): string {
  let out = "";
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

export type Role = "sender" | "manager" | "member";

export async function createFamily(
  db: AnyDb,
  input: {
    userId: string;
    displayName: string;
    familyName: string;
    role: Role;
    relation?: string | null;
    senderCurrency?: string | null;
  },
) {
  return db.transaction(async (tx) => {
    const [family] = await tx
      .insert(s.families)
      .values({ name: input.familyName, inviteCode: makeCode(), senderCurrency: input.senderCurrency || null })
      .returning();
    const [member] = await tx
      .insert(s.members)
      .values({
        familyId: family.id,
        userId: input.userId,
        displayName: input.displayName,
        relation: input.relation || null,
        role: input.role,
      })
      .returning();
    await tx.insert(s.buckets).values(DEFAULT_BUCKETS.map((b) => ({ ...b, familyId: family.id })));
    return { family, member };
  });
}

export async function joinFamily(
  db: AnyDb,
  input: { userId: string; displayName: string; inviteCode: string; relation?: string | null; role?: Role },
) {
  const code = input.inviteCode.trim().toUpperCase();
  const [family] = await db.select().from(s.families).where(eq(s.families.inviteCode, code));
  if (!family) return { error: "No family plan uses that invite code." as const };
  const existing = await db
    .select()
    .from(s.members)
    .where(and(eq(s.members.familyId, family.id), eq(s.members.userId, input.userId)));
  if (existing.length) return { family, member: existing[0] };
  const [member] = await db
    .insert(s.members)
    .values({
      familyId: family.id,
      userId: input.userId,
      displayName: input.displayName,
      relation: input.relation || null,
      role: input.role ?? "member",
    })
    .returning();
  return { family, member };
}

/** v1: each user belongs to one family (their first membership). */
export async function getMembership(db: AnyDb, userId: string) {
  const rows = await db
    .select({ member: s.members, family: s.families })
    .from(s.members)
    .innerJoin(s.families, eq(s.members.familyId, s.families.id))
    .where(eq(s.members.userId, userId))
    .orderBy(s.members.createdAt)
    .limit(1);
  return rows[0] ?? null;
}

export async function getMembers(db: AnyDb, familyId: string) {
  return db.select().from(s.members).where(eq(s.members.familyId, familyId)).orderBy(s.members.createdAt);
}

export async function getBuckets(db: AnyDb, familyId: string) {
  return db.select().from(s.buckets).where(eq(s.buckets.familyId, familyId)).orderBy(s.buckets.sortOrder);
}

export interface BucketWithBalance extends BucketBalance {
  id: string;
  splitPct: number;
  allocatedCentavos: number;
  spentCentavos: number;
}

export async function getBalances(db: AnyDb, familyId: string): Promise<BucketWithBalance[]> {
  const bs = await getBuckets(db, familyId);
  if (!bs.length) return [];
  const ids = bs.map((b) => b.id);
  const alloc = await db
    .select({ bucketId: s.allocations.bucketId, total: sql<string>`coalesce(sum(${s.allocations.amountCentavos}), 0)` })
    .from(s.allocations)
    .where(inArray(s.allocations.bucketId, ids))
    .groupBy(s.allocations.bucketId);
  const spent = await db
    .select({ bucketId: s.expenses.bucketId, total: sql<string>`coalesce(sum(${s.expenses.amountCentavos}), 0)` })
    .from(s.expenses)
    .where(inArray(s.expenses.bucketId, ids))
    .groupBy(s.expenses.bucketId);
  const a = new Map(alloc.map((r) => [r.bucketId, Number(r.total)]));
  const e = new Map(spent.map((r) => [r.bucketId, Number(r.total)]));
  return bs.map((b) => {
    const allocated = a.get(b.id) ?? 0;
    const spentC = e.get(b.id) ?? 0;
    return {
      id: b.id,
      kind: b.kind as BucketKind,
      name: b.name,
      splitPct: b.splitPct,
      targetCentavos: b.targetCentavos ?? null,
      allocatedCentavos: allocated,
      spentCentavos: spentC,
      balanceCentavos: allocated - spentC,
    };
  });
}

export async function addRemittance(
  db: AnyDb,
  input: {
    familyId: string;
    senderMemberId: string | null;
    amountCentavos: number;
    kind?: IncomeKind;
    foreignAmount?: number | null;
    foreignCurrency?: string | null;
    fxRate?: number | null;
    channel?: string | null;
    reference?: string | null;
    note?: string | null;
    source?: "manual" | "text" | "receipt" | "voice" | "messenger" | "import";
    sentAt?: Date;
    accountId?: string | null;
    importHash?: string | null;
  },
) {
  if (!Number.isSafeInteger(input.amountCentavos) || input.amountCentavos <= 0) throw new Error("Invalid amount");
  return db.transaction(async (tx) => {
    const bs = await tx.select().from(s.buckets).where(eq(s.buckets.familyId, input.familyId)).orderBy(s.buckets.sortOrder);
    const [rem] = await tx
      .insert(s.remittances)
      .values({
        familyId: input.familyId,
        senderMemberId: input.senderMemberId,
        amountCentavos: input.amountCentavos,
        kind: input.kind ?? "salary",
        foreignAmount: input.foreignAmount != null ? String(input.foreignAmount) : null,
        foreignCurrency: input.foreignCurrency ?? null,
        fxRate: input.fxRate != null ? String(input.fxRate) : null,
        channel: input.channel ?? null,
        reference: input.reference ?? null,
        note: input.note ?? null,
        source: input.source ?? "manual",
        sentAt: input.sentAt ?? new Date(),
        accountId: input.accountId ?? null,
        importHash: input.importHash ?? null,
      })
      .returning();
    const parts = splitAmount(input.amountCentavos, bs.map((b) => ({ id: b.id, splitPct: b.splitPct })));
    const rows = parts.filter((p) => p.amount > 0).map((p) => ({ remittanceId: rem.id, bucketId: p.id, amountCentavos: p.amount }));
    if (rows.length) await tx.insert(s.allocations).values(rows);
    return { remittance: rem, allocations: parts };
  });
}

export async function addExpense(
  db: AnyDb,
  input: {
    familyId: string;
    memberId: string | null;
    bucketKind?: BucketKind;
    bucketId?: string;
    amountCentavos: number;
    category: string;
    note?: string | null;
    source?: "manual" | "text" | "receipt" | "voice" | "messenger" | "import";
    requestId?: string | null;
    spentAt?: Date;
    accountId?: string | null;
    importHash?: string | null;
  },
) {
  if (!Number.isSafeInteger(input.amountCentavos) || input.amountCentavos <= 0) throw new Error("Invalid amount");
  const bs = await getBuckets(db, input.familyId);
  const target = input.bucketId
    ? bs.find((b) => b.id === input.bucketId)
    : bs.find((b) => b.kind === (input.bucketKind ?? "needs"));
  if (!target) throw new Error("Bucket not found for this family");
  const [row] = await db
    .insert(s.expenses)
    .values({
      familyId: input.familyId,
      memberId: input.memberId,
      bucketId: target.id,
      amountCentavos: input.amountCentavos,
      category: input.category,
      note: input.note ?? null,
      source: input.source ?? "manual",
      requestId: input.requestId ?? null,
      spentAt: input.spentAt ?? new Date(),
      accountId: input.accountId ?? null,
      importHash: input.importHash ?? null,
    })
    .returning();
  return row;
}

export async function updatePlan(
  db: AnyDb,
  familyId: string,
  updates: { id: string; splitPct: number; targetCentavos: number | null; name?: string }[],
) {
  const sum = updates.reduce((a, u) => a + u.splitPct, 0);
  if (sum !== 100) throw new Error("Split must add up to 100");
  await db.transaction(async (tx) => {
    for (const u of updates) {
      await tx
        .update(s.buckets)
        .set({ splitPct: u.splitPct, targetCentavos: u.targetCentavos, ...(u.name ? { name: u.name } : {}) })
        .where(and(eq(s.buckets.id, u.id), eq(s.buckets.familyId, familyId)));
    }
  });
}

export async function countRecentRequests(db: AnyDb, familyId: string, since: Date) {
  const [row] = await db
    .select({ n: sql<string>`count(*)` })
    .from(s.moneyRequests)
    .where(and(eq(s.moneyRequests.familyId, familyId), gte(s.moneyRequests.createdAt, since)));
  return Number(row?.n ?? 0);
}

export async function createRequest(
  db: AnyDb,
  ai: AiProvider,
  input: { familyId: string; requesterMemberId: string; amountCentavos: number; category: string; reason: string },
) {
  if (!Number.isSafeInteger(input.amountCentavos) || input.amountCentavos <= 0) throw new Error("Invalid amount");
  const balances = await getBalances(db, input.familyId);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const recent = await countRecentRequests(db, input.familyId, thirtyDaysAgo);
  const advice = await ai.checkRequest({
    amountCentavos: input.amountCentavos,
    category: input.category,
    reason: input.reason,
    balances,
    requestsLast30Days: recent,
  });
  const [row] = await db
    .insert(s.moneyRequests)
    .values({ ...input, aiAdvice: JSON.stringify(advice) })
    .returning();
  return { request: row, advice };
}

export function parseAdvice(raw: string | null): RequestAdvice | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as RequestAdvice;
  } catch {
    return null;
  }
}

/**
 * Approving a request records the money as spent from the suggested bucket
 * (or the bucket the decider picks). Declining just closes it with a note.
 */
export async function decideRequest(
  db: AnyDb,
  input: { familyId: string; requestId: string; deciderMemberId: string; approve: boolean; note?: string | null; bucketKind?: BucketKind },
) {
  return db.transaction(async (tx) => {
    const [req] = await tx
      .select()
      .from(s.moneyRequests)
      .where(and(eq(s.moneyRequests.id, input.requestId), eq(s.moneyRequests.familyId, input.familyId)));
    if (!req) throw new Error("Request not found");
    if (req.status !== "pending") throw new Error("Request already decided");
    const [updated] = await tx
      .update(s.moneyRequests)
      .set({
        status: input.approve ? "approved" : "declined",
        decidedByMemberId: input.deciderMemberId,
        decisionNote: input.note ?? null,
        decidedAt: new Date(),
      })
      .where(eq(s.moneyRequests.id, req.id))
      .returning();
    if (input.approve) {
      const advice = parseAdvice(req.aiAdvice);
      const kind = input.bucketKind ?? advice?.suggestedBucket ?? "needs";
      const balances = await getBalances(tx as unknown as AnyDb, input.familyId);
      const parts = planRequestPayment(req.amountCentavos, kind, balances);
      for (const p of parts) {
        const b = balances.find((x) => x.kind === p.kind);
        if (!b) throw new Error("Bucket not found");
        await tx.insert(s.expenses).values({
          familyId: input.familyId,
          memberId: req.requesterMemberId,
          bucketId: b.id,
          amountCentavos: p.amount,
          category: req.category,
          note: `Request: ${req.reason}`,
          source: "manual",
          requestId: req.id,
        });
      }
    }
    return updated;
  });
}

/**
 * Decides which buckets pay for an approved request, matching what the plan check told the family:
 * - emergency: use the emergency fund first, then needs for the rest
 * - goal: use needs first, then savings for the rest
 * - needs: all from needs
 * Whatever is still uncovered stays on the primary bucket (it can go negative, and the report shows it).
 */
export function planRequestPayment(
  amount: number,
  kind: BucketKind,
  balances: { kind: BucketKind; balanceCentavos: number }[],
): { kind: BucketKind; amount: number }[] {
  const bal = (k: BucketKind) => Math.max(0, balances.find((b) => b.kind === k)?.balanceCentavos ?? 0);
  const order: BucketKind[] = kind === "emergency" ? ["emergency", "needs"] : kind === "goal" ? ["needs", "goal"] : ["needs"];
  const parts: { kind: BucketKind; amount: number }[] = [];
  let left = amount;
  for (const k of order) {
    const take = Math.min(left, bal(k));
    if (take > 0) parts.push({ kind: k, amount: take });
    left -= take;
  }
  if (left > 0) {
    const primary = parts.find((p) => p.kind === kind);
    if (primary) primary.amount += left;
    else parts.push({ kind, amount: left });
  }
  return parts;
}

export async function listRemittances(db: AnyDb, familyId: string, limit = 50) {
  return db
    .select({ r: s.remittances, senderName: s.members.displayName })
    .from(s.remittances)
    .leftJoin(s.members, eq(s.remittances.senderMemberId, s.members.id))
    .where(eq(s.remittances.familyId, familyId))
    .orderBy(desc(s.remittances.sentAt))
    .limit(limit);
}

export async function getRemittance(db: AnyDb, familyId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await db.select().from(s.remittances).where(and(eq(s.remittances.familyId, familyId), eq(s.remittances.id, id)));
  return r ?? null;
}

/**
 * Edits an income entry. When the amount changes, its bucket split is redone
 * with the family's current split percentages.
 */
export async function updateRemittance(
  db: AnyDb,
  familyId: string,
  id: string,
  patch: {
    amountCentavos: number;
    kind: IncomeKind;
    foreignAmount: number | null;
    foreignCurrency: string | null;
    fxRate: number | null;
    channel: string | null;
    reference: string | null;
    note: string | null;
    sentAt: Date;
    accountId: string | null;
  },
) {
  if (!Number.isSafeInteger(patch.amountCentavos) || patch.amountCentavos <= 0) throw new Error("Invalid amount");
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(s.remittances).where(and(eq(s.remittances.familyId, familyId), eq(s.remittances.id, id)));
    if (!old) return null;
    const [rem] = await tx
      .update(s.remittances)
      .set({
        ...patch,
        foreignAmount: patch.foreignAmount != null ? String(patch.foreignAmount) : null,
        fxRate: patch.fxRate != null ? String(patch.fxRate) : null,
      })
      .where(eq(s.remittances.id, id))
      .returning();
    if (old.amountCentavos !== patch.amountCentavos) {
      await tx.delete(s.allocations).where(eq(s.allocations.remittanceId, id));
      const bs = await tx.select().from(s.buckets).where(eq(s.buckets.familyId, familyId)).orderBy(s.buckets.sortOrder);
      const parts = splitAmount(patch.amountCentavos, bs.map((b) => ({ id: b.id, splitPct: b.splitPct })));
      const rows = parts.filter((p) => p.amount > 0).map((p) => ({ remittanceId: id, bucketId: p.id, amountCentavos: p.amount }));
      if (rows.length) await tx.insert(s.allocations).values(rows);
    }
    return rem;
  });
}

/** Deletes an income entry; its bucket allocations go with it. */
export async function deleteRemittance(db: AnyDb, familyId: string, id: string) {
  const rows = await db
    .delete(s.remittances)
    .where(and(eq(s.remittances.familyId, familyId), eq(s.remittances.id, id)))
    .returning({ id: s.remittances.id });
  return rows.length > 0;
}

export async function getExpense(db: AnyDb, familyId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [e] = await db.select().from(s.expenses).where(and(eq(s.expenses.familyId, familyId), eq(s.expenses.id, id)));
  if (!e) return null;
  const [bp] = await db.select({ id: s.billPayments.id }).from(s.billPayments).where(eq(s.billPayments.expenseId, e.id));
  return { ...e, isBillPayment: !!bp };
}

/** Edits an expense. A bill payment's recorded amount follows the expense. */
export async function updateExpense(
  db: AnyDb,
  familyId: string,
  id: string,
  patch: { amountCentavos: number; bucketId: string; category: string; note: string | null; spentAt: Date; accountId: string | null },
) {
  if (!Number.isSafeInteger(patch.amountCentavos) || patch.amountCentavos <= 0) throw new Error("Invalid amount");
  const bs = await getBuckets(db, familyId);
  if (!bs.some((b) => b.id === patch.bucketId)) throw new Error("Bucket not found for this family");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(s.expenses)
      .set(patch)
      .where(and(eq(s.expenses.familyId, familyId), eq(s.expenses.id, id)))
      .returning();
    if (!row) return null;
    await tx.update(s.billPayments).set({ amountCentavos: patch.amountCentavos }).where(eq(s.billPayments.expenseId, id));
    return row;
  });
}

/** Deletes an expense. If it paid a bill, that bill goes back to unpaid for the month. */
export async function deleteExpense(db: AnyDb, familyId: string, id: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ id: s.expenses.id }).from(s.expenses).where(and(eq(s.expenses.familyId, familyId), eq(s.expenses.id, id)));
    if (!row) return false;
    await tx.delete(s.billPayments).where(eq(s.billPayments.expenseId, id));
    await tx.delete(s.expenses).where(eq(s.expenses.id, id));
    return true;
  });
}

export async function listExpenses(db: AnyDb, familyId: string, limit = 50) {
  return db
    .select({ e: s.expenses, memberName: s.members.displayName, bucketName: s.buckets.name })
    .from(s.expenses)
    .leftJoin(s.members, eq(s.expenses.memberId, s.members.id))
    .innerJoin(s.buckets, eq(s.expenses.bucketId, s.buckets.id))
    .where(eq(s.expenses.familyId, familyId))
    .orderBy(desc(s.expenses.spentAt))
    .limit(limit);
}

export async function listRequests(db: AnyDb, familyId: string, limit = 50) {
  return db
    .select({ q: s.moneyRequests, requesterName: s.members.displayName })
    .from(s.moneyRequests)
    .leftJoin(s.members, eq(s.moneyRequests.requesterMemberId, s.members.id))
    .where(eq(s.moneyRequests.familyId, familyId))
    .orderBy(desc(s.moneyRequests.createdAt))
    .limit(limit);
}

export async function periodStats(db: AnyDb, familyId: string, since: Date, until: Date = new Date("9999-12-31T00:00:00Z")) {
  const [rec] = await db
    .select({ total: sql<string>`coalesce(sum(${s.remittances.amountCentavos}), 0)` })
    .from(s.remittances)
    .where(and(eq(s.remittances.familyId, familyId), gte(s.remittances.sentAt, since), lt(s.remittances.sentAt, until)));
  const [sp] = await db
    .select({ total: sql<string>`coalesce(sum(${s.expenses.amountCentavos}), 0)` })
    .from(s.expenses)
    .where(and(eq(s.expenses.familyId, familyId), gte(s.expenses.spentAt, since), lt(s.expenses.spentAt, until)));
  const cats = await db
    .select({ category: s.expenses.category, total: sql<string>`sum(${s.expenses.amountCentavos})` })
    .from(s.expenses)
    .where(and(eq(s.expenses.familyId, familyId), gte(s.expenses.spentAt, since), lt(s.expenses.spentAt, until)))
    .groupBy(s.expenses.category)
    .orderBy(desc(sql`sum(${s.expenses.amountCentavos})`));
  const reqs = await db
    .select({ status: s.moneyRequests.status, n: sql<string>`count(*)` })
    .from(s.moneyRequests)
    .where(and(eq(s.moneyRequests.familyId, familyId), gte(s.moneyRequests.createdAt, since), lt(s.moneyRequests.createdAt, until)))
    .groupBy(s.moneyRequests.status);
  const byStatus = Object.fromEntries(reqs.map((r) => [r.status, Number(r.n)]));
  return {
    receivedCentavos: Number(rec?.total ?? 0),
    spentCentavos: Number(sp?.total ?? 0),
    topCategories: cats.map((c) => ({ category: c.category, amountCentavos: Number(c.total) })),
    requestsApproved: byStatus.approved ?? 0,
    requestsDeclined: byStatus.declined ?? 0,
    requestsPending: byStatus.pending ?? 0,
  };
}

// ---- Messenger linking ----

export async function createLinkCode(db: AnyDb, memberId: string) {
  const code = makeCode(6);
  await db.insert(s.linkCodes).values({ code, memberId, expiresAt: new Date(Date.now() + 30 * 60 * 1000) });
  return code;
}

export async function consumeLinkCode(db: AnyDb, code: string, psid: string) {
  const [row] = await db.select().from(s.linkCodes).where(eq(s.linkCodes.code, code.trim().toUpperCase()));
  if (!row || row.expiresAt.getTime() < Date.now()) return null;
  await db.delete(s.linkCodes).where(eq(s.linkCodes.code, row.code));
  await db
    .insert(s.messengerLinks)
    .values({ psid, memberId: row.memberId })
    .onConflictDoUpdate({ target: s.messengerLinks.psid, set: { memberId: row.memberId } });
  const [m] = await db.select().from(s.members).where(eq(s.members.id, row.memberId));
  return m ?? null;
}

export async function getMemberByPsid(db: AnyDb, psid: string) {
  const rows = await db
    .select({ member: s.members })
    .from(s.messengerLinks)
    .innerJoin(s.members, eq(s.messengerLinks.memberId, s.members.id))
    .where(eq(s.messengerLinks.psid, psid));
  return rows[0]?.member ?? null;
}
