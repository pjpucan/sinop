import Link from "next/link";
import { BottomNav } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { APP_NAME } from "@/lib/config";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { family, member } = await requireFamily();
  return (
    <div className="pb-24">
      <header className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 pt-5 pb-3">
        <Link href="/app" className="text-sm font-bold text-brand-700">{APP_NAME}</Link>
        <div className="flex min-w-0 items-center gap-3">
          <p className="truncate text-sm text-stone-500">{family.name} · {member.displayName}</p>
          <Link href="/app/plan" className="shrink-0 rounded-lg px-2 py-1 text-sm font-semibold text-brand-700 ring-1 ring-brand-100">Plan</Link>
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4">{children}</main>
      <BottomNav />
    </div>
  );
}
