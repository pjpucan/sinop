import { saveReminderPrefsAction, sendTestReminderAction } from "../../actions";
import { Flash, PageTitle } from "@/components/ui";
import { PushSetup } from "@/components/push-setup";
import { requireFamily } from "@/lib/current";
import { describe, dueItems, getPrefs, REMINDER_LEAD_DAYS } from "@/lib/reminders";
import { emailConfigured, vapidPublicKey } from "@/lib/notify";

type SP = Promise<{ ok?: string; test?: string; error?: string }>;

export default async function Reminders({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { db, family, member, user } = await requireFamily();
  const [prefs, today] = await Promise.all([getPrefs(db, member), dueItems(db, family.id)]);

  return (
    <>
      <PageTitle title="Reminders" sub="Get a heads-up before bills and credit cards are due." />
      <Flash error={sp.error} ok={sp.ok ?? sp.test} okText={sp.test ? `Test sent: ${sp.test}.` : "Reminder settings saved."} />

      <section className="card">
        <h2 className="font-semibold">When you&apos;ll be reminded</h2>
        <ol className="mt-2 space-y-1 text-sm text-stone-700">
          <li>1. <b>{REMINDER_LEAD_DAYS} days before</b> each bill or card is due</li>
          <li>2. <b>On the due date</b>, if it isn&apos;t marked paid</li>
          <li>3. <b>The day after</b>, if a bill is still unpaid</li>
        </ol>
        <p className="muted mt-2">Reminders go out once a day, in the morning. Marking a bill paid stops the rest.</p>
      </section>

      <section className="card mt-4">
        <h2 className="font-semibold">Push notifications</h2>
        <p className="muted mt-1 mb-3">Alerts on your phone&apos;s lock screen, even when the app is closed. Turn this on on each phone that should get reminders.</p>
        <PushSetup vapidKey={vapidPublicKey()} />
      </section>

      <form action={saveReminderPrefsAction} className="card mt-4 space-y-3">
        <h2 className="font-semibold">What to send you</h2>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Push notifications</span>
          <input type="checkbox" name="pushEnabled" defaultChecked={prefs.pushEnabled} className="h-5 w-5" />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Email to <b>{user.email}</b></span>
          <input type="checkbox" name="emailEnabled" defaultChecked={prefs.emailEnabled} className="h-5 w-5" />
        </label>
        <hr className="border-stone-100" />
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Bills (electricity, water, internet, tuition…)</span>
          <input type="checkbox" name="billReminders" defaultChecked={prefs.billReminders} className="h-5 w-5" />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Credit card due dates</span>
          <input type="checkbox" name="cardReminders" defaultChecked={prefs.cardReminders} className="h-5 w-5" />
        </label>
        <button className="btn w-full">Save</button>
        {!emailConfigured() && <p className="muted">Email sending isn&apos;t set up on the server yet (SMTP_URL missing; see README).</p>}
      </form>

      <form action={sendTestReminderAction} className="mt-4">
        <button className="btn-ghost w-full">Send me a test reminder</button>
      </form>

      <section className="card mt-4">
        <h2 className="font-semibold">Coming up now</h2>
        {today.length === 0 ? (
          <p className="muted mt-1">Nothing due in the next {REMINDER_LEAD_DAYS} days.</p>
        ) : (
          <ul className="mt-2 space-y-1.5 text-sm">
            {today.map((i) => (
              <li key={i.key} className={i.stage === "overdue" ? "text-red-700" : i.stage === "due" ? "font-semibold" : ""}>• {describe(i)}</li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
