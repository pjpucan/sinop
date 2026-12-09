import { formatPeso, pesosToCentavos } from "@/lib/money";
import type {
  AiProvider,
  BucketBalance,
  BucketKind,
  MonthlyInsightInput,
  ParsedExpense,
  ParsedRemittance,
  RequestAdvice,
  RequestCheckInput,
  WeeklySummaryInput,
} from "./types";

// Rule-based stand-in for the AI provider. Handles common Taglish text and
// remittance SMS formats with patterns; no network calls, no API key.

const CURRENCIES = [
  "AED", "SAR", "QAR", "KWD", "BHD", "OMR", "USD", "CAD", "GBP", "EUR", "AUD", "NZD",
  "SGD", "HKD", "JPY", "KRW", "TWD", "MYR", "CHF", "ILS",
];

const CHANNELS: [RegExp, string][] = [
  [/\bgcash\b/i, "GCash"],
  [/\bmaya\b|\bpaymaya\b/i, "Maya"],
  [/\bremitly\b/i, "Remitly"],
  [/western\s*union|\bmtcn\b/i, "Western Union"],
  [/\bwise\b/i, "Wise"],
  [/taptap/i, "Taptap Send"],
  [/\bria\b/i, "Ria"],
  [/\blbc\b/i, "LBC"],
  [/palawan/i, "Palawan Express"],
  [/cebuana/i, "Cebuana Lhuillier"],
  [/m\.?\s*lhuillier|mlhuillier/i, "M Lhuillier"],
  [/\bbdo\b/i, "BDO"],
  [/\bbpi\b/i, "BPI"],
  [/metrobank/i, "Metrobank"],
  [/\bpnb\b/i, "PNB"],
  [/instapay/i, "InstaPay"],
];

const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`;

function toNumber(s: string): number {
  return Number(s.replace(/,/g, ""));
}

function findPhp(text: string): number | null {
  const patterns = [
    new RegExp(String.raw`(?:PHP|Php|php|₱|P)\s?${NUM}`),
    new RegExp(String.raw`${NUM}\s?(?:PHP|pesos?)\b`, "i"),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const c = pesosToCentavos(m[1]);
      if (c && c > 0) return c;
    }
  }
  return null;
}

function findForeign(text: string): { amount: number; currency: string } | null {
  const codes = CURRENCIES.join("|");
  const after = text.match(new RegExp(String.raw`${NUM}\s?(${codes})\b`));
  if (after) return { amount: toNumber(after[1]), currency: after[2] };
  const before = text.match(new RegExp(String.raw`\b(${codes})\s?${NUM}`));
  if (before) return { amount: toNumber(before[2]), currency: before[1] };
  if (/\$\s?\d/.test(text)) {
    const usd = text.match(new RegExp(String.raw`\$\s?${NUM}`));
    if (usd) return { amount: toNumber(usd[1]), currency: "USD" };
  }
  return null;
}

function findRate(text: string): number | null {
  const eq = text.match(new RegExp(String.raw`1\s?[A-Z]{3}\s?=\s?(?:PHP|₱)?\s?${NUM}`));
  if (eq) return toNumber(eq[1]);
  const rate = text.match(new RegExp(String.raw`(?:rate|exchange rate|fx)\s*[:@]?\s*${NUM}`, "i"));
  if (rate) return toNumber(rate[1]);
  return null;
}

function findReference(text: string): string | null {
  const m =
    text.match(/\bMTCN[:#\s]*([0-9][0-9-]{7,13})/i) ??
    text.match(/\bRef(?:erence)?\.?\s*(?:No\.?|Number|#)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{5,})/i) ??
    text.match(/\bTransaction\s*(?:ID|No\.?)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{5,})/i);
  return m ? m[1] : null;
}

export function parseRemittance(text: string, defaultCurrency?: string | null): ParsedRemittance | null {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  let php = findPhp(clean);
  const foreign = findForeign(clean);
  const rate = findRate(clean);
  if (!php && foreign && rate) php = Math.round(foreign.amount * rate * 100);
  if (!php && !foreign) return null;
  const channel = CHANNELS.find(([re]) => re.test(clean))?.[1] ?? null;
  return {
    amountCentavos: php,
    foreignAmount: foreign?.amount ?? null,
    foreignCurrency: foreign?.currency ?? (foreign ? defaultCurrency ?? null : null),
    fxRate: rate ?? (php && foreign ? Math.round((php / 100 / foreign.amount) * 10000) / 10000 : null),
    channel,
    reference: findReference(clean),
  };
}

// Understands Taglish and English. Categories match EXPENSE_CATEGORIES in src/lib/config.ts.
const CATEGORY_RULES: { re: RegExp; category: string; bucket: BucketKind }[] = [
  { re: /finance charge|interest charge|late (payment )?(fee|charge)|annual fee|membership fee|service charge|bank charge|atm fee|transaction fee/i, category: "Bank & card fees", bucket: "needs" },
  { re: /\bpms\b|change oil|oil change|tires?\b|gulong|battery|baterya|car ?wash|\blto\b|registration|rehistro|mechanic|mekaniko|talyer|vulcaniz|brake|wiper|car aircon/i, category: "Car maintenance", bucket: "needs" },
  { re: /kuryente|meralco|ilaw|tubig|maynilad|manila water|water bill|electric|veco|davao light|utilit/i, category: "Utilities", bucket: "needs" },
  { re: /insurance|insurans|philhealth|\bsss\b|pag-?ibig|\bhmo\b|premium/i, category: "Insurance", bucket: "needs" },
  { re: /vitamins?|check-?up|lab ?test|laboratory|dentist|dental|eye ?check|optical|salamin|annual physical|pedia/i, category: "Check-ups & vitamins", bucket: "needs" },
  { re: /ospital|hospital|emergency|\ber\b|confine/i, category: "Health & medicine", bucket: "emergency" },
  { re: /gamot|doktor|doctor|medicine|botika|pharmacy|mercury|southstar|rose pharmacy|generika|watsons|clinic/i, category: "Health & medicine", bucket: "needs" },
  { re: /diaper|formula|baby|laruan|toys?\b/i, category: "Kids & baby", bucket: "needs" },
  { re: /tuition|school|eskwela|baon|libro|book|project|uniform|enrol/i, category: "School & tuition", bucket: "needs" },
  { re: /flight|airfare|plane ticket|hotel|airbnb|resort|cebu pacific|airasia|\bpal\b|travel|vacation|bakasyon|staycation/i, category: "Travel", bucket: "needs" },
  { re: /foodpanda|grabfood|grab food/i, category: "Leisure & dining", bucket: "needs" },
  { re: /pagkain|grocery|groceries|supermarket|puregold|savemore|landers|s&r|waltermart|walter mart|alfamart|7-eleven|ministop|metro mart|ulam|bigas|rice|palengke|market|food|meryenda|snack|gatas|milk/i, category: "Food & groceries", bucket: "needs" },
  { re: /pamasahe|jeep|tricycle|trike|grab|angkas|bus|gas\b|gasolina|fuel|diesel|shell|petron|caltex|seaoil|phoenix|cleanfuel|unioil|autosweep|easytrip|fare|lrt|mrt|parking|toll/i, category: "Transport", bucket: "needs" },
  { re: /\bload\b|wifi|internet|pldt|converge|globe|smart|dito|data|phone bill/i, category: "Phone & internet", bucket: "needs" },
  { re: /detergent|sabon panlaba|panlinis|cleaning|tissue|zonrox|downy|dishwashing|household supplies/i, category: "Household supplies", bucket: "needs" },
  { re: /haircut|gupit|salon|barber|parlor|shampoo|skincare|toiletries|makeup|sabon/i, category: "Personal care", bucket: "needs" },
  { re: /ace hardware|wilcon|handyman|upa|renta|rent|repair|ayos|bubong|roof|semento|cement|bahay|house|plumb|tubero/i, category: "Housing & repairs", bucket: "needs" },
  { re: /utang|loan|hulog|amortization|5-6|credit card|debt/i, category: "Debt payments", bucket: "needs" },
  { re: /regalo|gift|birthday|handaan|wedding|kasal|binyag|baptism|ninong|ninang|pasko|christmas/i, category: "Gifts & occasions", bucket: "needs" },
  { re: /tithe|ikapu|offering|church|simbahan|donation|abuloy/i, category: "Church & giving", bucket: "needs" },
  { re: /netflix|spotify|movie|sine|kain sa labas|restaurant|jollibee|mcdo|coffee|kape|starbucks|outing|lakad|dine/i, category: "Leisure & dining", bucket: "needs" },
];

export function categorize(text: string): { category: string; bucket: BucketKind } {
  const hit = CATEGORY_RULES.find((r) => r.re.test(text));
  return hit ? { category: hit.category, bucket: hit.bucket } : { category: "Other", bucket: "needs" };
}

export function parseExpense(text: string): ParsedExpense | null {
  const clean = text.replace(/\s+/g, " ").trim();
  const m = clean.match(new RegExp(String.raw`(?:₱|PHP|Php|php|P)?\s?${NUM}`));
  if (!m) return null;
  const amount = pesosToCentavos(m[1]);
  if (!amount || amount <= 0) return null;
  const rest = (clean.slice(0, m.index) + " " + clean.slice((m.index ?? 0) + m[0].length))
    .replace(/\s+/g, " ")
    .trim()
    // Drop filler words only at the start ("gastos 500 kuryente", "bayad sa Meralco").
    .replace(/^((gastos|gasto|bayad|nagbayad|binayaran|spent|paid|paid for|for|para sa|sa)\b\s*)+/i, "")
    .trim();
  const { category, bucket } = categorize(clean);
  return { amountCentavos: amount, category, note: rest || null, suggestedBucket: bucket };
}

const SCAM_SIGNS: [RegExp, string][] = [
  [/bagong number|new number|nawala (?:ang )?(?:phone|cellphone)|lost (?:my )?phone|ibang number|different number/i, "Says it's a new number. Call the old number first to confirm."],
  [/huwag (?:mong )?sabihin|wag sabihin|don'?t tell|secret|sikreto/i, "Asks to keep it secret. That is a common scam sign."],
  [/account ng (?:kaibigan|friend)|friend'?s account|ibang account|another account|sa account ni|pakisend sa|send it to/i, "Money would go to another person or account. Confirm by phone first."],
  [/investment|double|tubo|kita agad|crypto|task job/i, "Looks like an investment or \"task job\" offer. These are often scams."],
  [/ngayon na|asap|agad-agad|urgent|right now|within the hour|bago mag/i, "Pressure to send right away. Pause and call before sending."],
];

function bucket(balances: BucketBalance[], kind: BucketKind): BucketBalance | undefined {
  return balances.find((b) => b.kind === kind);
}

export function adviseRequest(input: RequestCheckInput): RequestAdvice {
  const { amountCentavos: amt, balances } = input;
  const needs = bucket(balances, "needs")?.balanceCentavos ?? 0;
  const emergency = bucket(balances, "emergency")?.balanceCentavos ?? 0;
  const goal = bucket(balances, "goal")?.balanceCentavos ?? 0;
  const isEmergency = /gamot|health|medicine|emergency|ospital|hospital|check-?up|vitamin/i.test(input.category + " " + input.reason);

  const warnings: string[] = [];
  for (const [re, msg] of SCAM_SIGNS) if (re.test(input.reason)) warnings.push(msg);
  if (input.requestsLast30Days >= 3) {
    warnings.push(`This is request #${input.requestsLast30Days + 1} in 30 days. The monthly budget may need adjusting.`);
  }

  if (isEmergency) {
    if (emergency >= amt) {
      return { verdict: "fits", suggestedBucket: "emergency", warnings, message: `The emergency fund can cover this. ${formatPeso(emergency - amt)} will be left.` };
    }
    if (emergency + needs >= amt) {
      return {
        verdict: "tight",
        suggestedBucket: "emergency",
        warnings,
        message: `The emergency fund is short (${formatPeso(emergency)}). ${formatPeso(amt - emergency)} would come from the needs budget.`,
      };
    }
    return {
      verdict: "over",
      suggestedBucket: "emergency",
      warnings,
      message: `This is more than the emergency fund and budget combined (only ${formatPeso(emergency + needs)}). It needs extra money or a payment plan.`,
    };
  }

  if (needs >= amt) {
    const left = needs - amt;
    // A request that eats most of the household budget is "tight" even if it technically fits.
    if (left < needs * 0.25) {
      return {
        verdict: "tight",
        suggestedBucket: "needs",
        warnings,
        message: `It fits, but only ${formatPeso(left)} would be left for needs and bills. Make sure that covers food and bills until the next income.`,
      };
    }
    return { verdict: "fits", suggestedBucket: "needs", warnings, message: `Fits the needs budget. ${formatPeso(left)} will be left for the month.` };
  }
  if (needs + goal >= amt) {
    return {
      verdict: "tight",
      suggestedBucket: "goal",
      warnings,
      message: `The needs budget is short this month. If approved, ${formatPeso(amt - needs)} would come from savings.`,
    };
  }
  return {
    verdict: "over",
    suggestedBucket: "needs",
    warnings,
    message: `This is over the plan for this month (only ${formatPeso(needs + goal)} available without touching the emergency fund). Consider waiting for the next income.`,
  };
}

export function summarizeWeek(input: WeeklySummaryInput): string {
  const lines: string[] = [];
  lines.push(`Hi ${input.familyName}! Here's your last 7 days:`);
  lines.push(`• Money in: ${formatPeso(input.receivedCentavos)}`);
  lines.push(`• Spent: ${formatPeso(input.spentCentavos)}`);
  if (input.topCategories.length) {
    const top = input.topCategories
      .slice(0, 3)
      .map((c) => `${c.category} ${formatPeso(c.amountCentavos)}`)
      .join(", ");
    lines.push(`• Biggest spending: ${top}`);
  }
  for (const b of input.balances) {
    const pct = b.targetCentavos ? ` (${Math.min(100, Math.round((b.balanceCentavos / b.targetCentavos) * 100))}% of target)` : "";
    lines.push(`• ${b.name}: ${formatPeso(b.balanceCentavos)}${pct}`);
  }
  const reqTotal = input.requestsApproved + input.requestsDeclined + input.requestsPending;
  if (reqTotal) {
    lines.push(`• Requests: ${input.requestsApproved} approved, ${input.requestsDeclined} declined, ${input.requestsPending} waiting`);
  }
  const emergency = input.balances.find((b) => b.kind === "emergency");
  if (emergency && emergency.targetCentavos && emergency.balanceCentavos < emergency.targetCentavos * 0.25) {
    lines.push("Tip: The emergency fund is still low. Try not to use it for non-emergencies.");
  } else if (input.spentCentavos > input.receivedCentavos && input.receivedCentavos > 0) {
    lines.push("Tip: Spending was higher than money in this week. Talk about which costs could be cut.");
  } else {
    lines.push("Great work! Keep following the plan.");
  }
  return lines.join("\n");
}

function pctChange(now: number, before: number): number | null {
  if (before <= 0) return null;
  return Math.round(((now - before) / before) * 100);
}

export function insightsForMonth(i: MonthlyInsightInput): string[] {
  const out: string[] = [];
  const net = i.incomeCentavos - i.spentCentavos;
  if (i.incomeCentavos > 0) {
    const rate = Math.round((net / i.incomeCentavos) * 100);
    if (net >= 0) out.push(`You kept ${formatPeso(net)} in ${i.monthLabel}, ${rate}% of income. ${rate >= 20 ? "Great job!" : "Try to reach 20%."}`);
    else out.push(`Spending was ${formatPeso(-net)} more than income in ${i.monthLabel}. Look for where to cut back.`);
  } else if (i.spentCentavos > 0) {
    out.push(`No income recorded for ${i.monthLabel}. Add salary or remittances so the report is accurate.`);
  }

  const spendChange = pctChange(i.spentCentavos, i.prevSpentCentavos);
  if (spendChange !== null && Math.abs(spendChange) >= 10) {
    out.push(spendChange > 0 ? `Spending rose ${spendChange}% from last month.` : `Spending fell ${-spendChange}% from last month. Keep it up!`);
  }

  const over = i.categories.filter((c) => c.limitCentavos && c.spentCentavos > c.limitCentavos);
  for (const c of over.slice(0, 2)) {
    out.push(`${c.category} went over budget by ${formatPeso(c.spentCentavos - (c.limitCentavos ?? 0))}.`);
  }
  const jumps = i.categories
    .filter((c) => c.prevSpentCentavos > 0 && c.spentCentavos > c.prevSpentCentavos * 1.3 && c.spentCentavos - c.prevSpentCentavos >= 100000)
    .sort((a, b) => b.spentCentavos - b.prevSpentCentavos - (a.spentCentavos - a.prevSpentCentavos));
  if (jumps[0] && !over.includes(jumps[0])) {
    const j = jumps[0];
    out.push(`${j.category} jumped: ${formatPeso(j.prevSpentCentavos)} → ${formatPeso(j.spentCentavos)}.`);
  }

  if (i.billsOverdue > 0) out.push(`${i.billsOverdue} bill${i.billsOverdue > 1 ? "s are" : " is"} past due. Pay ${i.billsOverdue > 1 ? "these" : "it"} first to avoid penalties.`);
  else if (i.billsUnpaid > 0) out.push(`${i.billsUnpaid} bill${i.billsUnpaid > 1 ? "s are" : " is"} still unpaid this month.`);

  if (i.avgMonthlySpendCentavos > 0) {
    const months = i.emergencyBalanceCentavos / i.avgMonthlySpendCentavos;
    if (months < 3) out.push(`The emergency fund covers about ${months.toFixed(1)} months of spending. A common target is 3 to 6 months.`);
    else out.push(`The emergency fund covers about ${months.toFixed(1)} months of spending. That's a solid cushion.`);
  }

  if (i.savedToGoalsCentavos > 0) out.push(`${formatPeso(i.savedToGoalsCentavos)} was set aside for goals this month.`);
  return out.slice(0, 6);
}

export const rulesProvider: AiProvider = {
  name: "rules",
  async parseRemittanceText(text, defaultCurrency) {
    return parseRemittance(text, defaultCurrency);
  },
  async parseExpenseText(text) {
    return parseExpense(text);
  },
  async readReceiptImage() {
    return null; // needs a vision model; see src/ai/index.ts
  },
  async transcribeVoice() {
    return null; // needs a speech-to-text model; see src/ai/index.ts
  },
  async checkRequest(input) {
    return adviseRequest(input);
  },
  async weeklySummary(input) {
    return summarizeWeek(input);
  },
  async monthlyInsights(input) {
    return insightsForMonth(input);
  },
};
