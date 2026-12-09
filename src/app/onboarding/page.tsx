import { redirect } from "next/navigation";
import { createFamilyAction, joinFamilyAction, logoutAction } from "../actions";
import { Flash } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/db";
import { getMembership } from "@/lib/family";

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await requireUser();
  if (await getMembership(await getDb(), user.id)) redirect("/app");
  const { error } = await searchParams;
  return (
    <main className="mx-auto max-w-xl px-6 py-10">
      <h1 className="text-2xl font-bold">Hi {user.name}! Let&apos;s get started.</h1>
      <p className="muted mt-1">Create a family plan, or join one with an invite code from a family member.</p>
      <div className="mt-6"><Flash error={error} /></div>

      <section className="card mt-2">
        <h2 className="text-lg font-semibold">Create a family plan</h2>
        <form action={createFamilyAction} className="mt-4 space-y-4">
          <div>
            <label className="label" htmlFor="familyName">Family name</label>
            <input className="input" id="familyName" name="familyName" placeholder="e.g. Santos family" required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="displayName">Your display name</label>
              <input className="input" id="displayName" name="displayName" defaultValue={user.name} />
            </div>
            <div>
              <label className="label" htmlFor="relation">Relation</label>
              <input className="input" id="relation" name="relation" placeholder="e.g. Dad, Mom, Kuya" />
            </div>
          </div>
          <fieldset>
            <legend className="label">Your role</legend>
            <div className="flex flex-col gap-2 text-sm">
              <label className="flex items-center gap-2"><input type="radio" name="role" value="manager" defaultChecked /> I manage the household money</label>
              <label className="flex items-center gap-2"><input type="radio" name="role" value="sender" /> I send money home from abroad or another city</label>
            </div>
          </fieldset>
          <div>
            <label className="label" htmlFor="senderCurrency">Sender&apos;s currency (optional)</label>
            <input className="input uppercase" id="senderCurrency" name="senderCurrency" maxLength={3} placeholder="Only if someone sends money from abroad, e.g. AED" />
          </div>
          <button className="btn w-full">Create plan</button>
        </form>
      </section>

      <section className="card mt-6">
        <h2 className="text-lg font-semibold">Join a family plan</h2>
        <form action={joinFamilyAction} className="mt-4 space-y-4">
          <div>
            <label className="label" htmlFor="inviteCode">Invite code</label>
            <input className="input uppercase tracking-widest" id="inviteCode" name="inviteCode" placeholder="ABC123" required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="jdisplayName">Your display name</label>
              <input className="input" id="jdisplayName" name="displayName" defaultValue={user.name} />
            </div>
            <div>
              <label className="label" htmlFor="jrelation">Relation</label>
              <input className="input" id="jrelation" name="relation" placeholder="e.g. Mom" />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="role" value="sender" /> I send money home too</label>
          <button className="btn-ghost w-full">Join</button>
        </form>
      </section>

      <form action={logoutAction} className="mt-8 text-center"><button className="muted underline">Log out</button></form>
    </main>
  );
}
