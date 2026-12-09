// Statement import: turn parsed statement lines into a review list, then save what the family keeps.
import { createHash } from "node:crypto";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { AnyDb } from "@/db";
import * as s from "@/db/schema";
import { categorize } from "@/ai/rules";
import type { BucketKind } from "@/ai/types";
import { addExpense, addRemittance } from "./family";
import { addTransfer, getAccount, listAccounts } from "./accounts";
import type { IncomeKind } from "./config";
import type { StatementLine } from "./statements";

export type ImportAction = "expense" | "income" | "card_payment" | "refund" | "skip";

export interface ImportRow {
  i: number;
  date: string;
  description: string;
  amountCentavos: number;
  direction: "in" | "out";
  action: ImportAction;
  category: string;
  bucketKind: BucketKind;
  incomeKind: IncomeKind;
  cardId: string | null; // the card a payment goes to
  hash: string;
  /** Why the row starts unticked, e.g. already imported. */
  flag: string | null;
}

const CARD_PAYMENT_RE = /credit ?card|card payment|cc ?pa?y|ccpymt|payment to .*card|bills? ?pay.*(visa|mastercard|amex|jcb|card)/i;
const CARD_STMT_PAYMENT_RE = /payment|thank you|pymt|paid/i;
const SALARY_RE = /salary|payroll|sweldo|sahod/i;
const REMIT_RE = /remit|remittance|western union|remitly|\bwise\b|lbc|palawan|cebuana|lhuillier|from abroad|inward|ofw/i;

function normalize(desc: string): string {
  return desc.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Stable fingerprint of a statement line; the n-th identical line in a file gets its own. */
export function lineHash(accountId: string, line: StatementLine, occurrence: number): string {
  return createHash("sha256")
    .update([accountId, line.date, line.direction, line.amountCentavos, normalize(line.description), occurrence].join("|"))
    .digest("hex")
    .slice(0, 32);
}

function guessCard(cards: s.Account[], description: string): string | null {
  const byLast4 = cards.find((c) => c.last4 && description.includes(c.last4));
  if (byLast4) return byLast4.id;
  const d = description.toLowerCase();
  const byName = cards.filter((c) => (c.institution && d.includes(c.institution.toLowerCase())) || d.includes(c.name.toLowerCase()));
  if (byName.length === 1) return byName[0].id;
  return cards.length === 1 ? cards[0].id : null;
}

export function classifyLine(
  line: StatementLine,
  account: Pick<s.Account, "id" | "type">,
  cards: s.Account[],
): Pick<ImportRow, "action" | "category" | "bucketKind" | "incomeKind" | "cardId"> {
  const { category, bucket } = categorize(line.description);
  const base = { category, bucketKind: bucket, incomeKind: "other" as IncomeKind, cardId: null as string | null };
  if (account.type === "credit_card") {
    if (line.direction === "in") {
      return { ...base, action: CARD_STMT_PAYMENT_RE.test(line.description) ? "card_payment" : "refund", cardId: account.id };
    }
    return { ...base, action: "expense" };
  }
  if (line.direction === "out") {
    if (CARD_PAYMENT_RE.test(line.description)) {
      return { ...base, action: "card_payment", cardId: guessCard(cards.filter((c) => c.id !== account.id), line.description) };
    }
    return { ...base, action: "expense" };
  }
  const incomeKind: IncomeKind = SALARY_RE.test(line.description) ? "salary" : REMIT_RE.test(line.description) ? "padala" : "other";
  return { ...base, action: "income", incomeKind };
}

async function existingHashes(db: AnyDb, familyId: string, hashes: string[]): Promise<Set<string>> {
  if (!hashes.length) return new Set();
  const [e, r, t] = await Promise.all([
    db.select({ h: s.expenses.importHash }).from(s.expenses).where(and(eq(s.expenses.familyId, familyId), inArray(s.expenses.importHash, hashes))),
    db.select({ h: s.remittances.importHash }).from(s.remittances).where(and(eq(s.remittances.familyId, familyId), inArray(s.remittances.importHash, hashes))),
    db.select({ h: s.transfers.importHash }).from(s.transfers).where(and(eq(s.transfers.familyId, familyId), inArray(s.transfers.importHash, hashes))),
  ]);
  return new Set([...e, ...r, ...t].map((x) => x.h).filter((h): h is string => !!h));
}

function phNoon(date: string): Date {
  return new Date(`${date}T12:00:00+08:00`);
}

/** A card payment already recorded within 7 days for the same card and amount (e.g. from the other statement). */
async function matchingPayment(db: AnyDb, familyId: string, cardId: string, amount: number, date: string) {
  const d = phNoon(date).getTime();
  const rows = await db
    .select({ id: s.transfers.id })
    .from(s.transfers)
    .where(
      and(
        eq(s.transfers.familyId, familyId),
        eq(s.transfers.toAccountId, cardId),
        eq(s.transfers.amountCentavos, amount),
        eq(s.transfers.kind, "card_payment"),
        gte(s.transfers.occurredAt, new Date(d - 7 * 86400000)),
        lte(s.transfers.occurredAt, new Date(d + 7 * 86400000)),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function buildImportRows(db: AnyDb, familyId: string, account: s.Account, lines: StatementLine[]): Promise<ImportRow[]> {
  const cards = (await listAccounts(db, familyId)).filter((a) => a.type === "credit_card");
  const seen = new Map<string, number>();
  const draft = lines.map((line, i) => {
    const key = [line.date, line.direction, line.amountCentavos, normalize(line.description)].join("|");
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return { i, ...line, ...classifyLine(line, account, cards), hash: lineHash(account.id, line, n), flag: null as string | null };
  });
  const existing = await existingHashes(db, familyId, draft.map((r) => r.hash));
  for (const r of draft) {
    if (existing.has(r.hash)) {
      r.flag = "Already imported";
      continue;
    }
    if (r.action === "card_payment" && r.cardId && (await matchingPayment(db, familyId, r.cardId, r.amountCentavos, r.date))) {
      r.flag = "Payment already recorded";
    }
  }
  return draft;
}

export async function createImportBatch(db: AnyDb, input: { familyId: string; accountId: string; fileName: string; rows: ImportRow[] }) {
  // Clear this family's older unfinished imports; the rows hold statement details.
  await db.delete(s.importBatches).where(and(eq(s.importBatches.familyId, input.familyId), lte(s.importBatches.createdAt, new Date(Date.now() - 86400000))));
  const [b] = await db
    .insert(s.importBatches)
    .values({ familyId: input.familyId, accountId: input.accountId, fileName: input.fileName, rowsJson: JSON.stringify(input.rows) })
    .returning();
  return b;
}

export async function getImportBatch(db: AnyDb, familyId: string, batchId: string) {
  const [b] = await db.select().from(s.importBatches).where(and(eq(s.importBatches.id, batchId), eq(s.importBatches.familyId, familyId)));
  if (!b) return null;
  return { ...b, rows: JSON.parse(b.rowsJson) as ImportRow[] };
}

export async function discardImportBatch(db: AnyDb, familyId: string, batchId: string) {
  await db.delete(s.importBatches).where(and(eq(s.importBatches.id, batchId), eq(s.importBatches.familyId, familyId)));
}

export interface RowDecision {
  include: boolean;
  action?: ImportAction;
  category?: string;
  incomeKind?: IncomeKind;
  cardId?: string | null;
}

export interface ImportResult {
  expenses: number;
  income: number;
  payments: number;
  refunds: number;
  skipped: number;
}

function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
}

export async function commitImport(
  db: AnyDb,
  input: { familyId: string; batchId: string; memberId: string; decisions: Map<number, RowDecision> },
): Promise<ImportResult> {
  const batch = await getImportBatch(db, input.familyId, input.batchId);
  if (!batch) throw new Error("This import has expired. Please upload the statement again.");
  const account = await getAccount(db, input.familyId, batch.accountId);
  if (!account) throw new Error("Account not found");
  const result: ImportResult = { expenses: 0, income: 0, payments: 0, refunds: 0, skipped: 0 };

  for (const row of batch.rows) {
    const d = input.decisions.get(row.i);
    const action = d?.action ?? row.action;
    if (!d?.include || action === "skip") {
      result.skipped++;
      continue;
    }
    const when = phNoon(row.date);
    try {
      if (action === "expense") {
        const category = d.category || row.category;
        await addExpense(db, {
          familyId: input.familyId,
          memberId: input.memberId,
          bucketKind: category === row.category ? row.bucketKind : categorize(category).bucket,
          amountCentavos: row.amountCentavos,
          category,
          note: row.description,
          source: "import",
          spentAt: when,
          accountId: account.id,
          importHash: row.hash,
        });
        result.expenses++;
      } else if (action === "income") {
        await addRemittance(db, {
          familyId: input.familyId,
          senderMemberId: null,
          amountCentavos: row.amountCentavos,
          kind: d.incomeKind || row.incomeKind,
          channel: account.name,
          note: row.description,
          source: "import",
          sentAt: when,
          accountId: account.id,
          importHash: row.hash,
        });
        result.income++;
      } else if (action === "card_payment") {
        const onCard = account.type === "credit_card";
        const cardId = onCard ? account.id : d.cardId ?? row.cardId;
        if (!cardId) {
          result.skipped++;
          continue;
        }
        await addTransfer(db, {
          familyId: input.familyId,
          fromAccountId: onCard ? null : account.id,
          toAccountId: cardId,
          amountCentavos: row.amountCentavos,
          kind: "card_payment",
          note: row.description,
          occurredAt: when,
          importHash: row.hash,
        });
        result.payments++;
      } else if (action === "refund") {
        await addTransfer(db, {
          familyId: input.familyId,
          fromAccountId: null,
          toAccountId: account.id,
          amountCentavos: row.amountCentavos,
          kind: "refund",
          note: row.description,
          occurredAt: when,
          importHash: row.hash,
        });
        result.refunds++;
      }
    } catch (e) {
      if (isUniqueViolation(e)) result.skipped++;
      else throw e;
    }
  }
  await discardImportBatch(db, input.familyId, input.batchId);
  return result;
}
