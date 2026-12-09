import { beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db";
import { rulesProvider } from "@/ai/rules";
import {
  planRequestPayment,
  addExpense,
  addRemittance,
  consumeLinkCode,
  createFamily,
  createLinkCode,
  createRequest,
  decideRequest,
  getBalances,
  getMemberByPsid,
  joinFamily,
  periodStats,
  updatePlan,
} from "@/lib/family";

process.env.PGLITE_DIR = "memory://";
process.env.DATABASE_URL = "";

let db: Awaited<ReturnType<typeof getDb>>;
let familyId: string;
let senderId: string;
let nanayId: string;

beforeAll(async () => {
  db = await getDb();
  const [ofw] = await db.insert(schema.users).values({ email: "ofw@test.ph", name: "Jun", passwordHash: "x" }).returning();
  const [nanay] = await db.insert(schema.users).values({ email: "nanay@test.ph", name: "Nanay", passwordHash: "x" }).returning();
  const created = await createFamily(db, { userId: ofw.id, displayName: "Jun", familyName: "Santos family", role: "sender", senderCurrency: "AED" });
  familyId = created.family.id;
  senderId = created.member.id;
  const joined = await joinFamily(db, { userId: nanay.id, displayName: "Nanay", inviteCode: created.family.inviteCode.toLowerCase(), relation: "Nanay", role: "manager" });
  if ("error" in joined) throw new Error(joined.error);
  nanayId = joined.member.id;
});

describe("planRequestPayment", () => {
  const bal = (needs: number, emergency: number, goal: number) => [
    { kind: "needs" as const, balanceCentavos: needs },
    { kind: "emergency" as const, balanceCentavos: emergency },
    { kind: "goal" as const, balanceCentavos: goal },
  ];
  it("uses emergency first, then needs", () => {
    expect(planRequestPayment(350000, "emergency", bal(1000000, 348750, 0))).toEqual([
      { kind: "emergency", amount: 348750 },
      { kind: "needs", amount: 1250 },
    ]);
  });
  it("uses needs first, then savings", () => {
    expect(planRequestPayment(400000, "goal", bal(300000, 0, 200000))).toEqual([
      { kind: "needs", amount: 300000 },
      { kind: "goal", amount: 100000 },
    ]);
  });
  it("leaves any shortfall on the chosen bucket", () => {
    expect(planRequestPayment(500000, "needs", bal(300000, 900000, 0))).toEqual([{ kind: "needs", amount: 500000 }]);
  });
});

describe("family money flow", () => {
  it("splits a remittance into the three buckets", async () => {
    await addRemittance(db, { familyId, senderMemberId: senderId, amountCentavos: 2000000, channel: "GCash" });
    const b = await getBalances(db, familyId);
    expect(b.map((x) => x.balanceCentavos)).toEqual([1400000, 300000, 300000]);
  });

  it("reduces the right bucket when spending", async () => {
    await addExpense(db, { familyId, memberId: nanayId, bucketKind: "needs", amountCentavos: 150000, category: "Food & groceries" });
    const b = await getBalances(db, familyId);
    expect(b[0].balanceCentavos).toBe(1250000);
  });

  it("approving a request records it against the suggested bucket", async () => {
    const { request, advice } = await createRequest(db, rulesProvider, {
      familyId,
      requesterMemberId: nanayId,
      amountCentavos: 300000,
      category: "Health & medicine",
      reason: "check-up and medicine",
    });
    expect(advice.suggestedBucket).toBe("emergency");
    await decideRequest(db, { familyId, requestId: request.id, deciderMemberId: senderId, approve: true });
    const b = await getBalances(db, familyId);
    expect(b[1].balanceCentavos).toBe(0);
    await expect(decideRequest(db, { familyId, requestId: request.id, deciderMemberId: senderId, approve: false })).rejects.toThrow();
  });

  it("splits an approved request across buckets the way the advice says", async () => {
    // emergency is now 0, needs 12,500: a 1,000 health request comes from needs
    const { request, advice } = await createRequest(db, rulesProvider, { familyId, requesterMemberId: nanayId, amountCentavos: 100000, category: "Health & medicine", reason: "vitamins" });
    expect(advice.verdict).toBe("tight");
    await decideRequest(db, { familyId, requestId: request.id, deciderMemberId: senderId, approve: true });
    const b = await getBalances(db, familyId);
    expect(b[0].balanceCentavos).toBe(1150000);
    expect(b[1].balanceCentavos).toBe(0);
  });

  it("declining a request does not move money", async () => {
    const before = await getBalances(db, familyId);
    const { request } = await createRequest(db, rulesProvider, { familyId, requesterMemberId: nanayId, amountCentavos: 100000, category: "Other", reason: "night out" });
    await decideRequest(db, { familyId, requestId: request.id, deciderMemberId: senderId, approve: false, note: "Next month" });
    expect(await getBalances(db, familyId)).toEqual(before);
  });

  it("reports period stats", async () => {
    const stats = await periodStats(db, familyId, new Date(Date.now() - 7 * 86400000));
    expect(stats.receivedCentavos).toBe(2000000);
    expect(stats.spentCentavos).toBe(550000);
    expect(stats.requestsApproved).toBe(2);
    expect(stats.requestsDeclined).toBe(1);
  });

  it("rejects a plan that doesn't add up to 100", async () => {
    const b = await getBalances(db, familyId);
    await expect(updatePlan(db, familyId, b.map((x) => ({ id: x.id, splitPct: 30, targetCentavos: null })))).rejects.toThrow();
  });

  it("links a Messenger user with a one-time code", async () => {
    const code = await createLinkCode(db, nanayId);
    const m = await consumeLinkCode(db, code, "psid-123");
    expect(m?.id).toBe(nanayId);
    expect((await getMemberByPsid(db, "psid-123"))?.id).toBe(nanayId);
    expect(await consumeLinkCode(db, code, "psid-999")).toBeNull();
  });
});
