import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { getDb, schema } from "@/db";
import { createFamily, getBalances, periodStats } from "@/lib/family";
import { cardStatuses, createAccount, payCard } from "@/lib/accounts";
import { buildImportRows, commitImport, createImportBatch, getImportBatch, type RowDecision } from "@/lib/import";
import { parseCsvStatement, parsePdfLines } from "@/lib/statements";
import { pdfToLines } from "@/lib/pdf-text";

process.env.PGLITE_DIR = "memory://";
process.env.DATABASE_URL = "";

const fx = (f: string) => path.join(import.meta.dirname, "fixtures", f);
let db: Awaited<ReturnType<typeof getDb>>;
let familyId: string;
let memberId: string;
let bank: schema.Account;
let card: schema.Account;

const includeAll = (n: number) => new Map<number, RowDecision>(Array.from({ length: n }, (_, i) => [i, { include: true }]));

beforeAll(async () => {
  db = await getDb();
  const [u] = await db.insert(schema.users).values({ email: "imp@test.ph", name: "Peej", passwordHash: "x" }).returning();
  const f = await createFamily(db, { userId: u.id, displayName: "Peej", familyName: "Pucan", role: "manager" });
  familyId = f.family.id;
  memberId = f.member.id;
  bank = await createAccount(db, { familyId, name: "UnionBank savings", type: "bank", institution: "UnionBank" });
  card = await createAccount(db, { familyId, name: "UnionBank Visa", type: "credit_card", institution: "UnionBank", last4: "4417", creditLimitCentavos: 10000000, statementDay: 20, dueDay: 10 });
});

describe("bank statement import", () => {
  it("classifies each line", async () => {
    const lines = parseCsvStatement(fs.readFileSync(fx("bank-export.csv"), "utf8"), "bank");
    const rows = await buildImportRows(db, familyId, bank, lines);
    expect(rows.map((r) => [r.action, r.action === "expense" ? r.category : r.action === "income" ? r.incomeKind : r.cardId])).toEqual([
      ["expense", "Other"],
      ["income", "other"],
      ["income", "salary"],
      ["expense", "Utilities"],
      ["card_payment", card.id],
      ["expense", "Food & groceries"],
      ["expense", "Food & groceries"],
    ]);
    // the two identical Puregold lines stay separate
    expect(rows[5].hash).not.toBe(rows[6].hash);
  });

  it("saves the review, and a card payment is a transfer, not spending", async () => {
    const lines = parseCsvStatement(fs.readFileSync(fx("bank-export.csv"), "utf8"), "bank");
    const rows = await buildImportRows(db, familyId, bank, lines);
    const batch = await createImportBatch(db, { familyId, accountId: bank.id, fileName: "bank-export.csv", rows });
    const decisions = includeAll(rows.length);
    decisions.set(1, { include: false }); // the Instapay transfer was from our own account
    const res = await commitImport(db, { familyId, batchId: batch.id, memberId, decisions });
    expect(res).toEqual({ expenses: 4, income: 1, payments: 1, refunds: 0, skipped: 1 });
    expect(await getImportBatch(db, familyId, batch.id)).toBeNull();

    const stats = await periodStats(db, familyId, new Date("2026-10-31T16:00:00Z"), new Date("2026-11-30T16:00:00Z"));
    expect(stats.receivedCentavos).toBe(3500000);
    expect(stats.spentCentavos).toBe(500000 + 362050 + 234560 * 2); // the card payment is not counted
    const [status] = await cardStatuses(db, familyId);
    expect(status.paidCentavos).toBe(1500000);
  });

  it("flags lines already imported when the same file comes in again", async () => {
    const lines = parseCsvStatement(fs.readFileSync(fx("bank-export.csv"), "utf8"), "bank");
    const rows = await buildImportRows(db, familyId, bank, lines);
    const flagged = rows.filter((r) => r.flag === "Already imported").map((r) => r.i);
    expect(flagged).toEqual([0, 2, 3, 4, 5, 6]); // the skipped Instapay line can still be imported
  });
});

describe("credit card statement import", () => {
  it("records purchases as spending, payments and refunds against the card", async () => {
    await payCard(db, { familyId, cardId: card.id, fromAccountId: bank.id, amountCentavos: 1500000, occurredAt: new Date("2026-10-27T12:00:00+08:00") });
    const lines = parsePdfLines(await pdfToLines(new Uint8Array(fs.readFileSync(fx("card-statement.pdf"))), "jun1985"), "card");
    const rows = await buildImportRows(db, familyId, card, lines);
    expect(rows.map((r) => r.action)).toEqual(["expense", "expense", "card_payment", "expense", "expense", "expense", "refund", "expense"]);
    expect(rows.map((r) => r.category).filter((_, i) => rows[i].action === "expense")).toEqual([
      "Food & groceries",
      "Transport",
      "Health & medicine",
      "Leisure & dining",
      "Travel",
      "Bank & card fees",
    ]);
    expect(rows[2].flag).toBe("Payment already recorded");

    const batch = await createImportBatch(db, { familyId, accountId: card.id, fileName: "card.pdf", rows });
    const decisions = includeAll(rows.length);
    decisions.set(2, { include: false });
    decisions.set(4, { include: true, category: "Leisure & dining" });
    const res = await commitImport(db, { familyId, batchId: batch.id, memberId, decisions });
    expect(res).toEqual({ expenses: 6, income: 0, payments: 0, refunds: 1, skipped: 1 });

    const [status] = await cardStatuses(db, familyId, new Date("2026-11-24T04:00:00Z"));
    const charges = 456025 + 200000 + 84550 + 54900 + 1234000 + 35000;
    expect(status.chargedCentavos).toBe(charges);
    expect(status.owedCentavos).toBe(charges - 1500000 - 1500000 - 120000);
    expect(status.dueDay).toBe(10);

    // card purchases come out of the buckets when charged
    const needs = (await getBalances(db, familyId))[0];
    expect(needs.spentCentavos).toBeGreaterThan(charges);
  });
});
