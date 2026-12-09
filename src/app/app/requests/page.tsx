import { createRequestAction, decideRequestAction } from "../../actions";
import { Flash, PageTitle, Peso, dateLabel } from "@/components/ui";
import { canDecide, requireFamily } from "@/lib/current";
import { listRequests, parseAdvice } from "@/lib/family";
import { BUCKET_LABEL, REQUEST_CATEGORIES } from "@/lib/config";

const VERDICT = {
  fits: { label: "Fits the plan", cls: "bg-brand-50 text-brand-700 ring-brand-100" },
  tight: { label: "Tight", cls: "bg-amber-50 text-amber-800 ring-amber-200" },
  over: { label: "Over the plan", cls: "bg-red-50 text-red-700 ring-red-200" },
} as const;

export default async function Requests({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { db, family, member } = await requireFamily();
  const reqs = await listRequests(db, family.id, 40);
  const decider = canDecide(member.role);
  const pending = reqs.filter((r) => r.q.status === "pending");
  const done = reqs.filter((r) => r.q.status !== "pending");

  return (
    <>
      <PageTitle title="Requests" sub="Ask for extra money with a reason. Each request is checked against the plan first, so it's fair for everyone." />
      <Flash error={sp.error} ok={sp.ok} okText="Request sent. It will show up for whoever approves money." />

      <section className="card">
        <h2 className="font-semibold">New request</h2>
        <form action={createRequestAction} className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="amount">Amount (PHP)</label>
              <input className="input" id="amount" name="amount" inputMode="decimal" required />
            </div>
            <div>
              <label className="label" htmlFor="category">For</label>
              <select className="input" id="category" name="category">
                {REQUEST_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="reason">Reason</label>
            <textarea className="input min-h-20" id="reason" name="reason" placeholder="e.g. Mom's check-up and medicine on Friday" required />
          </div>
          <button className="btn w-full">Send request</button>
        </form>
      </section>

      <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Waiting ({pending.length})</h2>
      <div className="space-y-3">
        {pending.length === 0 && <p className="muted card">No requests waiting.</p>}
        {pending.map(({ q, requesterName }) => {
          const advice = parseAdvice(q.aiAdvice);
          return (
            <article key={q.id} className="card">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-bold"><Peso c={q.amountCentavos} /></p>
                  <p className="text-sm font-medium">{q.category}</p>
                  <p className="muted">{requesterName ?? "Family member"} · {dateLabel(q.createdAt)}</p>
                </div>
                {advice && <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${VERDICT[advice.verdict].cls}`}>{VERDICT[advice.verdict].label}</span>}
              </div>
              <p className="mt-2 text-sm">&ldquo;{q.reason}&rdquo;</p>
              {advice && (
                <div className="mt-3 rounded-xl bg-stone-50 p-3 text-sm">
                  <p className="font-medium">What the plan says</p>
                  <p className="mt-0.5">{advice.message}</p>
                  {advice.warnings.length > 0 && (
                    <ul className="mt-2 space-y-1 text-amber-800">
                      {advice.warnings.map((w) => <li key={w}>⚠ {w}</li>)}
                    </ul>
                  )}
                </div>
              )}
              {decider ? (
                <form action={decideRequestAction} className="mt-3 space-y-2">
                  <input type="hidden" name="requestId" value={q.id} />
                  <div className="grid grid-cols-2 gap-2">
                    <select className="input" name="bucketKind" defaultValue={advice?.suggestedBucket ?? "needs"} aria-label="Pay from">
                      {Object.entries(BUCKET_LABEL).map(([k, v]) => <option key={k} value={k}>From: {v}</option>)}
                    </select>
                    <input className="input" name="note" placeholder="Message (optional)" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button name="decision" value="approve" className="btn">Approve</button>
                    <button name="decision" value="decline" className="btn-danger">Not now</button>
                  </div>
                </form>
              ) : (
                <p className="muted mt-3">Waiting for an answer.</p>
              )}
            </article>
          );
        })}
      </div>

      {done.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Decided</h2>
          <ul className="card divide-y divide-stone-100 p-0">
            {done.map(({ q, requesterName }) => (
              <li key={q.id} className="px-4 py-3 text-sm">
                <div className="flex justify-between gap-3">
                  <p className="font-medium">{q.category} · {requesterName ?? "Family member"}</p>
                  <p className="font-semibold"><Peso c={q.amountCentavos} /></p>
                </div>
                <p className="muted">
                  {q.status === "approved" ? "Approved" : "Not now"}
                  {q.decidedAt ? ` · ${dateLabel(q.decidedAt)}` : ""}
                  {q.decisionNote ? ` · "${q.decisionNote}"` : ""}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
