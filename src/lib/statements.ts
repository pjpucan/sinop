// Turns bank, e-wallet and credit card statements (CSV text or PDF text lines) into transactions.
// Pure functions: no database, no network. Formats differ by bank, so parsing is heuristic and
// every import goes through a review screen before anything is saved.

export interface StatementLine {
  date: string; // YYYY-MM-DD
  description: string;
  amountCentavos: number; // always positive
  direction: "in" | "out"; // money into or out of the account (for cards: "in" = payment/credit)
}

export type StatementKind = "bank" | "card";

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MON = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

function fullYear(y: number): number {
  return y < 100 ? 2000 + y : y;
}

/**
 * Parses common Philippine statement date formats. Month/day order defaults to MM/DD
 * (used by most PH banks) unless the first number can't be a month.
 * `context` supplies the year for dates without one; a month after the statement month
 * is taken as the previous year (December charges on a January statement).
 */
export function parseDate(token: string, context?: { year: number; month?: number }): string | null {
  const t = token.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ");
  const yearFor = (m: number) => {
    if (!context) return new Date().getFullYear();
    return context.month && m > context.month ? context.year - 1 : context.year;
  };
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/))) return validDate(+m[1], +m[2], +m[3]);
  if ((m = t.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/))) {
    let a = +m[1], b = +m[2];
    if (a > 12 && b <= 12) [a, b] = [b, a]; // DD/MM
    const y = m[3] ? fullYear(+m[3]) : yearFor(a);
    return validDate(y, a, b);
  }
  if ((m = t.match(new RegExp(`^(${MON})[ -](\\d{1,2})(?:[ -](\\d{2,4}))?$`)))) {
    const mo = MONTHS[m[1].replace(".", "").slice(0, 3)];
    const y = m[3] ? fullYear(+m[3]) : yearFor(mo);
    return validDate(y, mo, +m[2]);
  }
  if ((m = t.match(new RegExp(`^(\\d{1,2})[ -](${MON})(?:[ -](\\d{2,4}))?$`)))) {
    const mo = MONTHS[m[2].replace(".", "").slice(0, 3)];
    const y = m[3] ? fullYear(+m[3]) : yearFor(mo);
    return validDate(y, mo, +m[1]);
  }
  return null;
}

/** "1,234.56", "(1,234.56)", "-1,234.56", "1,234.56 CR", "PHP 1,234.56" -> signed centavos. */
export function parseAmount(token: string): number | null {
  let t = token.trim().toUpperCase().replace(/PHP|₱/g, "").trim();
  let negative = false;
  if (/^\(.*\)$/.test(t)) {
    negative = true;
    t = t.slice(1, -1);
  }
  if (/\s?(CR|-)$/.test(t)) {
    negative = true;
    t = t.replace(/\s?(CR|-)$/, "");
  }
  t = t.replace(/\s?DR$/, "");
  if (t.startsWith("-")) {
    negative = !negative;
    t = t.slice(1);
  }
  if (t.startsWith("+")) t = t.slice(1);
  t = t.replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  const c = Number(w) * 100 + Number(f.padEnd(2, "0"));
  return negative ? -c : c;
}

// ---------- CSV ----------

export function splitCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const COL = {
  date: /^(transaction |trans\.? |txn |posting |post |value )?date$|^date posted$/i,
  description: /description|details|particulars|merchant|narrative|remarks|transaction$/i,
  debit: /^(debit|debits|withdrawal|withdrawals|money out|amount debited|charges?)( amount)?$/i,
  credit: /^(credit|credits|deposit|deposits|money in|amount credited|payments?)( amount)?$/i,
  amount: /^(transaction )?amount( \(php\))?$|^amount php$/i,
};

export function parseCsvStatement(text: string, kind: StatementKind, context?: { year: number; month?: number }): StatementLine[] {
  const rows = splitCsv(text);
  const headerIdx = rows.findIndex((r) => r.some((c) => COL.date.test(c.trim())) && r.some((c) => COL.description.test(c.trim())));
  if (headerIdx < 0) throw new Error("Couldn't find the column headers (Date, Description, Amount or Debit/Credit) in this CSV.");
  const header = rows[headerIdx].map((c) => c.trim());
  const find = (re: RegExp) => header.findIndex((h) => re.test(h));
  const iDate = find(COL.date);
  const iDesc = header.findIndex((h, i) => i !== iDate && COL.description.test(h));
  const iDebit = find(COL.debit);
  const iCredit = find(COL.credit);
  const iAmount = find(COL.amount);
  if (iAmount < 0 && iDebit < 0 && iCredit < 0) throw new Error("Couldn't find an Amount or Debit/Credit column in this CSV.");

  const out: StatementLine[] = [];
  for (const r of rows.slice(headerIdx + 1)) {
    const date = parseDate(r[iDate] ?? "", context);
    if (!date) continue;
    const description = (r[iDesc] ?? "").replace(/\s+/g, " ").trim();
    if (iDebit >= 0 || iCredit >= 0) {
      const d = iDebit >= 0 ? parseAmount(r[iDebit] ?? "") : null;
      const c = iCredit >= 0 ? parseAmount(r[iCredit] ?? "") : null;
      if (d && d !== 0) out.push({ date, description, amountCentavos: Math.abs(d), direction: "out" });
      else if (c && c !== 0) out.push({ date, description, amountCentavos: Math.abs(c), direction: "in" });
    } else {
      const a = parseAmount(r[iAmount] ?? "");
      if (!a) continue;
      // Bank exports: negative = money out. Card exports: positive = charge, negative = payment/credit.
      const direction = kind === "card" ? (a > 0 ? "out" : "in") : a < 0 ? "out" : "in";
      out.push({ date, description, amountCentavos: Math.abs(a), direction });
    }
  }
  return out;
}

// ---------- PDF text ----------

const DATE_TOKEN = `(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?|${MON} \\d{1,2}(?:,? \\d{4})?|\\d{1,2}[ -]${MON}(?:[ -]\\d{2,4})?)`;
const LINE_RE = new RegExp(`^(${DATE_TOKEN})\\s+(?:(${DATE_TOKEN})\\s+)?(.+)$`, "i");
const AMOUNT_RE = /(?:^|\s)(\(?-?(?:PHP\s?|₱\s?)?\d{1,3}(?:,\d{3})*\.\d{2}\)?(?:\s?(?:CR|DR))?-?)(?=\s|$)/gi;
const SKIP_RE = /previous balance|balance forward|beginning balance|opening balance|ending balance|closing balance|total|minimum (amount )?due|statement balance|credit limit|available credit|payment due/i;
const OPENING_RE = /(previous|beginning|opening) balance|balance forward/i;
const IN_HINT = /deposit|credit memo|salary|payroll|interest earned|interest credit|received|transfer from|incoming|inward|reversal|refund|cash in/i;

/** Finds the statement date in the text, to fill in the year for dates like "11/02". */
export function statementContext(lines: string[]): { year: number; month: number } | undefined {
  for (const l of lines) {
    const m = l.match(/statement (?:date|period)[^0-9a-z]*(?:[a-z]+ \d{1,2},? \d{4} ?(?:to|-) ?)?([a-z]+ \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})/i);
    if (m) {
      const d = parseDate(m[1]);
      if (d) return { year: +d.slice(0, 4), month: +d.slice(5, 7) };
    }
  }
  return undefined;
}

export function parsePdfLines(lines: string[], kind: StatementKind): StatementLine[] {
  const context = statementContext(lines);
  const out: StatementLine[] = [];
  let prevBalance: number | null = null;

  for (const raw of lines) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    if (OPENING_RE.test(line)) {
      const amts = [...line.matchAll(AMOUNT_RE)].map((m) => parseAmount(m[1])).filter((x): x is number => x !== null);
      if (amts.length) prevBalance = amts[amts.length - 1];
      continue;
    }
    const m = line.match(LINE_RE);
    if (!m) continue;
    const date = parseDate(m[1], context);
    if (!date) continue;
    const rest = m[3];
    if (SKIP_RE.test(rest)) continue;
    const amountMatches = [...rest.matchAll(AMOUNT_RE)];
    if (!amountMatches.length) continue;
    const firstAmt = amountMatches[0];
    const description = rest.slice(0, firstAmt.index).replace(/\s+/g, " ").trim();
    if (!description) continue;
    const values = amountMatches.map((x) => parseAmount(x[1])).filter((x): x is number => x !== null);
    if (!values.length) continue;

    let amount = values[0];
    let direction: "in" | "out";
    if (kind === "card") {
      direction = amount < 0 ? "in" : "out";
    } else if (values.length >= 2) {
      // Bank layout: amount ... running balance. Direction comes from how the balance moved.
      const balance = values[values.length - 1];
      if (prevBalance !== null && Math.abs(prevBalance + Math.abs(amount) - balance) <= 1) direction = "in";
      else if (prevBalance !== null && Math.abs(prevBalance - Math.abs(amount) - balance) <= 1) direction = "out";
      else direction = amount < 0 ? "out" : IN_HINT.test(description) ? "in" : "out";
      prevBalance = balance;
    } else {
      direction = amount < 0 ? "out" : IN_HINT.test(description) ? "in" : "out";
    }
    amount = Math.abs(amount);
    if (amount === 0) continue;
    out.push({ date, description, amountCentavos: amount, direction });
  }
  return out;
}
