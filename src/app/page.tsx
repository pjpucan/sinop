import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUserId } from "@/lib/auth";
import { APP_DESCRIPTION, APP_NAME, APP_TAGLINE } from "@/lib/config";

export default async function Landing() {
  if (await getSessionUserId()) redirect("/app");
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-6 py-12">
      <p className="text-sm font-semibold uppercase tracking-wide text-brand-600">{APP_NAME}</p>
      <h1 className="mt-2 text-4xl font-bold leading-tight tracking-tight">{APP_TAGLINE}</h1>
      <p className="mt-4 text-lg text-stone-600">{APP_DESCRIPTION}</p>
      <p className="mt-2 text-sm text-stone-500">
        <i>Sinop</i> comes from <i>masinop</i>: careful, thrifty and orderly with what you have.
      </p>
      <ul className="mt-8 space-y-3 text-stone-700">
        <li>• Salary, business income or remittances, split automatically into needs, emergency fund and savings.</li>
        <li>• Budgets by category, bill reminders, and savings goals.</li>
        <li>• Family members ask for extra money with a reason, checked against the plan first.</li>
        <li>• Import bank and credit card statements, and get reminders 5 days before bills are due.</li>
        <li>• A monthly report that explains where the money went, plus CSV for Excel.</li>
      </ul>
      <div className="mt-10 flex gap-3">
        <Link href="/signup" className="btn">Create an account</Link>
        <Link href="/login" className="btn-ghost">Log in</Link>
      </div>
    </main>
  );
}
