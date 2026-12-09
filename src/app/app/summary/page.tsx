import { PageTitle } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { getBalances, periodStats } from "@/lib/family";
import { daysAgo } from "@/lib/money";
import { getAi } from "@/ai";

export default async function Summary() {
  const { db, family } = await requireFamily();
  const [stats, balances] = await Promise.all([periodStats(db, family.id, daysAgo(7)), getBalances(db, family.id)]);
  const text = await getAi().weeklySummary({ familyName: family.name, balances, ...stats });
  return (
    <>
      <PageTitle title="Weekly summary" sub="Everyone in the family sees the same summary. No blame, just the plan." />
      <section className="card whitespace-pre-line leading-relaxed">{text}</section>
      <p className="muted mt-3">Once Messenger is connected, this can be sent every Sunday.</p>
    </>
  );
}
