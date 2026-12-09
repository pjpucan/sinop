import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { addExpense, addRemittance, createFamily, deleteExpense, deleteRemittance, getBalances, getBuckets, getExpense, getRemittance, updateExpense, updateRemittance } from "@/lib/family";
import { addBill, payBill } from "@/lib/bills";
import { monthKey } from "@/lib/money";
import { phDateFromInput, phDateInput } from "@/lib/money";

process.env.PGLITE_DIR = "memory://";
process.env.DATABASE_URL = "";

let db: Awaited<ReturnType<typeof getDb>>;
let familyId: string;

beforeAll(async () => {
  db = await getDb();
  const [u] = await db.insert(schema.users).values({ email: "edit@test.ph", name: "Pat", passwordHash: "x" }).returning();
  familyId = (await createFamily(db, { userId: u.id, displayName: "Pat", familyName: "Edit family", role: "manager" })).family.id;
});

const total = (b: { balanceCentavos: number }[]) => b.reduce((n, x) => n + x.balanceCentavos, 0);

describe("phDateFromInput", () => {
  const now = new Date("2026-12-09T10:00:00Z"); // Dec 9, 6pm Manila
  it("maps a past day to noon Manila time", () => {
    const d = phDateFromInput("2026-11-15", now, now)!;
    expect(d.toISOString()).toBe("2026-11-15T04:00:00.000Z");
    expect(phDateInput(d)).toBe("2026-11-15");
  });
  it("keeps the original instant when the day is unchanged", () => {
    expect(phDateFromInput("2026-12-09", now, now)).toBe(now);
  });
  it("rejects future and malformed dates", () => {
    expect(phDateFromInput("2026-12-10", now, now)).toBeNull();
    expect(phDateFromInput("2026-02-30", now, now)).toBeNull();
    expect(phDateFromInput("nope", now, now)).toBeNull();
  });
});

describe("editing income", () => {
  it("moves the date, re-splits a new amount, and deletes", async () => {
    const { remittance } = await addRemittance(db, { familyId, senderMemberId: null, amountCentavos: 10_000_000 });
    expect(total(await getBalances(db, familyId))).toBe(10_000_000);

    const nov = new Date("2026-11-15T04:00:00Z");
    await updateRemittance(db, familyId, remittance.id, {
      amountCentavos: 8_000_000, kind: "salary", foreignAmount: null, foreignCurrency: null, fxRate: null,
      channel: null, reference: null, note: "fixed", sentAt: nov, accountId: null,
    });
    const r = (await getRemittance(db, familyId, remittance.id))!;
    expect(r.sentAt.toISOString()).toBe(nov.toISOString());
    expect(r.amountCentavos).toBe(8_000_000);
    expect(total(await getBalances(db, familyId))).toBe(8_000_000);

    expect(await deleteRemittance(db, familyId, remittance.id)).toBe(true);
    expect(await getRemittance(db, familyId, remittance.id)).toBeNull();
    expect(total(await getBalances(db, familyId))).toBe(0);
  });

  it("won't touch another family's entry", async () => {
    const { remittance } = await addRemittance(db, { familyId, senderMemberId: null, amountCentavos: 100 });
    const other = "00000000-0000-0000-0000-000000000000";
    expect(await getRemittance(db, other, remittance.id)).toBeNull();
    expect(await deleteRemittance(db, other, remittance.id)).toBe(false);
  });
});

describe("editing expenses", () => {
  it("moves the date, amount and bucket, then deletes", async () => {
    const [needs, other] = await getBuckets(db, familyId);
    const e = await addExpense(db, { familyId, memberId: null, bucketId: needs.id, amountCentavos: 50_000, category: "Utilities" });
    const nov = new Date("2026-11-20T04:00:00Z");
    await updateExpense(db, familyId, e.id, { amountCentavos: 70_000, bucketId: other.id, category: "Transport", note: "fixed", spentAt: nov, accountId: null });
    const got = (await getExpense(db, familyId, e.id))!;
    expect(got.spentAt.toISOString()).toBe(nov.toISOString());
    expect(got).toMatchObject({ amountCentavos: 70_000, bucketId: other.id, category: "Transport", isBillPayment: false });
    await expect(updateExpense(db, familyId, e.id, { ...got, bucketId: "00000000-0000-0000-0000-000000000000" })).rejects.toThrow();
    expect(await deleteExpense(db, familyId, e.id)).toBe(true);
    expect(await getExpense(db, familyId, e.id)).toBeNull();
  });

  it("keeps a bill payment in step with its expense", async () => {
    const period = monthKey();
    const bill = await addBill(db, { familyId, name: "Meralco", category: "Utilities", amountCentavos: 300_000, dueDay: 28, frequency: "monthly", startMonth: period });
    const payment = await payBill(db, { familyId, billId: bill.id, memberId: null, period });
    const exp = (await getExpense(db, familyId, payment.expenseId!))!;
    expect(exp.isBillPayment).toBe(true);
    await updateExpense(db, familyId, exp.id, { ...exp, amountCentavos: 321_000 });
    const [bp] = await db.select().from(schema.billPayments).where(eq(schema.billPayments.id, payment.id));
    expect(bp.amountCentavos).toBe(321_000);
    await deleteExpense(db, familyId, exp.id);
    expect(await db.select().from(schema.billPayments).where(eq(schema.billPayments.id, payment.id))).toHaveLength(0);
    await expect(payBill(db, { familyId, billId: bill.id, memberId: null, period })).resolves.toBeTruthy();
  });
});
