// The AI layer is an interface so the rule-based stand-in can later be swapped
// for a real model (receipt OCR, Taglish speech-to-text, LLM advice) without
// touching the rest of the app. Set AI_PROVIDER to choose the implementation.

export type BucketKind = "needs" | "emergency" | "goal";

export interface ParsedRemittance {
  amountCentavos: number | null; // PHP received; null when only a foreign amount is known
  foreignAmount: number | null;
  foreignCurrency: string | null;
  fxRate: number | null;
  channel: string | null;
  reference: string | null;
}

export interface ParsedExpense {
  amountCentavos: number;
  category: string;
  note: string | null;
  suggestedBucket: BucketKind;
}

export interface BucketBalance {
  kind: BucketKind;
  name: string;
  balanceCentavos: number;
  targetCentavos: number | null;
}

export interface RequestCheckInput {
  amountCentavos: number;
  category: string;
  reason: string;
  balances: BucketBalance[];
  requestsLast30Days: number;
}

export type RequestVerdict = "fits" | "tight" | "over";

export interface RequestAdvice {
  verdict: RequestVerdict;
  suggestedBucket: BucketKind;
  /** Short plain-Filipino explanation shown to both the family and the sender. */
  message: string;
  /** Extra cautions, e.g. possible scam signs or frequent requests. */
  warnings: string[];
}

export interface WeeklySummaryInput {
  familyName: string;
  receivedCentavos: number;
  spentCentavos: number;
  topCategories: { category: string; amountCentavos: number }[];
  balances: BucketBalance[];
  requestsApproved: number;
  requestsDeclined: number;
  requestsPending: number;
}

export interface MonthlyInsightInput {
  monthLabel: string;
  incomeCentavos: number;
  spentCentavos: number;
  prevIncomeCentavos: number;
  prevSpentCentavos: number;
  savedToGoalsCentavos: number;
  categories: { category: string; spentCentavos: number; limitCentavos: number | null; prevSpentCentavos: number }[];
  billsUnpaid: number;
  billsOverdue: number;
  emergencyBalanceCentavos: number;
  avgMonthlySpendCentavos: number;
}

export interface AiProvider {
  readonly name: string;
  parseRemittanceText(text: string, defaultCurrency?: string | null): Promise<ParsedRemittance | null>;
  parseExpenseText(text: string): Promise<ParsedExpense | null>;
  /** Reads a photo of a receipt (resibo). Returns null when the provider can't read images. */
  readReceiptImage(image: Uint8Array, mimeType: string): Promise<ParsedExpense | null>;
  /** Transcribes a Taglish voice note to text. Returns null when unsupported. */
  transcribeVoice(audio: Uint8Array, mimeType: string): Promise<string | null>;
  checkRequest(input: RequestCheckInput): Promise<RequestAdvice>;
  weeklySummary(input: WeeklySummaryInput): Promise<string>;
  /** 3-6 short, blame-free observations and tips for the monthly report, in Filipino. */
  monthlyInsights(input: MonthlyInsightInput): Promise<string[]>;
}
