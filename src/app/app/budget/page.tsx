import { saveBudgetsAction } from "../../actions";
import { Bar, Flash, PageTitle, Peso } from "@/components/ui";
import { canDecide, requireFamily } from "@/lib/current";
import { budgetStatus, getBudgetLimits } from "@/lib/budgets";
import { EXPENSE_CATEGORIES } from "@/lib/config";
import { monthKey, monthLabel, monthRange, shiftMonth } from "@/lib/money";
import { spentByCategory } from "@/lib/budgets";

const TONE = { ok: "brand", watch: "amber", over: "red", none: "brand" } as const;

export default async function Budget({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { db, family, member } = await requireFamily();
  const period = monthKey();
  const prev = monthRange(shiftMonth(period, -1));
  const [lines, limits, lastMonth] = await Promise.all([
    budgetStatus(db, family.id, period),
    getBudgetLimits(db, family.id),
    spentByCategory(db, family.id, prev.start, prev.end),
  ]);
  const editable = canDecide(member.role);
  const byCat = new Map(lines.map((l) => [l.category, l]));
  const totalLimit = [...limits.values()].reduce((a, b) => a + b, 0);
  const totalSpent = lines.filter((l) => l.limitCentavos).reduce((a, l) => a + l.spentCentavos, 0);

  return (
    <>
      <PageTitle title="Budget" sub={`Monthly limits by category for ${monthLabel(period)}. Leave blank for no limit.`} />
      <Flash error={sp.error} ok={sp.ok} okText="Budget saved." />

      {totalLimit > 0 && (
        <section className="card">
          <div className="flex justify-between text-sm">
            <span className="font-medium">Total budget</span>
            <span><Peso c={totalSpent} /> / <Peso c={totalLimit} /></span>
          </div>
          <div className="mt-2"><Bar pct={(totalSpent / totalLimit) * 100} tone={totalSpent > totalLimit ? "red" : "brand"} /></div>
        </section>
      )}

      <form action={saveBudgetsAction} className="mt-4 space-y-3">
        {EXPENSE_CATEGORIES.map((c) => {
          const line = byCat.get(c);
          const limit = limits.get(c);
          const spent = line?.spentCentavos ?? 0;
          const last = lastMonth.get(c) ?? 0;
          return (
            <div key={c} className="card">
              <div className="flex items-center justify-between gap-3">
                <label className="text-sm font-medium" htmlFor={`limit_${c}`}>{c}</label>
                <input
                  className="input w-32 text-right"
                  id={`limit_${c}`}
                  name={`limit_${c}`}
                  inputMode="decimal"
                  defaultValue={limit ? String(limit / 100) : ""}
                  placeholder={last ? String(Math.round(last / 100)) : "—"}
                  disabled={!editable}
                />
              </div>
              <p className="muted mt-1">
                Spent: <Peso c={spent} />
                {last ? <> · last month: <Peso c={last} /></> : null}
              </p>
              {limit ? <div className="mt-2"><Bar pct={line?.pct ?? 0} tone={TONE[line?.state ?? "ok"]} /></div> : null}
            </div>
          );
        })}
        {editable ? <button className="btn w-full">Save budget</button> : <p className="muted">Only the person managing the household can change the budget.</p>}
      </form>
      <p className="muted mt-3">Tip: the gray number in each box is last month's spending, as a starting point.</p>
    </>
  );
}
