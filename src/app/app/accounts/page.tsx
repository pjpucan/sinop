import Link from "next/link";
import { createAccountAction, payCardAction, toggleAccountAction } from "../../actions";
import { Bar, Flash, PageTitle, Peso, dateLabel } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { ACCOUNT_TYPE_LABEL, cardStatuses, listAccounts, listTransfers } from "@/lib/accounts";

type SP = Promise<Record<string, string | undefined>>;

const DUE = {
  overdue: { label: "Past due", cls: "text-red-700" },
  "due-soon": { label: "Due soon", cls: "text-amber-700" },
  upcoming: { label: "Upcoming", cls: "text-stone-500" },
  paid: { label: "Paid", cls: "text-brand-700" },
} as const;

export default async function Accounts({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { db, family } = await requireFamily();
  const [accounts, cards, all, transfers] = await Promise.all([
    listAccounts(db, family.id),
    cardStatuses(db, family.id),
    listAccounts(db, family.id, true),
    listTransfers(db, family.id, 10),
  ]);
  const payFrom = accounts.filter((a) => a.type !== "credit_card");
  const others = accounts.filter((a) => a.type !== "credit_card");
  const names = new Map(all.map((a) => [a.id, a.name]));
  const imported = sp.imported
    ? `Imported: ${sp.e} expenses, ${sp.i} income, ${sp.p} card payments, ${sp.r} refunds. ${sp.s} skipped.`
    : undefined;

  return (
    <>
      <PageTitle title="Accounts & cards" sub="Your bank accounts, e-wallets and credit cards. Card purchases count as spending when you buy; paying the card is just moving money." />
      <Flash error={sp.error} ok={sp.ok ?? sp.paid ?? sp.imported} okText={imported ?? (sp.paid ? "Card payment recorded." : "Account added.")} />

      <Link href="/app/import" className="btn w-full">Import a statement (CSV or PDF)</Link>

      {cards.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Credit cards</h2>
          <div className="space-y-3">
            {cards.map((c) => (
              <article key={c.account.id} className="card">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{c.account.name}{c.account.last4 ? ` ··${c.account.last4}` : ""}</p>
                    <p className="muted">
                      {c.dueDay ? <>Due every {c.dueDay}{ordinal(c.dueDay)}</> : "Set a due day to get reminders"}
                      {c.dueStatus ? <span className={`ml-1 font-semibold ${DUE[c.dueStatus].cls}`}>· {DUE[c.dueStatus].label}</span> : null}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-stone-500">{c.owedCentavos >= 0 ? "You owe" : "Credit balance"}</p>
                    <p className={`text-xl font-bold ${c.owedCentavos > 0 ? "text-ink" : "text-brand-700"}`}><Peso c={Math.abs(c.owedCentavos)} /></p>
                  </div>
                </div>
                {c.utilizationPct !== null && (
                  <div className="mt-2">
                    <Bar pct={c.utilizationPct} tone={c.utilizationPct > 70 ? "red" : c.utilizationPct > 30 ? "amber" : "brand"} />
                    <p className="mt-1 text-xs text-stone-500">
                      {c.utilizationPct}% of <Peso c={c.account.creditLimitCentavos ?? 0} /> limit used
                      {c.utilizationPct > 30 ? " · keeping it under 30% is healthier" : ""}
                    </p>
                  </div>
                )}
                <form action={payCardAction} className="mt-3 grid grid-cols-[1fr_1fr_auto] gap-2">
                  <input type="hidden" name="cardId" value={c.account.id} />
                  <input className="input" name="amount" inputMode="decimal" defaultValue={c.owedCentavos > 0 ? (c.owedCentavos / 100).toFixed(2) : ""} aria-label="Payment amount" placeholder="Amount" required />
                  <select className="input" name="fromAccountId" aria-label="Paid from">
                    <option value="">Paid from…</option>
                    {payFrom.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  <button className="btn">Pay</button>
                </form>
                <div className="mt-2 flex justify-between text-xs">
                  <Link href={`/app/import?account=${c.account.id}`} className="font-semibold text-brand-700">Import statement</Link>
                  <form action={toggleAccountAction}>
                    <input type="hidden" name="accountId" value={c.account.id} />
                    <input type="hidden" name="active" value="0" />
                    <button className="text-stone-500 underline">Hide</button>
                  </form>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {others.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Bank, e-wallet & cash</h2>
          <ul className="card divide-y divide-stone-100 p-0">
            {others.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <p className="font-medium">{a.name}{a.last4 ? ` ··${a.last4}` : ""}</p>
                  <p className="muted">{ACCOUNT_TYPE_LABEL[a.type]}{a.institution ? ` · ${a.institution}` : ""}</p>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  {a.type !== "cash" && <Link href={`/app/import?account=${a.id}`} className="font-semibold text-brand-700">Import</Link>}
                  <form action={toggleAccountAction}>
                    <input type="hidden" name="accountId" value={a.id} />
                    <input type="hidden" name="active" value="0" />
                    <button className="text-stone-500 underline">Hide</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <details className="card mt-6" open={accounts.length === 0}>
        <summary className="cursor-pointer font-semibold">+ Add an account or card</summary>
        <form action={createAccountAction} className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="type">Type</label>
              <select className="input" id="type" name="type" defaultValue="bank">
                {Object.entries(ACCOUNT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="institution">Bank or provider</label>
              <input className="input" id="institution" name="institution" placeholder="e.g. UnionBank, GCash" />
            </div>
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <div>
              <label className="label" htmlFor="name">Name</label>
              <input className="input" id="name" name="name" placeholder="e.g. UnionBank savings, UnionBank Visa" required />
            </div>
            <div>
              <label className="label" htmlFor="last4">Last 4 digits</label>
              <input className="input w-24" id="last4" name="last4" inputMode="numeric" maxLength={4} placeholder="1234" />
            </div>
          </div>
          <fieldset className="rounded-xl bg-stone-50 p-3">
            <legend className="px-1 text-sm font-medium">Credit cards only</legend>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="label" htmlFor="creditLimit">Limit (PHP)</label>
                <input className="input" id="creditLimit" name="creditLimit" inputMode="decimal" />
              </div>
              <div>
                <label className="label" htmlFor="statementDay">Statement day</label>
                <input className="input" id="statementDay" name="statementDay" type="number" min={1} max={31} />
              </div>
              <div>
                <label className="label" htmlFor="dueDay">Due day</label>
                <input className="input" id="dueDay" name="dueDay" type="number" min={1} max={31} />
              </div>
            </div>
          </fieldset>
          <p className="muted">Only the last 4 digits are stored. Never enter a full card or account number.</p>
          <button className="btn w-full">Save account</button>
        </form>
      </details>

      {transfers.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Card payments & transfers</h2>
          <ul className="card divide-y divide-stone-100 p-0 text-sm">
            {transfers.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {t.kind === "refund" ? "Refund" : t.kind === "card_payment" ? "Card payment" : "Transfer"}
                    {t.toAccountId ? ` → ${names.get(t.toAccountId) ?? "account"}` : ""}
                  </p>
                  <p className="muted">{dateLabel(t.occurredAt)}{t.fromAccountId ? ` · from ${names.get(t.fromAccountId) ?? "account"}` : ""}</p>
                </div>
                <Peso c={t.amountCentavos} className="shrink-0 font-semibold" />
              </li>
            ))}
          </ul>
          <p className="muted mt-2">These don&apos;t count as income or spending.</p>
        </>
      )}
    </>
  );
}

function ordinal(n: number) {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}
