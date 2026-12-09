import { describe, expect, it } from "vitest";
import { adviseRequest, parseExpense, parseRemittance, summarizeWeek } from "@/ai/rules";
import { formatPeso, pesosToCentavos, splitAmount, validateSplit } from "@/lib/money";

describe("money", () => {
  it("parses peso input to centavos", () => {
    expect(pesosToCentavos("₱1,250.50")).toBe(125050);
    expect(pesosToCentavos("500")).toBe(50000);
    expect(pesosToCentavos("12.5")).toBe(1250);
    expect(pesosToCentavos("abc")).toBeNull();
    expect(pesosToCentavos("1.234")).toBeNull();
  });

  it("formats pesos", () => {
    expect(formatPeso(125050)).toBe("₱1,250.50");
    expect(formatPeso(50000)).toBe("₱500");
  });

  it("splits amounts so parts always add up to the total", () => {
    const parts = splitAmount(1000001, [
      { id: "a", splitPct: 60 },
      { id: "b", splitPct: 25 },
      { id: "c", splitPct: 15 },
    ]);
    expect(parts.reduce((s, p) => s + p.amount, 0)).toBe(1000001);
    expect(parts[1].amount).toBe(250000);
  });

  it("validates the split", () => {
    expect(validateSplit([60, 25, 15])).toBeNull();
    expect(validateSplit([60, 25, 10])).toMatch(/100%/);
  });
});

describe("parseRemittance", () => {
  it("reads a GCash received SMS", () => {
    const r = parseRemittance(
      "You have received PHP 15,250.00 of GCash from JUAN D. Your new balance is PHP 16,000.00. Ref. No. 1023456789012.",
    );
    expect(r?.amountCentavos).toBe(1525000);
    expect(r?.channel).toBe("GCash");
    expect(r?.reference).toBe("1023456789012");
  });

  it("reads foreign amount and computes rate", () => {
    const r = parseRemittance("Remitly: Your transfer of 1,000.00 AED (PHP 15,320.00) to MARIA is complete.");
    expect(r?.amountCentavos).toBe(1532000);
    expect(r?.foreignAmount).toBe(1000);
    expect(r?.foreignCurrency).toBe("AED");
    expect(r?.fxRate).toBeCloseTo(15.32, 2);
    expect(r?.channel).toBe("Remitly");
  });

  it("computes PHP from foreign amount and rate", () => {
    const r = parseRemittance("Sent SAR 500 via Western Union, rate 15.10, MTCN 1234567890");
    expect(r?.amountCentavos).toBe(755000);
    expect(r?.reference).toBe("1234567890");
    expect(r?.channel).toBe("Western Union");
  });

  it("returns null for text with no amount", () => {
    expect(parseRemittance("Kumusta na kayo diyan?")).toBeNull();
  });
});

describe("parseExpense", () => {
  it("reads Taglish expense notes", () => {
    expect(parseExpense("gastos 1,200 kuryente")).toMatchObject({ amountCentavos: 120000, category: "Utilities" });
    expect(parseExpense("2500 electricity bill")).toMatchObject({ amountCentavos: 250000, category: "Utilities" });
    expect(parseExpense("₱350 gamot ni Lola")).toMatchObject({ amountCentavos: 35000, category: "Health & medicine", suggestedBucket: "needs" });
    expect(parseExpense("5000 ospital")).toMatchObject({ suggestedBucket: "emergency" });
    expect(parseExpense("800 bigas at ulam")?.category).toBe("Food & groceries");
    expect(parseExpense("paid 1500 for groceries")?.category).toBe("Food & groceries");
    expect(parseExpense("walang numero")).toBeNull();
    expect(parseExpense("6500 grocery sa Puregold")?.note).toBe("grocery sa Puregold");
    expect(parseExpense("bayad sa Meralco 3,620.50")?.note).toBe("Meralco");
  });

  it("puts car, health, travel and other costs in the right category", () => {
    const cat = (t: string) => parseExpense(t)?.category;
    expect(cat("4500 PMS sa casa")).toBe("Car maintenance");
    expect(cat("3200 change oil")).toBe("Car maintenance");
    expect(cat("1800 LTO registration")).toBe("Car maintenance");
    expect(cat("1500 gas")).toBe("Transport");
    expect(cat("850 vitamins ni JP")).toBe("Check-ups & vitamins");
    expect(cat("1200 check-up")).toBe("Check-ups & vitamins");
    expect(cat("2500 PhilHealth")).toBe("Insurance");
    expect(cat("12000 Cebu Pacific flight")).toBe("Travel");
    expect(cat("1500 diaper")).toBe("Kids & baby");
    expect(cat("600 detergent at zonrox")).toBe("Household supplies");
    expect(cat("300 gupit")).toBe("Personal care");
    expect(cat("1000 regalo sa kasal")).toBe("Gifts & occasions");
    expect(cat("850 Jollibee")).toBe("Leisure & dining");
  });
});

describe("adviseRequest", () => {
  const balances = [
    { kind: "needs" as const, name: "Needs", balanceCentavos: 300000, targetCentavos: null },
    { kind: "emergency" as const, name: "Emergency", balanceCentavos: 500000, targetCentavos: 5000000 },
    { kind: "goal" as const, name: "Goal", balanceCentavos: 200000, targetCentavos: null },
  ];

  it("fits health requests in the emergency fund", () => {
    const a = adviseRequest({ amountCentavos: 200000, category: "Health & medicine", reason: "Mom's check-up", balances, requestsLast30Days: 0 });
    expect(a.verdict).toBe("fits");
    expect(a.suggestedBucket).toBe("emergency");
  });

  it("uses the goal bucket when needs is short and says so", () => {
    const a = adviseRequest({ amountCentavos: 400000, category: "Gifts & occasions", reason: "birthday party", balances, requestsLast30Days: 0 });
    expect(a.verdict).toBe("tight");
    expect(a.suggestedBucket).toBe("goal");
  });

  it("marks a request that uses most of the budget as tight", () => {
    const a = adviseRequest({ amountCentavos: 250000, category: "Gifts & occasions", reason: "party", balances, requestsLast30Days: 0 });
    expect(a.verdict).toBe("tight");
    expect(a.suggestedBucket).toBe("needs");
    const ok = adviseRequest({ amountCentavos: 100000, category: "Gifts & occasions", reason: "party", balances, requestsLast30Days: 0 });
    expect(ok.verdict).toBe("fits");
  });

  it("never touches the emergency fund for non-emergencies", () => {
    const a = adviseRequest({ amountCentavos: 600000, category: "Other", reason: "new phone", balances, requestsLast30Days: 0 });
    expect(a.verdict).toBe("over");
  });

  it("flags scam signs and frequent requests", () => {
    const a = adviseRequest({
      amountCentavos: 100000,
      category: "Emergency",
      reason: "Ma, bagong number ko ito, pakisend sa account ng kaibigan ko ngayon na",
      balances,
      requestsLast30Days: 3,
    });
    expect(a.warnings.length).toBeGreaterThanOrEqual(3);
  });
});

describe("summarizeWeek", () => {
  it("writes an English summary", () => {
    const text = summarizeWeek({
      familyName: "Santos family",
      receivedCentavos: 2000000,
      spentCentavos: 800000,
      topCategories: [{ category: "Food & groceries", amountCentavos: 500000 }],
      balances: [{ kind: "emergency", name: "Emergency fund", balanceCentavos: 100000, targetCentavos: 5000000 }],
      requestsApproved: 1,
      requestsDeclined: 0,
      requestsPending: 1,
    });
    expect(text).toContain("Money in: ₱20,000");
    expect(text).toContain("Emergency fund: ₱1,000 (2% of target)");
    expect(text).toContain("Tip:");
  });
});
