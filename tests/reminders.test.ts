import { beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import * as webpush from "web-push";
import { getDb, schema } from "@/db";
import { addRemittance, addExpense, createFamily, joinFamily } from "@/lib/family";
import { addBill, payBill } from "@/lib/bills";
import { createAccount } from "@/lib/accounts";
import { daysBetween, describe as describeItem, dueItems, phToday, REMINDER_LEAD_DAYS, runReminders, savePrefs, stageFor, type Senders } from "@/lib/reminders";

process.env.PGLITE_DIR = "memory://";
process.env.DATABASE_URL = "";

// Wednesday, November 25, 2026, 9:00 AM in Manila
const NOW = new Date("2026-11-25T01:00:00Z");

describe("reminder timing", () => {
  it("starts 5 days before the due date", () => {
    expect(REMINDER_LEAD_DAYS).toBe(5);
    expect(stageFor(6, false)).toBeNull();
    expect(stageFor(5, false)).toBe("upcoming");
    expect(stageFor(1, false)).toBe("upcoming");
    expect(stageFor(0, false)).toBe("due");
    expect(stageFor(-1, false)).toBe("overdue");
    expect(stageFor(-3, false)).toBe("overdue");
    expect(stageFor(-4, false)).toBeNull();
    expect(stageFor(0, true)).toBeNull();
    expect(stageFor(-1, false, false)).toBeNull(); // cards: no overdue reminder
  });

  it("counts days in Philippine time", () => {
    expect(phToday(new Date("2026-11-24T17:00:00Z"))).toBe("2026-11-25"); // 1 AM in Manila
    expect(daysBetween("2026-11-28", "2026-12-03")).toBe(5);
  });
});

describe("sending reminders", () => {
  let db: Awaited<ReturnType<typeof getDb>>;
  let familyId: string;
  let managerId: string;
  let kidMemberId: string;
  const pushes: { endpoint: string; title: string; body: string }[] = [];
  const emails: { to: string; subject: string; text: string }[] = [];
  const senders: Senders = {
    async push(sub, payload) {
      if (sub.endpoint.includes("expired")) return "gone";
      pushes.push({ endpoint: sub.endpoint, title: payload.title, body: payload.body });
      return "sent";
    },
    async email(to, subject, text) {
      emails.push({ to, subject, text });
      return "sent";
    },
  };

  beforeAll(async () => {
    db = await getDb();
    const [mom] = await db.insert(schema.users).values({ email: "mitch@home.ph", name: "Mitch", passwordHash: "x" }).returning();
    const [kid] = await db.insert(schema.users).values({ email: "jp@home.ph", name: "JP", passwordHash: "x" }).returning();
    const f = await createFamily(db, { userId: mom.id, displayName: "Mitch", familyName: "Pucan household", role: "manager" });
    familyId = f.family.id;
    managerId = f.member.id;
    const j = await joinFamily(db, { userId: kid.id, displayName: "JP", inviteCode: f.family.inviteCode });
    if ("error" in j) throw new Error(j.error);
    kidMemberId = j.member.id;
    await db.insert(schema.pushSubscriptions).values([
      { userId: mom.id, endpoint: "https://push.example/mitch-phone", p256dh: "k", auth: "a" },
      { userId: mom.id, endpoint: "https://push.example/expired", p256dh: "k", auth: "a" },
    ]);

    await addRemittance(db, { familyId, senderMemberId: null, amountCentavos: 5000000 });
    const start = "2026-10";
    await addBill(db, { familyId, name: "Meralco", category: "Utilities", amountCentavos: 350000, dueDay: 30, frequency: "monthly", startMonth: start });
    await addBill(db, { familyId, name: "Converge", category: "Phone & internet", amountCentavos: 150000, dueDay: 25, frequency: "monthly", startMonth: start });
    await addBill(db, { familyId, name: "Maynilad", category: "Utilities", amountCentavos: 80000, dueDay: 24, frequency: "monthly", startMonth: start });
    await addBill(db, { familyId, name: "Tuition", category: "School & tuition", amountCentavos: 800000, dueDay: 2, frequency: "monthly", startMonth: start });
    const paid = await addBill(db, { familyId, name: "PLDT", category: "Phone & internet", amountCentavos: 170000, dueDay: 27, frequency: "monthly", startMonth: start });
    await payBill(db, { familyId, billId: paid.id, memberId: managerId, period: "2026-11" });
    // Last month's bills were paid
    for (const b of await db.select().from(schema.bills)) {
      await payBill(db, { familyId, billId: b.id, memberId: managerId, period: "2026-10" });
    }
    const card = await createAccount(db, { familyId, name: "UnionBank Visa", type: "credit_card", dueDay: 28 });
    await addExpense(db, { familyId, memberId: managerId, bucketKind: "needs", amountCentavos: 444475, category: "Food & groceries", accountId: card.id });
  });

  it("finds what is due within 5 days, due today, overdue, and card balances", async () => {
    const items = await dueItems(db, familyId, NOW);
    expect(items.map((i) => [i.name, i.stage, i.daysUntil])).toEqual([
      ["Maynilad", "overdue", -1],
      ["Converge", "due", 0],
      ["UnionBank Visa", "upcoming", 3],
      ["Meralco", "upcoming", 5],
    ]);
    expect(items.map(describeItem)).toEqual([
      "Maynilad ₱800 was due yesterday (Tue, Nov 24) and isn't marked paid yet.",
      "Converge ₱1,500 is due today.",
      "UnionBank Visa: ₱4,444.75 owed is due in 3 days (Sat, Nov 28).",
      "Meralco ₱3,500 is due in 5 days (Mon, Nov 30).",
    ]);
  });

  it("sends phone and email reminders once, following each member's settings", async () => {
    const r1 = await runReminders(db, senders, { appUrl: "https://app.example", now: NOW });
    // Mitch (manager): more than 3 items, so one summary notification + 1 email digest.
    // JP (member): push on but no phone registered; email off by default.
    expect(r1).toEqual({ families: 1, items: 4, pushes: 1, emails: 1 });
    expect(pushes).toEqual([{ endpoint: "https://push.example/mitch-phone", title: "4 bills need attention", body: "Maynilad, Converge, UnionBank Visa…" }]);
    expect(emails[0].to).toBe("mitch@home.ph");
    expect(emails[0].subject).toBe("Sinop: 4 bills need attention");
    expect(emails[0].text).toContain("Meralco ₱3,500 is due in 5 days");
    // the expired phone subscription was cleaned up
    expect((await db.select().from(schema.pushSubscriptions)).map((s) => s.endpoint)).toEqual(["https://push.example/mitch-phone"]);

    const r2 = await runReminders(db, senders, { appUrl: "https://app.example", now: new Date(NOW.getTime() + 3600000) });
    expect(r2.items).toBe(0);
  });

  it("sends the next stage when it comes, and respects turned-off reminders", async () => {
    await savePrefs(db, kidMemberId, { pushEnabled: true, emailEnabled: true, billReminders: true, cardReminders: false });
    emails.length = 0;
    // Five days later (Nov 30): Meralco is due today; Tuition (Dec 2) is now 2 days away.
    const r = await runReminders(db, senders, { appUrl: "https://app.example", now: new Date("2026-11-30T01:00:00Z") });
    expect(pushes.slice(1).map((p) => p.title)).toEqual(["Due today", "Bill coming up"]);
    const mitch = emails.find((e) => e.to === "mitch@home.ph")!;
    expect(mitch.text).toContain("Meralco ₱3,500 is due today.");
    expect(mitch.text).toContain("Tuition ₱8,000 is due in 2 days");
    const jp = emails.find((e) => e.to === "jp@home.ph")!;
    expect(jp.text).not.toContain("UnionBank Visa");
    expect(jp.text).toContain("Meralco");
    expect(r.emails).toBe(2);
  });
});

describe("web push encryption", () => {
  it("builds a valid encrypted push request for a phone subscription", () => {
    const vapid = webpush.generateVAPIDKeys();
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.generateKeys();
    const sub = {
      endpoint: "https://fcm.googleapis.com/fcm/send/test-device",
      keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") },
    };
    const req = webpush.generateRequestDetails(sub, JSON.stringify({ title: "Bill coming up", body: "Meralco ₱3,500 is due in 5 days" }), {
      vapidDetails: { subject: "mailto:test@example.com", publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      TTL: 86400,
    });
    expect(req.method).toBe("POST");
    expect(req.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(String(req.headers.Authorization)).toMatch(/^vapid t=.+, k=/);
    expect((req.body as Buffer).length).toBeGreaterThan(100);
  });
});
