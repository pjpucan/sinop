// Bill and credit card reminders: what is due, who should hear about it, and sending it once.
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { AnyDb } from "@/db";
import * as s from "@/db/schema";
import { billsForMonth } from "./bills";
import { cardStatuses } from "./accounts";
import { daysInMonth, formatPeso, monthKey, shiftMonth } from "./money";
import { APP_NAME } from "./config";

/** Days before the due date for the first reminder. */
export const REMINDER_LEAD_DAYS = 5;
/** Days after the due date during which one "overdue" reminder can still go out (in case a daily run is missed). */
const OVERDUE_WINDOW_DAYS = 3;

export type Stage = "upcoming" | "due" | "overdue";

export interface DueItem {
  key: string; // unique per item, due date and stage
  kind: "bill" | "card";
  name: string;
  amountCentavos: number;
  dueDate: string; // YYYY-MM-DD
  daysUntil: number;
  stage: Stage;
}

/** Today's date in the Philippines, YYYY-MM-DD. */
export function phToday(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
}

/**
 * Which reminder (if any) applies today. A reminder is sent once per stage:
 * the first day inside the 5-day window, on the due date, and once after it if still unpaid.
 */
export function stageFor(daysUntil: number, paid: boolean, allowOverdue = true): Stage | null {
  if (paid) return null;
  if (daysUntil >= 1 && daysUntil <= REMINDER_LEAD_DAYS) return "upcoming";
  if (daysUntil === 0) return "due";
  if (allowOverdue && daysUntil < 0 && daysUntil >= -OVERDUE_WINDOW_DAYS) return "overdue";
  return null;
}

function dueDateFor(period: string, day: number): string {
  return `${period}-${String(Math.min(day, daysInMonth(period))).padStart(2, "0")}`;
}

export async function dueItems(db: AnyDb, familyId: string, now = new Date()): Promise<DueItem[]> {
  const today = phToday(now);
  const current = monthKey(now);
  const items: DueItem[] = [];

  // Bills: last month (still unpaid), this month, and early next month (inside the 5-day window).
  for (const period of [shiftMonth(current, -1), current, shiftMonth(current, 1)]) {
    for (const b of await billsForMonth(db, familyId, period, now)) {
      const dueDate = dueDateFor(period, b.bill.dueDay);
      const daysUntil = daysBetween(today, dueDate);
      const stage = stageFor(daysUntil, b.status === "paid");
      if (!stage) continue;
      items.push({
        key: `bill:${b.bill.id}:${period}:${stage}`,
        kind: "bill",
        name: b.bill.name,
        amountCentavos: b.bill.amountCentavos,
        dueDate,
        daysUntil,
        stage,
      });
    }
  }

  // Credit cards with a balance: the next due date. Card payments aren't tied to a month,
  // so cards get the 5-day and due-day reminders but no "overdue" one.
  for (const c of await cardStatuses(db, familyId, now)) {
    if (c.owedCentavos <= 0 || !c.account.dueDay) continue;
    let dueDate = dueDateFor(current, c.account.dueDay);
    if (daysBetween(today, dueDate) < 0) dueDate = dueDateFor(shiftMonth(current, 1), c.account.dueDay);
    const daysUntil = daysBetween(today, dueDate);
    const stage = stageFor(daysUntil, false, false);
    if (!stage) continue;
    items.push({
      key: `card:${c.account.id}:${dueDate}:${stage}`,
      kind: "card",
      name: c.account.name,
      amountCentavos: c.owedCentavos,
      dueDate,
      daysUntil,
      stage,
    });
  }
  return items.sort((a, b) => a.daysUntil - b.daysUntil);
}

const WEEKDAY = new Intl.DateTimeFormat("en-PH", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export function describe(item: DueItem): string {
  const amount = formatPeso(item.amountCentavos);
  const what = item.kind === "card" ? `${item.name}: ${amount} owed` : `${item.name} ${amount}`;
  const when = WEEKDAY.format(new Date(item.dueDate + "T00:00:00Z"));
  if (item.stage === "due") return `${what} is due today.`;
  if (item.stage === "overdue") {
    const ago = -item.daysUntil === 1 ? "yesterday" : `${-item.daysUntil} days ago`;
    return `${what} was due ${ago} (${when}) and isn't marked paid yet.`;
  }
  const inDays = item.daysUntil === 1 ? "tomorrow" : `in ${item.daysUntil} days`;
  return `${what} is due ${inDays} (${when}).`;
}

export interface Senders {
  push(sub: { endpoint: string; p256dh: string; auth: string }, payload: { title: string; body: string; url: string; tag: string }): Promise<"sent" | "gone" | "failed" | "off">;
  email(to: string, subject: string, text: string, html: string): Promise<"sent" | "failed" | "off">;
}

export interface MemberPrefs {
  pushEnabled: boolean;
  emailEnabled: boolean;
  billReminders: boolean;
  cardReminders: boolean;
}

export function defaultPrefs(role: string): MemberPrefs {
  // Whoever handles money gets email by default; everyone can turn things on or off.
  return { pushEnabled: true, emailEnabled: role !== "member", billReminders: true, cardReminders: true };
}

export async function getPrefs(db: AnyDb, member: Pick<s.Member, "id" | "role">): Promise<MemberPrefs> {
  const [row] = await db.select().from(s.notificationSettings).where(eq(s.notificationSettings.memberId, member.id));
  return row ? { pushEnabled: row.pushEnabled, emailEnabled: row.emailEnabled, billReminders: row.billReminders, cardReminders: row.cardReminders } : defaultPrefs(member.role);
}

export async function savePrefs(db: AnyDb, memberId: string, prefs: MemberPrefs) {
  await db
    .insert(s.notificationSettings)
    .values({ memberId, ...prefs })
    .onConflictDoUpdate({ target: s.notificationSettings.memberId, set: prefs });
}

export function emailFor(familyName: string, items: DueItem[], appUrl: string) {
  const subject =
    items.length === 1
      ? `${APP_NAME}: ${describe(items[0]).replace(/\.$/, "")}`
      : `${APP_NAME}: ${items.length} bills need attention`;
  const lines = items.map((i) => `• ${describe(i)}`);
  const text = `Hi ${familyName}!\n\n${lines.join("\n")}\n\nOpen ${APP_NAME} to mark bills as paid: ${appUrl}/app/bills\n\nYou get this because bill reminders are on. Change it in Plan > Reminders.`;
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px">
<p>Hi ${esc(familyName)}!</p>
<ul style="padding-left:18px">${items.map((i) => `<li style="margin:6px 0">${esc(describe(i))}</li>`).join("")}</ul>
<p><a href="${appUrl}/app/bills" style="background:#17804f;color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;display:inline-block">Open bills</a></p>
<p style="color:#78716c;font-size:12px">You get this because bill reminders are on. Change it in Plan &gt; Reminders.</p></div>`;
  return { subject, text, html };
}

export interface RunResult {
  families: number;
  items: number;
  pushes: number;
  emails: number;
}

/** Sends today's reminders for every family. Safe to run more than once a day. */
export async function runReminders(db: AnyDb, senders: Senders, opts: { appUrl: string; now?: Date }): Promise<RunResult> {
  const now = opts.now ?? new Date();
  const result: RunResult = { families: 0, items: 0, pushes: 0, emails: 0 };
  const families = await db.select().from(s.families);

  for (const family of families) {
    const items = await dueItems(db, family.id, now);
    if (!items.length) continue;
    result.families++;
    const members = await db
      .select({ member: s.members, email: s.users.email })
      .from(s.members)
      .innerJoin(s.users, eq(s.members.userId, s.users.id))
      .where(and(eq(s.members.familyId, family.id), isNotNull(s.members.userId)));

    for (const { member, email } of members) {
      const prefs = await getPrefs(db, member);
      const wanted = items.filter((i) => (i.kind === "bill" ? prefs.billReminders : prefs.cardReminders));
      if (!wanted.length) continue;
      const sent = await db
        .select({ key: s.reminderLog.reminderKey })
        .from(s.reminderLog)
        .where(and(eq(s.reminderLog.memberId, member.id), inArray(s.reminderLog.reminderKey, wanted.map((i) => i.key))));
      const done = new Set(sent.map((r) => r.key));
      const fresh = wanted.filter((i) => !done.has(i.key));
      if (!fresh.length) continue;

      let delivered = false;
      if (prefs.pushEnabled && member.userId) {
        const subs = await db.select().from(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, member.userId));
        const payloads =
          fresh.length <= 3
            ? fresh.map((i) => ({ title: i.stage === "overdue" ? "Bill overdue" : i.stage === "due" ? "Due today" : "Bill coming up", body: describe(i), url: i.kind === "card" ? "/app/accounts" : "/app/bills", tag: i.key }))
            : [{ title: `${fresh.length} bills need attention`, body: fresh.slice(0, 3).map((i) => i.name).join(", ") + "…", url: "/app/bills", tag: `digest:${phToday(now)}` }];
        for (const sub of subs) {
          for (const payload of payloads) {
            const r = await senders.push(sub, payload);
            if (r === "sent") {
              result.pushes++;
              delivered = true;
            } else if (r === "gone") {
              await db.delete(s.pushSubscriptions).where(eq(s.pushSubscriptions.id, sub.id));
              break;
            }
          }
        }
      }
      if (prefs.emailEnabled) {
        const { subject, text, html } = emailFor(family.name, fresh, opts.appUrl);
        const r = await senders.email(email, subject, text, html);
        if (r === "sent") {
          result.emails++;
          delivered = true;
        }
      }
      if (delivered) {
        await db
          .insert(s.reminderLog)
          .values(fresh.map((i) => ({ memberId: member.id, reminderKey: i.key })))
          .onConflictDoNothing();
        result.items += fresh.length;
      }
    }
  }
  return result;
}
