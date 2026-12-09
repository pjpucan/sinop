// Recurring bills: which ones are due in a month, their status, and paying them.
import { and, eq, inArray } from "drizzle-orm";
import type { AnyDb } from "@/db";
import * as s from "@/db/schema";
import { addExpense } from "./family";
import { daysInMonth, monthKey, monthsBetween, phDayOfMonth } from "./money";

export type BillStatus = "paid" | "overdue" | "due-soon" | "upcoming";

export interface BillForMonth {
  bill: s.Bill;
  period: string;
  dueDay: number; // clamped to the month
  status: BillStatus;
  paidCentavos: number | null;
  paymentId: string | null;
  expenseId: string | null;
}

/** Whether a bill falls due in the given month, based on its frequency and start month. */
export function isDueInMonth(bill: Pick<s.Bill, "frequency" | "startMonth" | "active">, period: string): boolean {
  if (!bill.active) return false;
  const diff = monthsBetween(bill.startMonth, period);
  if (diff < 0) return false;
  if (bill.frequency === "monthly") return true;
  if (bill.frequency === "quarterly") return diff % 3 === 0;
  return diff % 12 === 0;
}

export function billStatus(dueDay: number, period: string, paid: boolean, now = new Date()): BillStatus {
  if (paid) return "paid";
  const current = monthKey(now);
  if (period < current) return "overdue";
  if (period > current) return "upcoming";
  const today = phDayOfMonth(now);
  if (today > dueDay) return "overdue";
  if (dueDay - today <= 5) return "due-soon";
  return "upcoming";
}

export async function addBill(
  db: AnyDb,
  input: {
    familyId: string;
    name: string;
    category: string;
    amountCentavos: number;
    dueDay: number;
    frequency: "monthly" | "quarterly" | "yearly";
    startMonth: string;
    bucketKind?: "needs" | "emergency" | "goal";
  },
) {
  if (!Number.isInteger(input.dueDay) || input.dueDay < 1 || input.dueDay > 31) throw new Error("Due day must be 1-31");
  if (!Number.isSafeInteger(input.amountCentavos) || input.amountCentavos <= 0) throw new Error("Invalid amount");
  const [row] = await db.insert(s.bills).values({ ...input, bucketKind: input.bucketKind ?? "needs" }).returning();
  return row;
}

export async function setBillActive(db: AnyDb, familyId: string, billId: string, active: boolean) {
  await db.update(s.bills).set({ active }).where(and(eq(s.bills.id, billId), eq(s.bills.familyId, familyId)));
}

export async function listBills(db: AnyDb, familyId: string) {
  return db.select().from(s.bills).where(eq(s.bills.familyId, familyId)).orderBy(s.bills.dueDay, s.bills.name);
}

export async function billsForMonth(db: AnyDb, familyId: string, period: string, now = new Date()): Promise<BillForMonth[]> {
  const all = await listBills(db, familyId);
  const due = all.filter((b) => isDueInMonth(b, period));
  if (!due.length) return [];
  const payments = await db
    .select()
    .from(s.billPayments)
    .where(and(inArray(s.billPayments.billId, due.map((b) => b.id)), eq(s.billPayments.period, period)));
  const byBill = new Map(payments.map((p) => [p.billId, p]));
  const lastDay = daysInMonth(period);
  return due.map((bill) => {
    const p = byBill.get(bill.id);
    const dueDay = Math.min(bill.dueDay, lastDay);
    return {
      bill,
      period,
      dueDay,
      status: billStatus(dueDay, period, !!p, now),
      paidCentavos: p?.amountCentavos ?? null,
      paymentId: p?.id ?? null,
      expenseId: p?.expenseId ?? null,
    };
  });
}

/** Marks a bill paid for a month: records the expense and links it to the bill. */
export async function payBill(
  db: AnyDb,
  input: { familyId: string; billId: string; memberId: string | null; period: string; amountCentavos?: number },
) {
  const [bill] = await db.select().from(s.bills).where(and(eq(s.bills.id, input.billId), eq(s.bills.familyId, input.familyId)));
  if (!bill) throw new Error("Bill not found");
  const [existing] = await db
    .select()
    .from(s.billPayments)
    .where(and(eq(s.billPayments.billId, bill.id), eq(s.billPayments.period, input.period)));
  if (existing) throw new Error("This bill is already marked paid for this month.");
  const amount = input.amountCentavos ?? bill.amountCentavos;
  const expense = await addExpense(db, {
    familyId: input.familyId,
    memberId: input.memberId,
    bucketKind: bill.bucketKind,
    amountCentavos: amount,
    category: bill.category,
    note: `${bill.name} (bill)`,
  });
  const [payment] = await db
    .insert(s.billPayments)
    .values({ billId: bill.id, period: input.period, expenseId: expense.id, amountCentavos: amount })
    .returning();
  return payment;
}

/** Undo a payment marked by mistake: removes the payment and its expense. */
export async function unpayBill(db: AnyDb, input: { familyId: string; billId: string; period: string }) {
  const [bill] = await db.select().from(s.bills).where(and(eq(s.bills.id, input.billId), eq(s.bills.familyId, input.familyId)));
  if (!bill) throw new Error("Bill not found");
  const [p] = await db
    .select()
    .from(s.billPayments)
    .where(and(eq(s.billPayments.billId, bill.id), eq(s.billPayments.period, input.period)));
  if (!p) return;
  await db.delete(s.billPayments).where(eq(s.billPayments.id, p.id));
  if (p.expenseId) await db.delete(s.expenses).where(and(eq(s.expenses.id, p.expenseId), eq(s.expenses.familyId, input.familyId)));
}
