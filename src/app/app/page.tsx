import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import { schema } from "@/db";
import { Bar, BucketBar, Peso, dateLabel } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { getBalances, listExpenses, listRemittances, periodStats } from "@/lib/family";
import { billsForMonth } from "@/lib/bills";
import { budgetStatus } from "@/lib/budgets";
import { listGoals } from "@/lib/goals";
import { cardStatuses } from "@/lib/accounts";
import { monthKey, monthRange } from "@/lib/money";
import { INCOME_KINDS } from "@/lib/config";

const BILL_TONE = { overdue: "text-red-700", "due-soon": "text-amber-700", upcoming: "text-stone-500", paid: "text-brand-700" } as const;
const BILL_LABEL = { overdue: "Overdue", "due-soon": "Due soon", upcoming: "Upcoming", paid: "Paid" } as const;

export default async function Dashboard() {
  const { db, family } = await requireFamily();
  const period = monthKey();
  const { start, end } = monthRange(period);
  const [balances, stats, rems, exps, bills, budgets, goals, pending, cards] = await Promise.all([
    getBalances(db, family.id),
    periodStats(db, family.id, start, end),
    listRemittances(db, family.id, 5),
    listExpenses(db, family.id, 5),
    billsForMonth(db, family.id, period),
    budgetStatus(db, family.id, period),
    listGoals(db, family.id),
    db
      .select({ n: sql<string>`count(*)` })
      .from(schema.moneyRequests)
      .where(and(eq(schema.moneyRequests.familyId, family.id), eq(schema.moneyRequests.status, "pending"))),
    cardStatuses(db, family.id),
  ]);
  const cardsDue = cards.filter((c) => c.owedCentavos > 0);
  const pendingCount = Number(pending[0]?.n ?? 0);
  const total = balances.reduce((s, b) => s + b.balanceCentavos, 0);
  const openBills = bills.filter((b) => b.status !== "paid").sort((a, b) => a.dueDay - b.dueDay);
  const watch = budgets.filter((b) => b.state === "over" || b.state === "watch");
  const activeGoals = goals.filter((g) => !g.archived);
  const activity = [
    ...rems.map((r) => ({ id: r.r.id, at: r.r.sentAt, label: `${INCOME_KINDS[r.r.kind]}${r.r.channel ? " · " + r.r.channel : ""}`, amount: r.r.amountCentavos, sign: 1 })),
    ...exps.map((e) => ({ id: e.e.id, at: e.e.spentAt, label: e.e.note ? `${e.e.category}: ${e.e.note}` : e.e.category, amount: e.e.amountCentavos, sign: -1 })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 6);

  return (
    <>
      <section className="rounded-2xl bg-brand-700 p-5 text-white">
        <p className="text-sm text-brand-100">Family money on hand</p>
        <p className="mt-1 text-3xl font-bold"><Peso c={total} /></p>
        <div className="mt-4 grid grid-cols-3 gap-3 text-sm">
          <div><p className="text-brand-100">Income this month</p><p className="font-semibold"><Peso c={stats.receivedCentavos} /></p></div>
          <div><p className="text-brand-100">Spent</p><p className="font-semibold"><Peso c={stats.spentCentavos} /></p></div>
          <div><p className="text-brand-100">Left</p><p className="font-semibold"><Peso c={stats.receivedCentavos - stats.spentCentavos} /></p></div>
        </div>
      </section>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Link href="/app/income" className="btn">+ Income</Link>
        <Link href="/app/expenses" className="btn-ghost">+ Expense</Link>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs font-semibold">
        <Link href="/app/accounts" className="card px-1 py-3 text-brand-700">Accounts & cards</Link>
        <Link href="/app/import" className="card px-1 py-3 text-brand-700">Import statement</Link>
        <Link href="/app/goals" className="card px-1 py-3 text-brand-700">Goals</Link>
        <Link href="/app/budget" className="card px-1 py-3 text-brand-700">Budget</Link>
        <Link href="/app/requests" className="card relative px-1 py-3 text-brand-700">
          Requests
          {pendingCount > 0 && <span className="absolute -top-1.5 -right-1.5 rounded-full bg-red-500 px-1.5 text-[10px] text-white">{pendingCount}</span>}
        </Link>
        <Link href="/app/summary" className="card px-1 py-3 text-brand-700">Weekly</Link>
      </div>

      {cardsDue.length > 0 && (
        <>
          <div className="mt-6 mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Credit cards to pay</h2>
            <Link href="/app/accounts" className="text-sm font-semibold text-brand-700">Pay →</Link>
          </div>
          <ul className="card divide-y divide-stone-100 p-0">
            {cardsDue.map((c) => (
              <li key={c.account.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <div>
                  <p className="font-medium">{c.account.name}</p>
                  {c.dueDay && c.dueStatus && (
                    <p className={`text-xs font-semibold ${BILL_TONE[c.dueStatus]}`}>{BILL_LABEL[c.dueStatus]} · due on the {c.dueDay}{ordinal(c.dueDay)}</p>
                  )}
                </div>
                <p className="font-semibold"><Peso c={c.owedCentavos} /></p>
              </li>
            ))}
          </ul>
        </>
      )}

      {openBills.length > 0 && (
        <>
          <div className="mt-6 mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Bills this month</h2>
            <Link href="/app/bills" className="text-sm font-semibold text-brand-700">All →</Link>
          </div>
          <ul className="card divide-y divide-stone-100 p-0">
            {openBills.slice(0, 4).map((b) => (
              <li key={b.bill.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <div>
                  <p className="font-medium">{b.bill.name}</p>
                  <p className={`text-xs font-semibold ${BILL_TONE[b.status]}`}>{BILL_LABEL[b.status]} · due on the {b.dueDay}{ordinal(b.dueDay)}</p>
                </div>
                <p className="font-semibold"><Peso c={b.bill.amountCentavos} /></p>
              </li>
            ))}
          </ul>
        </>
      )}

      {watch.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Budget watch</h2>
          <div className="card space-y-3">
            {watch.slice(0, 3).map((b) => (
              <div key={b.category}>
                <div className="flex justify-between text-sm">
                  <span className="font-medium">{b.category}</span>
                  <span className={b.state === "over" ? "font-semibold text-red-700" : "text-amber-700"}>
                    <Peso c={b.spentCentavos} /> / <Peso c={b.limitCentavos ?? 0} />
                  </span>
                </div>
                <div className="mt-1"><Bar pct={b.pct ?? 0} tone={b.state === "over" ? "red" : "amber"} /></div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Buckets</h2>
      <div className="space-y-3">
        {balances.map((b) => (
          <BucketBar key={b.id} name={`${b.name} · ${b.splitPct}%`} balance={b.balanceCentavos} target={b.targetCentavos} kind={b.kind} />
        ))}
      </div>

      {activeGoals.length > 0 && (
        <>
          <div className="mt-6 mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Goals</h2>
            <Link href="/app/goals" className="text-sm font-semibold text-brand-700">All →</Link>
          </div>
          <div className="card space-y-3">
            {activeGoals.slice(0, 3).map((g) => (
              <div key={g.id}>
                <div className="flex justify-between text-sm">
                  <span className="font-medium">{g.name}</span>
                  <span className="text-stone-500"><Peso c={g.savedCentavos} /> / <Peso c={g.targetCentavos} /></span>
                </div>
                <div className="mt-1"><Bar pct={g.pct} tone="sky" /></div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Recent</h2>
      <ul className="card divide-y divide-stone-100 p-0">
        {activity.length === 0 && <li className="muted p-4">Nothing recorded yet. Start by adding income.</li>}
        {activity.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <div className="min-w-0">
              <p className="truncate font-medium">{a.label}</p>
              <p className="muted">{dateLabel(a.at)}</p>
            </div>
            <p className={`shrink-0 font-semibold ${a.sign > 0 ? "text-brand-700" : "text-stone-800"}`}>
              {a.sign > 0 ? "+" : "−"}<Peso c={a.amount} />
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

function ordinal(n: number) {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}
