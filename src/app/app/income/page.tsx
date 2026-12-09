import Link from "next/link";
import { addRemittanceAction, deleteRemittanceAction, parseRemittanceAction, updateRemittanceAction } from "../../actions";
import { Flash, PageTitle, Peso, dateLabel } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { getBuckets, getRemittance, listRemittances } from "@/lib/family";
import { listAccounts } from "@/lib/accounts";
import { formatPeso, splitAmount, pesosToCentavos, phDateInput } from "@/lib/money";
import { INCOME_KINDS } from "@/lib/config";

type SP = Promise<Record<string, string | undefined>>;

export default async function Income({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { db, family, member } = await requireFamily();
  const [rems, buckets, accounts] = await Promise.all([listRemittances(db, family.id, 30), getBuckets(db, family.id), listAccounts(db, family.id)]);
  const receiving = accounts.filter((a) => a.type !== "credit_card");
  const previewC = sp.amount ? pesosToCentavos(sp.amount) : null;
  const preview = previewC ? splitAmount(previewC, buckets.map((b) => ({ id: b.id, splitPct: b.splitPct }))) : null;
  const fromAbroad = !!(sp.foreignAmount || sp.foreignCurrency || family.senderCurrency);
  const defaultKind = sp.foreignAmount || member.role === "sender" ? "padala" : "salary";
  const editing = sp.edit ? await getRemittance(db, family.id, sp.edit) : null;
  const today = phDateInput();
  const okText = sp.ok === "updated" ? "Income updated." : sp.ok === "deleted" ? "Income deleted." : "Saved and split into your buckets.";

  if (editing) {
    const e = editing;
    return (
      <>
        <PageTitle title="Edit income" sub="Fix the date, amount or details. If the amount changes, it is split into your buckets again." />
        <Flash error={sp.error} />
        <section className="card">
          <form action={updateRemittanceAction} className="space-y-3">
            <input type="hidden" name="id" value={e.id} />
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <div>
                <label className="label" htmlFor="amount">Amount received (PHP)</label>
                <input className="input text-lg font-semibold" id="amount" name="amount" inputMode="decimal" defaultValue={(e.amountCentavos / 100).toFixed(2)} required />
              </div>
              <div>
                <label className="label" htmlFor="kind">Type</label>
                <select className="input" id="kind" name="kind" defaultValue={e.kind}>
                  {Object.entries(INCOME_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="label" htmlFor="sentAt">Date received</label>
              <input className="input" type="date" id="sentAt" name="sentAt" defaultValue={phDateInput(e.sentAt)} max={today} required />
            </div>
            <details open={!!e.foreignAmount} className="rounded-xl bg-stone-50 p-3">
              <summary className="cursor-pointer text-sm font-medium">Sent from abroad? Add the foreign amount</summary>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <div>
                  <label className="label" htmlFor="foreignAmount">Amount</label>
                  <input className="input" id="foreignAmount" name="foreignAmount" inputMode="decimal" defaultValue={e.foreignAmount ?? ""} />
                </div>
                <div>
                  <label className="label" htmlFor="foreignCurrency">Currency</label>
                  <input className="input uppercase" id="foreignCurrency" name="foreignCurrency" maxLength={3} defaultValue={e.foreignCurrency ?? ""} />
                </div>
                <div>
                  <label className="label" htmlFor="fxRate">Rate</label>
                  <input className="input" id="fxRate" name="fxRate" inputMode="decimal" defaultValue={e.fxRate ?? ""} />
                </div>
              </div>
            </details>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label" htmlFor="channel">Received via</label>
                <input className="input" id="channel" name="channel" defaultValue={e.channel ?? ""} />
              </div>
              <div>
                <label className="label" htmlFor="reference">Reference no.</label>
                <input className="input" id="reference" name="reference" defaultValue={e.reference ?? ""} />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="note">Note (optional)</label>
              <input className="input" id="note" name="note" defaultValue={e.note ?? ""} />
            </div>
            {receiving.length > 0 && (
              <select className="input" name="accountId" aria-label="Received in" defaultValue={e.accountId ?? ""}>
                <option value="">Received in… (optional)</option>
                {receiving.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Link href="/app/income" className="btn-ghost text-center">Cancel</Link>
              <button className="btn">Save changes</button>
            </div>
          </form>
        </section>
        <section className="card mt-4">
          <h2 className="font-semibold">Delete this entry</h2>
          <p className="muted mt-1">Removes <Peso c={e.amountCentavos} /> from {dateLabel(e.sentAt)} and takes it out of your buckets. This can&apos;t be undone.</p>
          <form action={deleteRemittanceAction} className="mt-3">
            <input type="hidden" name="id" value={e.id} />
            <button className="btn-danger w-full">Delete income</button>
          </form>
        </section>
      </>
    );
  }

  return (
    <>
      <PageTitle title="Income" sub="Record salary, business income and remittances. Each one is split into your buckets automatically." />
      <Flash error={sp.error} ok={sp.ok} okText={okText} />

      <section className="card">
        <h2 className="font-semibold">Quick: paste a text message or receipt</h2>
        <p className="muted mt-1">Copy the SMS from GCash, Maya, Remitly, Western Union, or your bank (including payroll credits).</p>
        <form action={parseRemittanceAction} className="mt-3 space-y-3">
          <textarea className="input min-h-24" name="smsText" placeholder="e.g. You have received PHP 15,250.00 of GCash from JUAN D. Ref. No. 1023456789012" required />
          <button className="btn-ghost w-full">Read the text</button>
        </form>
      </section>

      <section className="card mt-4">
        <h2 className="font-semibold">{sp.parsed ? "Is this right? Check before saving" : "Or enter it manually"}</h2>
        <form action={addRemittanceAction} className="mt-3 space-y-3">
          <input type="hidden" name="source" value={sp.parsed ? "text" : "manual"} />
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <div>
              <label className="label" htmlFor="amount">Amount received (PHP)</label>
              <input className="input text-lg font-semibold" id="amount" name="amount" inputMode="decimal" defaultValue={sp.amount} placeholder="15000" required />
            </div>
            <div>
              <label className="label" htmlFor="kind">Type</label>
              <select className="input" id="kind" name="kind" defaultValue={defaultKind}>
                {Object.entries(INCOME_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
          <details open={fromAbroad} className="rounded-xl bg-stone-50 p-3">
            <summary className="cursor-pointer text-sm font-medium">Sent from abroad? Add the foreign amount</summary>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <div>
                <label className="label" htmlFor="foreignAmount">Amount</label>
                <input className="input" id="foreignAmount" name="foreignAmount" inputMode="decimal" defaultValue={sp.foreignAmount} />
              </div>
              <div>
                <label className="label" htmlFor="foreignCurrency">Currency</label>
                <input className="input uppercase" id="foreignCurrency" name="foreignCurrency" maxLength={3} defaultValue={sp.foreignCurrency ?? family.senderCurrency ?? ""} />
              </div>
              <div>
                <label className="label" htmlFor="fxRate">Rate</label>
                <input className="input" id="fxRate" name="fxRate" inputMode="decimal" defaultValue={sp.fxRate} />
              </div>
            </div>
          </details>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="channel">Received via</label>
              <input className="input" id="channel" name="channel" defaultValue={sp.channel} placeholder="BPI payroll, GCash, Remitly…" />
            </div>
            <div>
              <label className="label" htmlFor="reference">Reference no.</label>
              <input className="input" id="reference" name="reference" defaultValue={sp.reference} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="sentAt">Date received</label>
            <input className="input" type="date" id="sentAt" name="sentAt" defaultValue={today} max={today} required />
          </div>
          <div>
            <label className="label" htmlFor="note">Note (optional)</label>
            <input className="input" id="note" name="note" placeholder="e.g. 15th payday, December tuition" />
          </div>
          {receiving.length > 0 && (
            <select className="input" name="accountId" aria-label="Received in" defaultValue="">
              <option value="">Received in… (optional)</option>
              {receiving.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          {preview && (
            <div className="rounded-xl bg-stone-50 p-3 text-sm">
              <p className="font-medium">It will be split like this:</p>
              <ul className="mt-1 space-y-0.5">
                {preview.map((p) => {
                  const b = buckets.find((x) => x.id === p.id)!;
                  return <li key={p.id} className="flex justify-between"><span>{b.name} ({b.splitPct}%)</span><span className="font-semibold">{formatPeso(p.amount)}</span></li>;
                })}
              </ul>
            </div>
          )}
          <button className="btn w-full">Save income</button>
        </form>
      </section>

      <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">History</h2>
      <ul className="card divide-y divide-stone-100 p-0">
        {rems.length === 0 && <li className="muted p-4">Nothing recorded yet.</li>}
        {rems.map(({ r, senderName }) => (
          <li key={r.id} className="flex items-center justify-between px-4 py-3 text-sm">
            <div>
              <p className="font-medium">{INCOME_KINDS[r.kind]}{r.channel ? ` · ${r.channel}` : ""}{senderName ? ` · ${senderName}` : ""}</p>
              <p className="muted">
                {dateLabel(r.sentAt)}
                {r.foreignAmount ? ` · ${r.foreignAmount} ${r.foreignCurrency ?? ""}` : ""}
                {r.reference ? ` · Ref ${r.reference}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <p className="font-semibold text-brand-700">+<Peso c={r.amountCentavos} /></p>
              <Link href={`/app/income?edit=${r.id}`} className="text-xs font-medium text-stone-500 underline-offset-2 hover:underline">Edit</Link>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
