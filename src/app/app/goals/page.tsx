import Link from "next/link";
import { archiveGoalAction, contributeGoalAction, createGoalAction } from "../../actions";
import { Bar, Flash, PageTitle, Peso } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { listGoals, unassignedGoalMoney, type GoalView } from "@/lib/goals";
import { periodStats } from "@/lib/family";
import { monthKey, monthRange, shiftMonth } from "@/lib/money";
import {
  GOAL_GROUPS,
  GOAL_TEMPLATES,
  dateInMonths,
  emergencyTargetPesos,
  findTemplate,
  type GoalGroup,
} from "@/lib/goal-templates";

type SP = Promise<{ error?: string; ok?: string; template?: string }>;

function GoalCard({ g }: { g: GoalView }) {
  return (
    <article className="card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">{g.name}</p>
          <p className="muted">
            <Peso c={g.savedCentavos} /> of <Peso c={g.targetCentavos} />
            {g.targetDate ? ` · by ${g.targetDate}` : ""}
          </p>
        </div>
        <p className="text-lg font-bold text-sky-700">{g.pct}%</p>
      </div>
      <div className="mt-2"><Bar pct={g.pct} tone="sky" /></div>
      {g.monthlyNeededCentavos ? (
        <p className="mt-2 text-sm text-stone-600">To reach it on time: about <span className="font-semibold"><Peso c={g.monthlyNeededCentavos} /></span> a month.</p>
      ) : g.pct >= 100 ? (
        <p className="mt-2 text-sm font-semibold text-brand-700">Goal reached!</p>
      ) : null}
      <form action={contributeGoalAction} className="mt-3 grid grid-cols-[1fr_auto_auto] gap-2">
        <input type="hidden" name="goalId" value={g.id} />
        <input className="input" name="amount" inputMode="decimal" placeholder="Amount" aria-label="Amount" required />
        <button name="direction" value="in" className="btn">Add</button>
        <button name="direction" value="out" className="btn-ghost">Take out</button>
      </form>
      <form action={archiveGoalAction} className="mt-2 text-right">
        <input type="hidden" name="goalId" value={g.id} />
        <input type="hidden" name="archived" value="1" />
        <button className="text-xs text-stone-500 underline">Archive</button>
      </form>
    </article>
  );
}

export default async function Goals({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { db, family } = await requireFamily();

  // Average monthly spending over the last 3 full months, for the emergency fund suggestion.
  const current = monthKey();
  const spends = await Promise.all(
    [1, 2, 3].map(async (i) => {
      const r = monthRange(shiftMonth(current, -i));
      return (await periodStats(db, family.id, r.start, r.end)).spentCentavos;
    }),
  );
  const withData = spends.filter((x) => x > 0);
  const thisMonth = (await periodStats(db, family.id, monthRange(current).start, monthRange(current).end)).spentCentavos;
  const avgSpend = withData.length ? withData.reduce((a, b) => a + b, 0) / withData.length : thisMonth;

  const [goals, free] = await Promise.all([listGoals(db, family.id), unassignedGoalMoney(db, family.id)]);
  const active = goals.filter((g) => !g.archived);
  const archived = goals.filter((g) => g.archived);
  const activeNames = new Set(active.map((g) => g.name.toLowerCase()));

  const tpl = findTemplate(sp.template);
  const tplTarget = tpl ? (tpl.targetPesos ?? emergencyTargetPesos(avgSpend)) : null;

  const groups = Object.keys(GOAL_GROUPS) as GoalGroup[];
  const activeByGroup = groups
    .map((grp) => ({ grp, items: active.filter((g) => g.group === grp) }))
    .filter((x) => x.items.length);
  const ungrouped = active.filter((g) => !g.group || !(g.group in GOAL_GROUPS));

  return (
    <>
      <PageTitle title="Savings goals" sub="Give every peso a job: car upkeep, travel, insurance, health, emergencies and retirement." />
      <Flash error={sp.error} ok={sp.ok} okText="Goal added." />

      <section className="rounded-2xl bg-sky-50 p-4 ring-1 ring-sky-100">
        <p className="text-sm text-sky-900">Savings not yet assigned to a goal</p>
        <p className="text-2xl font-bold text-sky-900"><Peso c={free} /></p>
        <p className="mt-1 text-xs text-sky-800">This comes from the savings bucket of each income. Use Add on a goal to set it aside.</p>
      </section>

      {active.length === 0 && <p className="card muted mt-4">No goals yet. Pick an idea below or create your own.</p>}
      {activeByGroup.map(({ grp, items }) => (
        <div key={grp}>
          <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">{GOAL_GROUPS[grp]}</h2>
          <div className="space-y-3">{items.map((g) => <GoalCard key={g.id} g={g} />)}</div>
        </div>
      ))}
      {ungrouped.length > 0 && (
        <div>
          <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Other goals</h2>
          <div className="space-y-3">{ungrouped.map((g) => <GoalCard key={g.id} g={g} />)}</div>
        </div>
      )}

      <section id="new" className="card mt-6 scroll-mt-4">
        <h2 className="font-semibold">{tpl ? `New goal: ${tpl.name}` : "New goal"}</h2>
        {tpl && <p className="muted mt-1">{tpl.hint}. The amount and date are suggestions; change them to fit your family.</p>}
        <form action={createGoalAction} className="mt-3 space-y-3" key={tpl?.key ?? "custom"}>
          <input type="hidden" name="group" value={tpl?.group ?? ""} />
          <div>
            <label className="label" htmlFor="name">Name</label>
            <input className="input" id="name" name="name" defaultValue={tpl?.name} placeholder="e.g. Car maintenance, Family travel" required />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="target">Target (PHP)</label>
              <input className="input" id="target" name="target" inputMode="decimal" defaultValue={tplTarget ?? undefined} required />
            </div>
            <div>
              <label className="label" htmlFor="targetDate">By when (optional)</label>
              <input className="input" id="targetDate" name="targetDate" type="date" defaultValue={tpl ? dateInMonths(tpl.months) : undefined} />
            </div>
          </div>
          <button className="btn w-full">Create goal</button>
          {tpl && <Link href="/app/goals#new" className="block text-center text-sm text-stone-500 underline">Start from blank instead</Link>}
        </form>
      </section>

      <section className="mt-6">
        <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-stone-500">Ideas to save for</h2>
        <p className="muted mb-3">Tap one to fill in a suggested amount and date.</p>
        <div className="space-y-4">
          {groups.map((grp) => (
            <div key={grp} className="card">
              <p className="text-sm font-semibold">{GOAL_GROUPS[grp]}</p>
              <ul className="mt-2 divide-y divide-stone-100">
                {GOAL_TEMPLATES.filter((t) => t.group === grp).map((t) => {
                  const added = activeNames.has(t.name.toLowerCase());
                  const target = t.targetPesos ?? emergencyTargetPesos(avgSpend);
                  return (
                    <li key={t.key} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{t.name}</p>
                        <p className="text-xs text-stone-500">{t.hint} · ~₱{target.toLocaleString("en-PH")}</p>
                      </div>
                      {added ? (
                        <span className="shrink-0 text-xs font-semibold text-brand-700">Added</span>
                      ) : (
                        <Link href={`/app/goals?template=${t.key}#new`} className="btn-ghost shrink-0 px-3 py-1.5 text-xs">Use</Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {archived.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Archived</h2>
          <ul className="card divide-y divide-stone-100 p-0 text-sm">
            {archived.map((g) => (
              <li key={g.id} className="flex items-center justify-between px-4 py-3 opacity-70">
                <span>{g.name} · <Peso c={g.savedCentavos} /></span>
                <form action={archiveGoalAction}>
                  <input type="hidden" name="goalId" value={g.id} />
                  <input type="hidden" name="archived" value="0" />
                  <button className="text-xs font-semibold underline">Restore</button>
                </form>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
