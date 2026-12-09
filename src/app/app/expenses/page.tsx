import Link from "next/link";
import { addExpenseAction, deleteExpenseAction, quickExpenseAction, updateExpenseAction } from "../../actions";
import { Flash, PageTitle, Peso, dateLabel } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { getBuckets, getExpense, listExpenses } from "@/lib/family";
import { phDateInput } from "@/lib/money";
import { listAccounts } from "@/lib/accounts";
import { EXPENSE_CATEGORIES } from "@/lib/config";

export default async function Expenses({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; edit?: string }> }) {
  const sp = await searchParams;
  const { db, family } = await requireFamily();
  const [exps, buckets, accounts] = await Promise.all([listExpenses(db, family.id, 40), getBuckets(db, family.id), listAccounts(db, family.id)]);
  const today = phDateInput();
  const okText = sp.ok === "updated" ? "Expense updated." : sp.ok === "deleted" ? "Expense deleted." : "Expense saved.";
  const accountSelect = (id: string, value = "") =>
    accounts.length > 0 && (
      <select className="input" id={id} name="accountId" aria-label="Paid with" defaultValue={value}>
        <option value="">Paid with… (optional)</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    );
  const editing = sp.edit ? await getExpense(db, family.id, sp.edit) : null;
  if (editing) {
    const e = editing;
    const categories: string[] = (EXPENSE_CATEGORIES as readonly string[]).includes(e.category) ? [...EXPENSE_CATEGORIES] : [e.category, ...EXPENSE_CATEGORIES];
    return (
      <>
        <PageTitle title="Edit expense" sub="Fix the date, amount or details." />
        <Flash error={sp.error} />
        {e.isBillPayment && <p className="mb-4 rounded-xl bg-stone-50 px-4 py-3 text-sm text-stone-600 ring-1 ring-stone-200">This expense is a bill payment. Changing the amount updates the bill too; deleting it marks the bill unpaid for that month.</p>}
        <section className="card">
          <form action={updateExpenseAction} className="space-y-3">
            <input type="hidden" name="id" value={e.id} />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label" htmlFor="amount">Amount (PHP)</label>
                <input className="input" id="amount" name="amount" inputMode="decimal" defaultValue={(e.amountCentavos / 100).toFixed(2)} required />
              </div>
              <div>
                <label className="label" htmlFor="bucketId">Pay from</label>
                <select className="input" id="bucketId" name="bucketId" defaultValue={e.bucketId}>
                  {buckets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="label" htmlFor="spentAt">Date</label>
              <input className="input" type="date" id="spentAt" name="spentAt" defaultValue={phDateInput(e.spentAt)} max={today} required />
            </div>
            <div>
              <label className="label" htmlFor="category">Category</label>
              <select className="input" id="category" name="category" defaultValue={e.category}>
                {categories.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="note">Note</label>
              <input className="input" id="note" name="note" defaultValue={e.note ?? ""} />
            </div>
            {accountSelect("editAccount", e.accountId ?? "")}
            <div className="grid grid-cols-2 gap-2">
              <Link href="/app/expenses" className="btn-ghost text-center">Cancel</Link>
              <button className="btn">Save changes</button>
            </div>
          </form>
        </section>
        <section className="card mt-4">
          <h2 className="font-semibold">Delete this expense</h2>
          <p className="muted mt-1">Removes <Peso c={e.amountCentavos} /> from {dateLabel(e.spentAt)} and puts it back in its bucket. This can&apos;t be undone.</p>
          <form action={deleteExpenseAction} className="mt-3">
            <input type="hidden" name="id" value={e.id} />
            <button className="btn-danger w-full">Delete expense</button>
          </form>
        </section>
      </>
    );
  }

  return (
    <>
      <PageTitle title="Expenses" sub="Type it like a text message, in English or Taglish. The category is picked for you." />
      <Flash error={sp.error} ok={sp.ok} okText={okText} />

      <section className="card">
        <form action={quickExpenseAction} className="space-y-2">
          <div className="flex gap-2">
            <input className="input" name="text" placeholder='e.g. "1,200 electricity" or "350 gamot ni Lola"' required />
            <button className="btn shrink-0">Log</button>
          </div>
          {accountSelect("quickAccount")}
        </form>
        <p className="muted mt-2">Using a credit card? Pick it under &ldquo;Paid with&rdquo; so the card balance stays right. Or <a href="/app/import" className="font-semibold text-brand-700">import the statement</a>.</p>
      </section>

      <details className="card mt-4">
        <summary className="cursor-pointer font-semibold">Or enter details</summary>
        <form action={addExpenseAction} className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="amount">Amount (PHP)</label>
              <input className="input" id="amount" name="amount" inputMode="decimal" required />
            </div>
            <div>
              <label className="label" htmlFor="bucketId">Pay from</label>
              <select className="input" id="bucketId" name="bucketId">
                {buckets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="spentAt">Date</label>
            <input className="input" type="date" id="spentAt" name="spentAt" defaultValue={today} max={today} required />
          </div>
          <div>
            <label className="label" htmlFor="category">Category</label>
            <select className="input" id="category" name="category">
              {EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="note">Note</label>
            <input className="input" id="note" name="note" />
          </div>
          {accountSelect("detailAccount")}
          <button className="btn w-full">Save</button>
        </form>
      </details>

      <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Expenses</h2>
      <ul className="card divide-y divide-stone-100 p-0">
        {exps.length === 0 && <li className="muted p-4">No expenses recorded yet.</li>}
        {exps.map(({ e, memberName, bucketName }) => (
          <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <div className="min-w-0">
              <p className="truncate font-medium">{e.category}{e.note ? ` · ${e.note}` : ""}</p>
              <p className="muted">{dateLabel(e.spentAt)} · {bucketName}{memberName ? ` · ${memberName}` : ""}</p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <p className="font-semibold">−<Peso c={e.amountCentavos} /></p>
              <Link href={`/app/expenses?edit=${e.id}`} className="text-xs font-medium text-stone-500 underline-offset-2 hover:underline">Edit</Link>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
