// Money helpers. Amounts are integer centavos everywhere except at the edges (forms, display).

export function pesosToCentavos(input: string | number): number | null {
  const raw = typeof input === "number" ? String(input) : input;
  const cleaned = raw.replace(/[₱,\s]/g, "").replace(/^php/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const centavos = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return Number.isSafeInteger(centavos) ? centavos : null;
}

export function formatPeso(centavos: number): string {
  const sign = centavos < 0 ? "-" : "";
  const abs = Math.abs(centavos);
  const pesos = Math.floor(abs / 100);
  const cents = abs % 100;
  const withCommas = pesos.toLocaleString("en-PH");
  return `${sign}₱${withCommas}${cents ? "." + String(cents).padStart(2, "0") : ""}`;
}

export interface SplitTarget {
  id: string;
  splitPct: number;
}

/**
 * Splits an amount across buckets by percentage. Rounding leftovers go to the
 * first bucket so the parts always add up exactly to the total.
 */
export function splitAmount(totalCentavos: number, targets: SplitTarget[]): { id: string; amount: number }[] {
  if (targets.length === 0) return [];
  const pctSum = targets.reduce((s, t) => s + t.splitPct, 0);
  if (pctSum <= 0) return targets.map((t, i) => ({ id: t.id, amount: i === 0 ? totalCentavos : 0 }));
  const parts = targets.map((t) => ({ id: t.id, amount: Math.floor((totalCentavos * t.splitPct) / pctSum) }));
  const assigned = parts.reduce((s, p) => s + p.amount, 0);
  parts[0].amount += totalCentavos - assigned;
  return parts;
}

export function validateSplit(pcts: number[]): string | null {
  if (pcts.some((p) => !Number.isInteger(p) || p < 0 || p > 100)) return "Each share must be a whole number from 0 to 100.";
  const sum = pcts.reduce((a, b) => a + b, 0);
  if (sum !== 100) return `Shares must add up to 100% (now ${sum}%).`;
  return null;
}

export function startOfMonth(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function daysAgo(n: number, from = new Date()): Date {
  const d = new Date(from);
  d.setDate(d.getDate() - n);
  return d;
}

// ---- Months, in Philippine time (UTC+8, no daylight saving) ----

const PH_OFFSET_MS = 8 * 3600 * 1000;

/** "YYYY-MM" for the Philippine calendar month containing d. */
export function monthKey(d = new Date()): string {
  const ph = new Date(d.getTime() + PH_OFFSET_MS);
  return `${ph.getUTCFullYear()}-${String(ph.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function isMonthKey(s: string | undefined | null): s is string {
  return !!s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

function parseKey(key: string): [number, number] {
  const [y, m] = key.split("-").map(Number);
  return [y, m];
}

/** [start, end) instants of a Philippine calendar month. */
export function monthRange(key: string): { start: Date; end: Date } {
  const [y, m] = parseKey(key);
  return {
    start: new Date(Date.UTC(y, m - 1, 1) - PH_OFFSET_MS),
    end: new Date(Date.UTC(y, m, 1) - PH_OFFSET_MS),
  };
}

export function shiftMonth(key: string, n: number): string {
  const [y, m] = parseKey(key);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthsBetween(from: string, to: string): number {
  const [y1, m1] = parseKey(from);
  const [y2, m2] = parseKey(to);
  return (y2 - y1) * 12 + (m2 - m1);
}

export function daysInMonth(key: string): number {
  const [y, m] = parseKey(key);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** "YYYY-MM-DD" for the Philippine calendar day containing d, for <input type="date">. */
export function phDateInput(d = new Date()): string {
  return new Date(d.getTime() + PH_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Turns a "YYYY-MM-DD" from a date input into an instant (noon, Philippine time).
 * Returns `keep` when the day is unchanged, so an entry keeps its exact time.
 * Returns null for a malformed date or one after today.
 */
export function phDateFromInput(value: string, keep: Date = new Date(), now: Date = new Date()): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  if (value === phDateInput(keep)) return keep;
  const [y, m, day] = value.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1, day, 12) - PH_OFFSET_MS);
  if (isNaN(d.getTime()) || phDateInput(d) !== value) return null;
  if (value > phDateInput(now)) return null;
  return d;
}

/** Day of month (1-31) in Philippine time. */
export function phDayOfMonth(d = new Date()): number {
  return new Date(d.getTime() + PH_OFFSET_MS).getUTCDate();
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function monthLabel(key: string): string {
  const [y, m] = parseKey(key);
  return `${MONTHS[m - 1]} ${y}`;
}
