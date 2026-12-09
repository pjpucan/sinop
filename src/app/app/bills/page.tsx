import { addBillAction, payBillAction, toggleBillAction, unpayBillAction } from "../../actions";
import { Flash, MonthNav, PageTitle, Peso } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { billsForMonth, listBills } from "@/lib/bills";
import { cardStatuses } from "@/lib/accounts";
import Link from "next/link";
import { EXPENSE_CATEGORIES } from "@/lib/config";
import { isMonthKey, monthKey, monthLabel } from "@/lib/money";

const STATUS = {
  overdue: { label: "Overdue", cls: "bg-red-50 text-red-700 ring-red-200" },
  "due-soon": { label: "Due soon", cls: "bg-amber-50 text-amber-800 ring-amber-200" },
  upcoming: { label: "Upcoming", cls: "bg-stone-50 text-stone-600 ring-stone-200" },
  paid: { label: "Paid", cls: "bg-brand-50 text-brand-700 ring-brand-100" },
} as const;

const FREQ = { monthly: "Monthly", quarterly: "Every 3 months", yearly: "Yearly" } as const;

export default async function Bills({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; month?: string }> }) {
  const sp = await searchParams;
  const period = isMonthKey(sp.month) ? sp.month : monthKey();
  const { db, family } = await requireFamily();
  const [due, all, cards] = await Promise.all([billsForMonth(db, family.id, period), listBills(db, family.id), cardStatuses(db, family.id)]);
  const cardsOwed = cards.filter((c) => c.owedCentavos > 0);
  const totalDue = due.reduce((s, b) => s + (b.paidCentavos ?? b.bill.amountCentavos), 0);
  const paid = due.filter((b) => b.status === "paid");
  const order = { overdue: 0, "due-soon": 1, upcoming: 2, paid: 3 } as const;
  const sorted = [...due].sort((a, b) => order[a.status] - order[b.status] || a.dueDay - b.dueDay);

  return (
    <>
      <PageTitle title="Bills" sub="Recurring bills. Tap Mark paid and the expense is recorded for you." />
      <Flash error={sp.error} ok={sp.ok} okText="Bill added." />
      <MonthNav base="/app/bills" month={period} label={monthLabel(period)} />
      <Link href="/app/reminders" className="mb-4 block rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-700 ring-1 ring-brand-100">
        🔔 Reminders: 5 days before, on the due date, and the day after if unpaid. <span className="font-semibold underline">Set up</span>
      </Link>

      <section className="card grid grid-cols-3 gap-2 text-center text-sm">
        <div><p className="muted">Total due</p><p className="font-bold"><Peso c={totalDue} /></p></div>
        <div><p className="muted">Paid</p><p className="font-bold text-brand-700">{paid.length}/{due.length}</p></div>
        <div><p className="muted">Unpaid</p><p className="font-bold"><Peso c={due.filter((b) => b.status !== "paid").reduce((s, b) => s + b.bill.amountCentavos, 0)} /></p></div>
      </section>

      {cardsOwed.length > 0 && (
        <section className="card mt-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Credit cards</h2>
            <Link href="/app/accounts" className="text-sm font-semibold text-brand-700">Pay a card →</Link>
          </div>
          <ul className="mt-2 divide-y divide-stone-100 text-sm">
            {cardsOwed.map((c) => (
              <li key={c.account.id} className="flex justify-between py-2">
                <span>{c.account.name}{c.dueDay ? <span className="text-stone-500"> · due day {c.dueDay}</span> : null}</span>
                <Peso c={c.owedCentavos} className="font-semibold" />
              </li>
            ))}
          </ul>
          <p className="muted mt-1">Card purchases are already counted as spending, so card payments aren&apos;t added again.</p>
        </section>
      )}

      <div className="mt-4 space-y-3">
        {sorted.length === 0 && <p className="card muted">No bills due this month. Add one below.</p>}
        {sorted.map((b) => (
          <article key={b.bill.id} className="card">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold">{b.bill.name}</p>
                <p className="muted">Due on day {b.dueDay} · {b.bill.category}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${STATUS[b.status].cls}`}>{STATUS[b.status].label}</span>
            </div>
            {b.status === "paid" ? (
              <div className="mt-3 flex items-center justify-between text-sm">
                <p>Paid: <span className="font-semibold"><Peso c={b.paidCentavos ?? 0} /></span></p>
                <form action={unpayBillAction}>
                  <input type="hidden" name="billId" value={b.bill.id} />
                  <input type="hidden" name="period" value={period} />
                  <button className="text-xs font-semibold text-stone-500 underline">Undo</button>
                </form>
              </div>
            ) : (
              <form action={payBillAction} className="mt-3 flex gap-2">
                <input type="hidden" name="billId" value={b.bill.id} />
                <input type="hidden" name="period" value={period} />
                <input className="input" name="amount" inputMode="decimal" defaultValue={(b.bill.amountCentavos / 100).toFixed(2)} aria-label="Amount paid" />
                <button className="btn shrink-0">Mark paid</button>
              </form>
            )}
          </article>
        ))}
      </div>

      <details className="card mt-6" open={all.length === 0}>
        <summary className="cursor-pointer font-semibold">+ Add a bill</summary>
        <form action={addBillAction} className="mt-3 space-y-3">
          <div>
            <label className="label" htmlFor="name">Name</label>
            <input className="input" id="name" name="name" placeholder="e.g. Meralco, PLDT, Tuition, Pag-IBIG" required />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="amount">Usual amount</label>
              <input className="input" id="amount" name="amount" inputMode="decimal" required />
            </div>
            <div>
              <label className="label" htmlFor="dueDay">Due day (1-31)</label>
              <input className="input" id="dueDay" name="dueDay" type="number" min={1} max={31} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="frequency">How often</label>
              <select className="input" id="frequency" name="frequency">
                {Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="startMonth">First month due</label>
              <input className="input" id="startMonth" name="startMonth" type="month" defaultValue={period} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="category">Category</label>
            <select className="input" id="category" name="category" defaultValue="Utilities">
              {EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <button className="btn w-full">Save bill</button>
        </form>
      </details>

      {all.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">All bills</h2>
          <ul className="card divide-y divide-stone-100 p-0">
            {all.map((b) => (
              <li key={b.id} className={`flex items-center justify-between gap-3 px-4 py-3 text-sm ${b.active ? "" : "opacity-50"}`}>
                <div>
                  <p className="font-medium">{b.name}</p>
                  <p className="muted">{FREQ[b.frequency]} · day {b.dueDay} · <Peso c={b.amountCentavos} /></p>
                </div>
                <form action={toggleBillAction}>
                  <input type="hidden" name="billId" value={b.id} />
                  <input type="hidden" name="active" value={b.active ? "0" : "1"} />
                  <button className="text-xs font-semibold text-stone-500 underline">{b.active ? "Stop" : "Resume"}</button>
                </form>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
