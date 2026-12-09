import Link from "next/link";
import { Bar, MonthNav, PageTitle, Peso } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { buildMonthlyReport } from "@/lib/report";
import { formatPeso, isMonthKey, monthKey, monthLabel } from "@/lib/money";
import { INCOME_KINDS } from "@/lib/config";
import { getAi } from "@/ai";
import { cardStatuses } from "@/lib/accounts";

function change(now: number, before: number) {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return pct;
}

function TrendChart({ trend }: { trend: { period: string; incomeCentavos: number; spentCentavos: number }[] }) {
  const max = Math.max(1, ...trend.flatMap((t) => [t.incomeCentavos, t.spentCentavos]));
  const W = 320, H = 140, pad = 20, group = (W - pad) / trend.length, bw = group / 3;
  return (
    <svg viewBox={`0 0 ${W} ${H + 24}`} className="w-full" role="img" aria-label="Income and spending over the last 6 months">
      <line x1={pad} y1={H} x2={W} y2={H} stroke="#e7e5e4" />
      {trend.map((t, i) => {
        const x = pad + i * group + bw / 2;
        const hi = (t.incomeCentavos / max) * (H - 10);
        const hs = (t.spentCentavos / max) * (H - 10);
        const label = monthLabel(t.period).slice(0, 3);
        return (
          <g key={t.period}>
            <rect x={x} y={H - hi} width={bw} height={hi} rx={2} fill="#1f9d63">
              <title>{`${monthLabel(t.period)} income ${formatPeso(t.incomeCentavos)}`}</title>
            </rect>
            <rect x={x + bw} y={H - hs} width={bw} height={hs} rx={2} fill="#f5b83d">
              <title>{`${monthLabel(t.period)} spent ${formatPeso(t.spentCentavos)}`}</title>
            </rect>
            <text x={x + bw} y={H + 16} textAnchor="middle" fontSize="10" fill="#78716c">{label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export default async function Report({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const period = isMonthKey(sp.month) ? sp.month : monthKey();
  const { db, family } = await requireFamily();
  const [r, cards] = await Promise.all([buildMonthlyReport(db, getAi(), family.id, period), cardStatuses(db, family.id)]);
  const spendChange = change(r.spentCentavos, r.prev.spentCentavos);
  const incomeChange = change(r.incomeCentavos, r.prev.incomeCentavos);
  const paidBills = r.bills.filter((b) => b.status === "paid").length;

  return (
    <>
      <PageTitle title="Monthly report" sub="Where the money went, and what to improve." />
      <MonthNav base="/app/report" month={period} label={r.label} />

      <section className="grid grid-cols-2 gap-3">
        <div className="card">
          <p className="muted">Income</p>
          <p className="text-xl font-bold text-brand-700"><Peso c={r.incomeCentavos} /></p>
          {incomeChange !== null && <p className="text-xs text-stone-500">{incomeChange >= 0 ? "+" : ""}{incomeChange}% vs last month</p>}
        </div>
        <div className="card">
          <p className="muted">Spent</p>
          <p className="text-xl font-bold"><Peso c={r.spentCentavos} /></p>
          {spendChange !== null && <p className={`text-xs ${spendChange > 0 ? "text-amber-700" : "text-brand-700"}`}>{spendChange >= 0 ? "+" : ""}{spendChange}% vs last month</p>}
        </div>
        <div className="card">
          <p className="muted">Kept</p>
          <p className={`text-xl font-bold ${r.netCentavos < 0 ? "text-red-600" : ""}`}><Peso c={r.netCentavos} /></p>
        </div>
        <div className="card">
          <p className="muted">Savings rate</p>
          <p className="text-xl font-bold">{r.savingsRatePct === null ? "—" : `${r.savingsRatePct}%`}</p>
        </div>
      </section>

      {r.insights.length > 0 && (
        <section className="card mt-4 bg-brand-50 ring-brand-100">
          <h2 className="font-semibold text-brand-700">What we noticed</h2>
          <ul className="mt-2 space-y-1.5 text-sm">
            {r.insights.map((t) => <li key={t}>• {t}</li>)}
          </ul>
        </section>
      )}

      <section className="card mt-4">
        <h2 className="font-semibold">Income and spending, 6 months</h2>
        <div className="mt-2 flex gap-4 text-xs text-stone-600">
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-brand-500" />Income</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-sun-400" />Spent</span>
        </div>
        <TrendChart trend={r.trend} />
      </section>

      {r.incomeByKind.length > 1 && (
        <section className="card mt-4">
          <h2 className="font-semibold">Income sources</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {r.incomeByKind.map((k) => (
              <li key={k.kind} className="flex justify-between"><span>{INCOME_KINDS[k.kind as keyof typeof INCOME_KINDS] ?? k.kind}</span><Peso c={k.amountCentavos} /></li>
            ))}
          </ul>
        </section>
      )}

      <section className="card mt-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Spending by category</h2>
          <Link href="/app/budget" className="text-sm font-semibold text-brand-700">Budget →</Link>
        </div>
        {r.categories.length === 0 && <p className="muted mt-2">No spending this month.</p>}
        <ul className="mt-3 space-y-3">
          {r.categories.map((c) => {
            const over = c.limitCentavos !== null && c.spentCentavos > c.limitCentavos;
            const pct = c.limitCentavos ? (c.spentCentavos / c.limitCentavos) * 100 : c.sharePct;
            return (
              <li key={c.category}>
                <div className="flex justify-between gap-2 text-sm">
                  <span className="font-medium">{c.category}</span>
                  <span className={over ? "font-semibold text-red-700" : ""}>
                    <Peso c={c.spentCentavos} />{c.limitCentavos ? <> / <Peso c={c.limitCentavos} /></> : null}
                  </span>
                </div>
                <div className="mt-1"><Bar pct={pct} tone={over ? "red" : c.limitCentavos ? "brand" : "amber"} /></div>
                <p className="mt-0.5 text-xs text-stone-500">
                  {c.sharePct}% of spending{c.prevSpentCentavos ? ` · last month ${formatPeso(c.prevSpentCentavos)}` : ""}
                </p>
              </li>
            );
          })}
        </ul>
      </section>

      {r.bills.length > 0 && (
        <section className="card mt-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Bills ({paidBills} of {r.bills.length} paid)</h2>
            <Link href={`/app/bills?month=${period}`} className="text-sm font-semibold text-brand-700">Bills →</Link>
          </div>
          <ul className="mt-2 divide-y divide-stone-100 text-sm">
            {r.bills.map((b) => (
              <li key={b.bill.id} className="flex justify-between py-2">
                <span>{b.bill.name} <span className="text-stone-500">· day {b.dueDay}</span></span>
                <span className={b.status === "paid" ? "text-brand-700" : b.status === "overdue" ? "font-semibold text-red-700" : "text-stone-500"}>
                  {b.status === "paid" ? formatPeso(b.paidCentavos ?? 0) : b.status === "overdue" ? "Overdue" : "Unpaid"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.goals.length > 0 && (
        <section className="card mt-4">
          <h2 className="font-semibold">Goals</h2>
          <ul className="mt-3 space-y-3">
            {r.goals.map((g) => (
              <li key={g.id}>
                <div className="flex justify-between text-sm">
                  <span className="font-medium">{g.name}</span>
                  <span><Peso c={g.savedCentavos} /> / <Peso c={g.targetCentavos} /></span>
                </div>
                <div className="mt-1"><Bar pct={g.pct} tone="sky" /></div>
                <p className="mt-0.5 text-xs text-stone-500">{g.addedThisMonthCentavos ? `+${formatPeso(g.addedThisMonthCentavos)} this month` : "Nothing added this month"}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.topExpenses.length > 0 && (
        <section className="card mt-4">
          <h2 className="font-semibold">Biggest expenses</h2>
          <ul className="mt-2 divide-y divide-stone-100 text-sm">
            {r.topExpenses.map((e, i) => (
              <li key={i} className="flex justify-between gap-3 py-2">
                <span className="truncate">{e.note ? `${e.note} · ` : ""}{e.category}</span>
                <Peso c={e.amountCentavos} className="shrink-0 font-semibold" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {cards.length > 0 && (
        <section className="card mt-4">
          <h2 className="font-semibold">Credit cards (owed now)</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {cards.map((c) => (
              <li key={c.account.id} className="flex justify-between">
                <span>{c.account.name}{c.utilizationPct !== null ? <span className="text-stone-500"> · {c.utilizationPct}% of limit</span> : null}</span>
                <Peso c={c.owedCentavos} />
              </li>
            ))}
          </ul>
          <p className="muted mt-1">Card purchases are in the spending above. Card payments are transfers and aren&apos;t counted again.</p>
        </section>
      )}

      <section className="card mt-4">
        <h2 className="font-semibold">Left in each bucket</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {r.buckets.map((b) => <li key={b.id} className="flex justify-between"><span>{b.name}</span><Peso c={b.balanceCentavos} /></li>)}
        </ul>
      </section>

      <a href={`/app/report/export?month=${period}`} className="btn-ghost mt-4 w-full">Download CSV (Excel / Sheets)</a>
    </>
  );
}
