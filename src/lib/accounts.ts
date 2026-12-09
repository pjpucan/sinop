// Bank accounts, e-wallets, credit cards and cash.
// Credit cards: purchases are expenses on the day they are charged; paying the card is a transfer,
// so card spending is never counted twice.
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AnyDb } from "@/db";
import * as s from "@/db/schema";
import { billStatus, type BillStatus } from "./bills";
import { daysInMonth, monthKey } from "./money";

export type AccountType = "bank" | "ewallet" | "credit_card" | "cash";

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  bank: "Bank account",
  ewallet: "E-wallet",
  credit_card: "Credit card",
  cash: "Cash",
};

export async function createAccount(
  db: AnyDb,
  input: {
    familyId: string;
    name: string;
    type: AccountType;
    institution?: string | null;
    last4?: string | null;
    creditLimitCentavos?: number | null;
    statementDay?: number | null;
    dueDay?: number | null;
  },
) {
  if (!input.name.trim()) throw new Error("Account needs a name");
  for (const d of [input.statementDay, input.dueDay]) {
    if (d != null && (!Number.isInteger(d) || d < 1 || d > 31)) throw new Error("Days must be from 1 to 31");
  }
  if (input.last4 && !/^\d{4}$/.test(input.last4)) throw new Error("Last 4 digits must be 4 numbers");
  const isCard = input.type === "credit_card";
  const [row] = await db
    .insert(s.accounts)
    .values({
      familyId: input.familyId,
      name: input.name.trim(),
      type: input.type,
      institution: input.institution?.trim() || null,
      last4: input.last4 || null,
      creditLimitCentavos: isCard ? input.creditLimitCentavos ?? null : null,
      statementDay: isCard ? input.statementDay ?? null : null,
      dueDay: isCard ? input.dueDay ?? null : null,
    })
    .returning();
  return row;
}

export async function listAccounts(db: AnyDb, familyId: string, includeInactive = false) {
  const rows = await db.select().from(s.accounts).where(eq(s.accounts.familyId, familyId)).orderBy(s.accounts.type, s.accounts.name);
  return includeInactive ? rows : rows.filter((a) => a.active);
}

export async function getAccount(db: AnyDb, familyId: string, accountId: string) {
  const [row] = await db.select().from(s.accounts).where(and(eq(s.accounts.id, accountId), eq(s.accounts.familyId, familyId)));
  return row ?? null;
}

export async function setAccountActive(db: AnyDb, familyId: string, accountId: string, active: boolean) {
  await db.update(s.accounts).set({ active }).where(and(eq(s.accounts.id, accountId), eq(s.accounts.familyId, familyId)));
}

export interface CardStatus {
  account: s.Account;
  chargedCentavos: number;
  paidCentavos: number;
  owedCentavos: number;
  availableCentavos: number | null;
  utilizationPct: number | null;
  dueDay: number | null;
  dueStatus: BillStatus | null;
}

/** What each credit card owes: charges minus payments and refunds. */
export async function cardStatuses(db: AnyDb, familyId: string, now = new Date()): Promise<CardStatus[]> {
  const cards = (await listAccounts(db, familyId)).filter((a) => a.type === "credit_card");
  if (!cards.length) return [];
  const ids = cards.map((c) => c.id);
  const charged = await db
    .select({ id: s.expenses.accountId, total: sql<string>`coalesce(sum(${s.expenses.amountCentavos}), 0)` })
    .from(s.expenses)
    .where(inArray(s.expenses.accountId, ids))
    .groupBy(s.expenses.accountId);
  const paidIn = await db
    .select({ id: s.transfers.toAccountId, total: sql<string>`coalesce(sum(${s.transfers.amountCentavos}), 0)` })
    .from(s.transfers)
    .where(inArray(s.transfers.toAccountId, ids))
    .groupBy(s.transfers.toAccountId);
  const ch = new Map(charged.map((r) => [r.id, Number(r.total)]));
  const pd = new Map(paidIn.map((r) => [r.id, Number(r.total)]));
  const period = monthKey(now);
  return cards.map((account) => {
    const c = ch.get(account.id) ?? 0;
    const p = pd.get(account.id) ?? 0;
    const owed = c - p;
    const limit = account.creditLimitCentavos;
    const dueDay = account.dueDay ? Math.min(account.dueDay, daysInMonth(period)) : null;
    return {
      account,
      chargedCentavos: c,
      paidCentavos: p,
      owedCentavos: owed,
      availableCentavos: limit ? limit - Math.max(0, owed) : null,
      utilizationPct: limit ? Math.round((Math.max(0, owed) / limit) * 100) : null,
      dueDay,
      dueStatus: dueDay && owed > 0 ? billStatus(dueDay, period, false, now) : null,
    };
  });
}

export async function addTransfer(
  db: AnyDb,
  input: {
    familyId: string;
    fromAccountId: string | null;
    toAccountId: string | null;
    amountCentavos: number;
    kind?: "card_payment" | "refund" | "transfer";
    note?: string | null;
    occurredAt?: Date;
    importHash?: string | null;
  },
) {
  if (!Number.isSafeInteger(input.amountCentavos) || input.amountCentavos <= 0) throw new Error("Invalid amount");
  for (const id of [input.fromAccountId, input.toAccountId]) {
    if (id && !(await getAccount(db, input.familyId, id))) throw new Error("Account not found");
  }
  const [row] = await db
    .insert(s.transfers)
    .values({
      familyId: input.familyId,
      fromAccountId: input.fromAccountId,
      toAccountId: input.toAccountId,
      amountCentavos: input.amountCentavos,
      kind: input.kind ?? "transfer",
      note: input.note ?? null,
      occurredAt: input.occurredAt ?? new Date(),
      importHash: input.importHash ?? null,
    })
    .returning();
  return row;
}

/** Paying a credit card from a bank account or e-wallet. Not an expense. */
export async function payCard(
  db: AnyDb,
  input: { familyId: string; cardId: string; fromAccountId: string | null; amountCentavos: number; occurredAt?: Date },
) {
  const card = await getAccount(db, input.familyId, input.cardId);
  if (!card || card.type !== "credit_card") throw new Error("Credit card not found");
  return addTransfer(db, {
    familyId: input.familyId,
    fromAccountId: input.fromAccountId,
    toAccountId: card.id,
    amountCentavos: input.amountCentavos,
    kind: "card_payment",
    note: `Payment to ${card.name}`,
    occurredAt: input.occurredAt,
  });
}

export async function listTransfers(db: AnyDb, familyId: string, limit = 30) {
  return db
    .select()
    .from(s.transfers)
    .where(eq(s.transfers.familyId, familyId))
    .orderBy(sql`${s.transfers.occurredAt} desc`)
    .limit(limit);
}
