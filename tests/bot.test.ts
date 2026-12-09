import { beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db";
import { rulesProvider } from "@/ai/rules";
import { addRemittance, createFamily, createLinkCode, getBalances } from "@/lib/family";
import { handleBotMessage } from "@/lib/bot";

process.env.PGLITE_DIR = "memory://";
process.env.DATABASE_URL = "";

let db: Awaited<ReturnType<typeof getDb>>;
let familyId: string;
let memberId: string;

beforeAll(async () => {
  db = await getDb();
  const [u] = await db.insert(schema.users).values({ email: "bot@test.ph", name: "Ate", passwordHash: "x" }).returning();
  const f = await createFamily(db, { userId: u.id, displayName: "Ate", familyName: "Reyes", role: "manager" });
  familyId = f.family.id;
  memberId = f.member.id;
  await addRemittance(db, { familyId, senderMemberId: null, amountCentavos: 1000000 });
});

describe("family bot", () => {
  it("asks unknown users to link first", async () => {
    expect(await handleBotMessage(db, rulesProvider, "stranger", "500 kuryente")).toMatch(/LINK/);
  });

  it("links, logs an expense and reports balances", async () => {
    const code = await createLinkCode(db, memberId);
    expect(await handleBotMessage(db, rulesProvider, "psid-1", `link ${code.toLowerCase()}`)).toMatch(/connected/);
    const reply = await handleBotMessage(db, rulesProvider, "psid-1", "gastos 1,200 kuryente");
    expect(reply).toMatch(/₱1,200/);
    const b = await getBalances(db, familyId);
    expect(b[0].balanceCentavos).toBe(700000 - 120000);
    expect(await handleBotMessage(db, rulesProvider, "psid-1", "magkano")).toMatch(/₱5,800/);
    expect(await handleBotMessage(db, rulesProvider, "psid-1", "balance")).toMatch(/What's left/);
  });
});
