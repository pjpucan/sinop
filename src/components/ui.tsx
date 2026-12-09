import Link from "next/link";
import { formatPeso } from "@/lib/money";

export function Flash({ error, ok, okText = "Saved!" }: { error?: string; ok?: string; okText?: string }) {
  if (error) return <p className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-200">{error}</p>;
  if (ok) return <p className="mb-4 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-700 ring-1 ring-brand-100">{okText}</p>;
  return null;
}

export function Peso({ c, className = "" }: { c: number; className?: string }) {
  return <span className={`tabular-nums ${className}`}>{formatPeso(c)}</span>;
}

export function PageTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="mb-4">
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      {sub && <p className="muted mt-1">{sub}</p>}
    </div>
  );
}

export function BucketBar({ name, balance, target, kind }: { name: string; balance: number; target: number | null; kind: string }) {
  const color = kind === "emergency" ? "bg-sun-400" : kind === "goal" ? "bg-sky-500" : "bg-brand-500";
  const pct = target ? Math.max(0, Math.min(100, Math.round((balance / target) * 100))) : null;
  return (
    <div className="card">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-stone-600">{name}</p>
        {pct !== null && <p className="text-xs text-stone-500">{pct}% of target</p>}
      </div>
      <p className={`mt-1 text-2xl font-bold ${balance < 0 ? "text-red-600" : ""}`}>
        <Peso c={balance} />
      </p>
      {target ? (
        <div className="mt-2 h-2 rounded-full bg-stone-100">
          <div className={`h-2 rounded-full ${color}`} style={{ width: `${pct}%` }} />
        </div>
      ) : (
        <div className={`mt-2 h-1 w-10 rounded-full ${color}`} />
      )}
      {target ? <p className="muted mt-1">Target: <Peso c={target} /></p> : null}
    </div>
  );
}

export function BottomNav() {
  const nav = [
    { href: "/app", label: "Home" },
    { href: "/app/income", label: "Income" },
    { href: "/app/expenses", label: "Expenses" },
    { href: "/app/bills", label: "Bills" },
    { href: "/app/report", label: "Report" },
  ];
  return (
    <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-stone-200 bg-white/95 backdrop-blur">
      <ul className="mx-auto flex max-w-xl justify-between px-2">
        {nav.map((n) => (
          <li key={n.href} className="flex-1">
            <Link href={n.href} className="block py-3 text-center text-xs font-semibold text-stone-600 hover:text-brand-700">
              {n.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Bar({ pct, tone = "brand" }: { pct: number; tone?: "brand" | "amber" | "red" | "sky" }) {
  const color = { brand: "bg-brand-500", amber: "bg-amber-400", red: "bg-red-500", sky: "bg-sky-500" }[tone];
  return (
    <div className="h-2 rounded-full bg-stone-100">
      <div className={`h-2 rounded-full ${color}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

export function MonthNav({ base, month, label }: { base: string; month: string; label: string }) {
  const [y, m] = month.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1));
  const next = new Date(Date.UTC(y, m, 1));
  const k = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return (
    <div className="mb-4 flex items-center justify-between rounded-xl bg-white px-2 py-1 ring-1 ring-stone-200">
      <Link href={`${base}?month=${k(prev)}`} className="px-3 py-2 text-lg text-stone-500 hover:text-brand-700" aria-label="Previous month">‹</Link>
      <p className="font-semibold">{label}</p>
      <Link href={`${base}?month=${k(next)}`} className="px-3 py-2 text-lg text-stone-500 hover:text-brand-700" aria-label="Next month">›</Link>
    </div>
  );
}

export function dateLabel(d: Date) {
  return new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" }).format(d);
}
