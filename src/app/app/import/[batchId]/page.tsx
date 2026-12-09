import { notFound } from "next/navigation";
import { commitImportAction, discardImportAction } from "../../../actions";
import { Flash, PageTitle, Peso } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { getAccount, listAccounts } from "@/lib/accounts";
import { getImportBatch, type ImportAction } from "@/lib/import";
import { EXPENSE_CATEGORIES, INCOME_KINDS } from "@/lib/config";

const ACTION_LABEL: Record<ImportAction, string> = {
  expense: "Expense",
  income: "Income",
  card_payment: "Card payment",
  refund: "Refund / credit",
  skip: "Skip",
};

export default async function ReviewImport({ params, searchParams }: { params: Promise<{ batchId: string }>; searchParams: Promise<{ error?: string }> }) {
  const { batchId } = await params;
  const sp = await searchParams;
  const { db, family } = await requireFamily();
  const batch = await getImportBatch(db, family.id, batchId);
  if (!batch) notFound();
  const account = await getAccount(db, family.id, batch.accountId);
  if (!account) notFound();
  const cards = (await listAccounts(db, family.id)).filter((a) => a.type === "credit_card" && a.id !== account.id);
  const isCard = account.type === "credit_card";
  const actions: ImportAction[] = isCard ? ["expense", "card_payment", "refund", "skip"] : ["expense", "income", "card_payment", "skip"];

  const count = (a: ImportAction) => batch.rows.filter((r) => r.action === a && !r.flag).length;
  const flagged = batch.rows.filter((r) => r.flag).length;

  return (
    <>
      <PageTitle title="Review import" sub={`${batch.fileName ?? "Statement"} → ${account.name}. Untick anything you don't want, and fix categories before saving.`} />
      <Flash error={sp.error} />

      <section className="card grid grid-cols-4 gap-2 text-center text-xs">
        <div><p className="text-lg font-bold">{count("expense")}</p><p className="muted">expenses</p></div>
        <div><p className="text-lg font-bold">{isCard ? count("refund") : count("income")}</p><p className="muted">{isCard ? "refunds" : "income"}</p></div>
        <div><p className="text-lg font-bold">{count("card_payment")}</p><p className="muted">card payments</p></div>
        <div><p className="text-lg font-bold">{flagged}</p><p className="muted">already saved</p></div>
      </section>

      <form action={commitImportAction} className="mt-4 space-y-2">
        <input type="hidden" name="batchId" value={batch.id} />
        {batch.rows.map((r) => (
          <div key={r.i} className={`card space-y-2 ${r.flag ? "opacity-60" : ""}`}>
            <label className="flex items-start gap-3">
              <input type="checkbox" name={`include_${r.i}`} defaultChecked={!r.flag} className="mt-1 h-4 w-4" />
              <span className="min-w-0 flex-1">
                <span className="flex justify-between gap-2">
                  <span className="truncate font-medium">{r.description}</span>
                  <span className={`shrink-0 font-semibold ${r.direction === "in" ? "text-brand-700" : ""}`}>
                    {r.direction === "in" ? "+" : "−"}<Peso c={r.amountCentavos} />
                  </span>
                </span>
                <span className="muted block">{r.date}{r.flag ? ` · ${r.flag}` : ""}</span>
              </span>
            </label>
            <div className="grid grid-cols-2 gap-2 pl-7">
              <select className="input py-1.5 text-sm" name={`action_${r.i}`} defaultValue={r.action} aria-label="Type">
                {actions.map((a) => <option key={a} value={a}>{ACTION_LABEL[a]}</option>)}
              </select>
              {r.action === "income" ? (
                <select className="input py-1.5 text-sm" name={`incomeKind_${r.i}`} defaultValue={r.incomeKind} aria-label="Income type">
                  {Object.entries(INCOME_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              ) : r.action === "card_payment" && !isCard ? (
                <select className="input py-1.5 text-sm" name={`cardId_${r.i}`} defaultValue={r.cardId ?? ""} aria-label="Which card">
                  <option value="">Which card?</option>
                  {cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              ) : r.action === "card_payment" || r.action === "refund" ? (
                <p className="self-center text-xs text-stone-500">Lowers what the card owes. Not counted as income or spending.</p>
              ) : (
                <select className="input py-1.5 text-sm" name={`category_${r.i}`} defaultValue={r.category} aria-label="Category">
                  {EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              )}
            </div>
          </div>
        ))}
        <div className="sticky bottom-16 grid grid-cols-[1fr_auto] gap-2 bg-stone-50/95 py-3 backdrop-blur">
          <button className="btn">Save ticked lines</button>
          <button formAction={discardImportAction} formNoValidate className="btn-ghost">Discard</button>
        </div>
      </form>
      <p className="muted mt-1">Tip: most lines only need a tick. A line switched to Income is saved with the income type &ldquo;Other&rdquo;.</p>
    </>
  );
}
