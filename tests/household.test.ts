import { beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db";
import { rulesProvider, insightsForMonth } from "@/ai/rules";
import { addExpense, addRemittance, createFamily, getBalances } from "@/lib/family";
import { addBill, billStatus, billsForMonth, isDueInMonth, payBill, unpayBill } from "@/lib/bills";
import { contributeToGoal, createGoal, listGoals, unassignedGoalMoney } from "@/lib/goals";
import { budgetState, budgetStatus, setBudgetLimits } from "@/lib/budgets";
import { buildMonthlyReport, monthCsv } from "@/lib/report";
import { monthKey, monthRange, shiftMonth, daysInMonth } from "@/lib/money";

process.env.PGLITE_DIR = "memory://";
process.env.DATABASE_URL = "";

let db: Awaited<ReturnType<typeof getDb>>;
let familyId: string;
let memberId: string;
const period = monthKey();

beforeAll(async () => {
  db = await getDb();
  const [u] = await db.insert(schema.users).values({ email: "home@test.ph", name: "Peej", passwordHash: "x" }).returning();
  const f = await createFamily(db, { userId: u.id, displayName: "Peej", familyName: "Pucan household", role: "manager" });
  familyId = f.family.id;
  memberId = f.member.id;
});

describe("months (Philippine time)", () => {
  it("handles month math", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-11", 2)).toBe("2027-01");
    expect(daysInMonth("2028-02")).toBe(29);
    // 2026-11-30 20:00 UTC is already December 1 in Manila
    expect(monthKey(new Date("2026-11-30T20:00:00Z"))).toBe("2026-12");
    expect(monthRange("2026-12").start.toISOString()).toBe("2026-11-30T16:00:00.000Z");
  });
});

describe("family setup", () => {
  it("uses the default split", async () => {
    const b = await getBalances(db, familyId);
    expect(b.map((x) => x.splitPct)).toEqual([70, 15, 15]);
  });
});

describe("bills", () => {
  it("knows when quarterly and yearly bills fall due", () => {
    const q = { frequency: "quarterly" as const, startMonth: "2026-01", active: true };
    expect(isDueInMonth(q, "2026-04")).toBe(true);
    expect(isDueInMonth(q, "2026-05")).toBe(false);
    expect(isDueInMonth(q, "2025-12")).toBe(false);
    expect(isDueInMonth({ frequency: "yearly", startMonth: "2026-06", active: true }, "2027-06")).toBe(true);
    expect(isDueInMonth({ frequency: "monthly", startMonth: "2026-06", active: false }, "2026-07")).toBe(false);
  });

  it("computes status from the due day", () => {
    const now = new Date("2026-11-20T04:00:00Z"); // Nov 20, noon in Manila
    expect(billStatus(15, "2026-11", false, now)).toBe("overdue");
    expect(billStatus(23, "2026-11", false, now)).toBe("due-soon");
    expect(billStatus(30, "2026-11", false, now)).toBe("upcoming");
    expect(billStatus(15, "2026-11", true, now)).toBe("paid");
    expect(billStatus(5, "2026-10", false, now)).toBe("overdue");
  });

  it("pays a bill once, records the expense, and can undo", async () => {
    await addRemittance(db, { familyId, senderMemberId: null, amountCentavos: 6000000, kind: "salary" });
    const bill = await addBill(db, { familyId, name: "Meralco", category: "Utilities", amountCentavos: 350000, dueDay: 31, frequency: "monthly", startMonth: period });
    let list = await billsForMonth(db, familyId, period);
    expect(list).toHaveLength(1);
    expect(list[0].dueDay).toBe(daysInMonth(period));
    await payBill(db, { familyId, billId: bill.id, memberId, period, amountCentavos: 362050 });
    await expect(payBill(db, { familyId, billId: bill.id, memberId, period })).rejects.toThrow();
    list = await billsForMonth(db, familyId, period);
    expect(list[0].status).toBe("paid");
    expect(list[0].paidCentavos).toBe(362050);
    let needs = (await getBalances(db, familyId))[0];
    expect(needs.spentCentavos).toBe(362050);
    await unpayBill(db, { familyId, billId: bill.id, period });
    needs = (await getBalances(db, familyId))[0];
    expect(needs.spentCentavos).toBe(0);
    await payBill(db, { familyId, billId: bill.id, memberId, period });
  });
});

describe("savings goals", () => {
  it("sets aside money only from the goal bucket", async () => {
    // goal bucket = 15% of 60,000 = 9,000
    expect(await unassignedGoalMoney(db, familyId)).toBe(900000);
    const g = await createGoal(db, { familyId, name: "Christmas", targetCentavos: 2000000 });
    await contributeToGoal(db, { familyId, goalId: g.id, amountCentavos: 500000 });
    await expect(contributeToGoal(db, { familyId, goalId: g.id, amountCentavos: 800000 })).rejects.toThrow();
    await expect(contributeToGoal(db, { familyId, goalId: g.id, amountCentavos: -600000 })).rejects.toThrow();
    const [view] = await listGoals(db, familyId);
    expect(view.savedCentavos).toBe(500000);
    expect(view.pct).toBe(25);
    expect(await unassignedGoalMoney(db, familyId)).toBe(400000);
  });

  it("suggests a monthly amount when there is a target date", async () => {
    const now = new Date("2026-11-24T00:00:00Z");
    const g = await createGoal(db, { familyId, name: "New fridge", targetCentavos: 3000000, targetDate: "2027-05-01" });
    const views = await listGoals(db, familyId, now);
    expect(views.find((v) => v.id === g.id)?.monthlyNeededCentavos).toBe(500000);
  });
});

describe("budgets", () => {
  it("tracks spending against category limits", async () => {
    await setBudgetLimits(db, familyId, { "Food & groceries": 1000000, "Phone & internet": 150000 });
    await addExpense(db, { familyId, memberId, bucketKind: "needs", amountCentavos: 900000, category: "Food & groceries" });
    await addExpense(db, { familyId, memberId, bucketKind: "needs", amountCentavos: 200000, category: "Phone & internet" });
    const lines = await budgetStatus(db, familyId, period);
    expect(lines.find((l) => l.category === "Food & groceries")?.state).toBe("watch");
    expect(lines.find((l) => l.category === "Phone & internet")?.state).toBe("over");
    await setBudgetLimits(db, familyId, { "Phone & internet": null });
    const after = await budgetStatus(db, familyId, period);
    expect(after.find((l) => l.category === "Phone & internet")?.limitCentavos).toBeNull();
  });

  it("flags spending ahead of the month's pace", () => {
    const day10 = new Date("2026-11-10T04:00:00Z");
    expect(budgetState(1000, 600, "2026-11", day10)).toBe("watch");
    expect(budgetState(1000, 300, "2026-11", day10)).toBe("ok");
    expect(budgetState(1000, 600, "2026-10", day10)).toBe("ok");
  });
});

describe("monthly report", () => {
  it("summarizes the month and gives insights", async () => {
    const r = await buildMonthlyReport(db, rulesProvider, familyId, period);
    expect(r.incomeCentavos).toBe(6000000);
    expect(r.spentCentavos).toBe(350000 + 900000 + 200000);
    expect(r.netCentavos).toBe(6000000 - 1450000);
    expect(r.savingsRatePct).toBe(76);
    expect(r.incomeByKind[0]).toEqual({ kind: "salary", amountCentavos: 6000000 });
    expect(r.bills[0].status).toBe("paid");
    expect(r.goals.find((g) => g.name === "Christmas")?.addedThisMonthCentavos).toBe(500000);
    expect(r.trend).toHaveLength(6);
    expect(r.insights.length).toBeGreaterThan(0);
    expect(r.insights[0]).toMatch(/You kept/);
  });

  it("exports CSV rows", async () => {
    const csv = await monthCsv(db, familyId, period);
    const rows = csv.trim().split("\n");
    expect(rows[0]).toBe("date,type,category,description,bucket,account,amount_php");
    expect(rows).toHaveLength(1 + 1 + 3);
    expect(csv).toContain("-3500.00");
  });

  it("writes insights for overspending and thin emergency funds", () => {
    const out = insightsForMonth({
      monthLabel: "November 2026",
      incomeCentavos: 4000000,
      spentCentavos: 4500000,
      prevIncomeCentavos: 4000000,
      prevSpentCentavos: 3500000,
      savedToGoalsCentavos: 0,
      categories: [{ category: "Food & groceries", spentCentavos: 1500000, limitCentavos: 1200000, prevSpentCentavos: 1100000 }],
      billsUnpaid: 2,
      billsOverdue: 1,
      emergencyBalanceCentavos: 3000000,
      avgMonthlySpendCentavos: 4000000,
    });
    expect(out.join(" ")).toMatch(/more than income/);
    expect(out.join(" ")).toMatch(/rose 29%/);
    expect(out.join(" ")).toMatch(/Food & groceries went over budget/);
    expect(out.join(" ")).toMatch(/1 bill is past due/);
    expect(out.join(" ")).toMatch(/0\.8 months/);
  });
});

describe("goal templates", () => {
  it("covers car, travel, insurance, health, safety and long-term goals", async () => {
    const { GOAL_TEMPLATES, findTemplate } = await import("@/lib/goal-templates");
    const names = GOAL_TEMPLATES.map((t) => t.name);
    for (const n of ["Car maintenance", "Buy a car (second-hand)", "Brand-new car", "Family travel", "Life & health insurance premiums", "Check-ups & lab tests", "Vitamins & maintenance meds", "Emergency fund", "Calamity fund", "Retirement fund"]) {
      expect(names).toContain(n);
    }
    expect(new Set(GOAL_TEMPLATES.map((t) => t.key)).size).toBe(GOAL_TEMPLATES.length);
    expect(findTemplate("car-maintenance")?.group).toBe("car");
    expect(findTemplate("nope")).toBeUndefined();
  });

  it("suggests an emergency fund from the family's own spending", async () => {
    const { emergencyTargetPesos, dateInMonths } = await import("@/lib/goal-templates");
    expect(emergencyTargetPesos(3500000)).toBe(210000); // 6 x 35,000
    expect(emergencyTargetPesos(3412300)).toBe(205000); // rounded up to 5,000
    expect(emergencyTargetPesos(0)).toBe(30000);
    expect(dateInMonths(12, new Date("2026-11-24T03:00:00Z"))).toBe("2027-11-01");
  });

  it("saves the goal group", async () => {
    const g = await createGoal(db, { familyId, name: "Car maintenance", targetCentavos: 3000000, group: "car" });
    const view = (await listGoals(db, familyId)).find((x) => x.id === g.id);
    expect(view?.group).toBe("car");
  });
});
