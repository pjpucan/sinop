import { logoutAction, messengerCodeAction, updatePlanAction } from "../../actions";
import { Flash, PageTitle } from "@/components/ui";
import { canDecide, requireFamily } from "@/lib/current";
import { getBalances, getMembers } from "@/lib/family";
import { ROLE_LABEL } from "@/lib/config";

export default async function Plan({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; linkCode?: string }> }) {
  const sp = await searchParams;
  const { db, family, member } = await requireFamily();
  const [balances, members] = await Promise.all([getBalances(db, family.id), getMembers(db, family.id)]);
  const editable = canDecide(member.role);

  return (
    <>
      <PageTitle title="Family plan" sub="How each income is split, and who's in the family." />
      <Flash error={sp.error} ok={sp.ok} okText="Plan updated. It applies to the next income you record." />

      <section className="card">
        <h2 className="font-semibold">How income is split</h2>
        <p className="muted mt-1">Shares must add up to 100%. Past income keeps its original split.</p>
        <form action={updatePlanAction} className="mt-3 space-y-4">
          {balances.map((b) => (
            <div key={b.id} className="rounded-xl bg-stone-50 p-3">
              <input className="input mb-2 font-medium" name={`name_${b.id}`} defaultValue={b.name} disabled={!editable} aria-label="Bucket name" />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="label" htmlFor={`split_${b.id}`}>Share (%)</label>
                  <input className="input" id={`split_${b.id}`} name={`split_${b.id}`} type="number" min={0} max={100} defaultValue={b.splitPct} disabled={!editable} />
                </div>
                <div>
                  <label className="label" htmlFor={`target_${b.id}`}>Target (PHP)</label>
                  <input className="input" id={`target_${b.id}`} name={`target_${b.id}`} inputMode="decimal" defaultValue={b.targetCentavos ? String(b.targetCentavos / 100) : ""} placeholder={b.kind === "needs" ? "—" : "e.g. 50000"} disabled={!editable} />
                </div>
              </div>
            </div>
          ))}
          {editable ? <button className="btn w-full">Save plan</button> : <p className="muted">Only the person sending money or managing the household can change this.</p>}
        </form>
      </section>

      <section className="card mt-4">
        <h2 className="font-semibold">Family members</h2>
        <ul className="mt-2 divide-y divide-stone-100 text-sm">
          {members.map((m) => (
            <li key={m.id} className="flex justify-between py-2">
              <span>{m.displayName}{m.relation ? ` (${m.relation})` : ""}</span>
              <span className="muted">{ROLE_LABEL[m.role]}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 rounded-xl bg-brand-50 p-3 text-sm">
          <p>Invite your family with this code:</p>
          <p className="mt-1 text-2xl font-bold tracking-[0.3em] text-brand-700">{family.inviteCode}</p>
        </div>
      </section>

      <a href="/app/reminders" className="card mt-4 flex items-center justify-between">
        <span>
          <span className="block font-semibold">Reminders</span>
          <span className="muted">Push notifications and email 5 days before bills are due</span>
        </span>
        <span className="text-brand-700">→</span>
      </a>

      <section className="card mt-4">
        <h2 className="font-semibold">Connect Messenger</h2>
        <p className="muted mt-1">Log expenses from a chat, no app needed.</p>
        {sp.linkCode ? (
          <p className="mt-3 text-sm">Message the page: <span className="font-mono font-bold">LINK {sp.linkCode}</span> (valid for 30 minutes)</p>
        ) : (
          <form action={messengerCodeAction} className="mt-3"><button className="btn-ghost w-full">Get a link code</button></form>
        )}
      </section>

      <form action={logoutAction} className="mt-6 text-center"><button className="muted underline">Log out</button></form>
    </>
  );
}
