// Sinop: from "masinop", careful, thrifty and orderly with what you have.
// If the name changes, also update public/manifest.webmanifest.
export const APP_NAME = "Sinop";
export const APP_TAGLINE = "Smart with money, as a family.";
export const APP_DESCRIPTION =
  "One shared plan for income, remittances, bills, credit cards, budgets and savings goals, for families at home and abroad.";

// One default split for every family. Families can change it under Plan.
export const DEFAULT_BUCKETS = [
  { kind: "needs", name: "Needs & bills", splitPct: 70, sortOrder: 0 },
  { kind: "emergency", name: "Emergency fund", splitPct: 15, sortOrder: 1 },
  { kind: "goal", name: "Savings & goals", splitPct: 15, sortOrder: 2 },
] as const;

export const BUCKET_LABEL = { needs: "Needs & bills", emergency: "Emergency fund", goal: "Savings & goals" } as const;

export const INCOME_KINDS = {
  salary: "Salary",
  padala: "Remittance (padala)",
  business: "Business",
  other: "Other",
} as const;
export type IncomeKind = keyof typeof INCOME_KINDS;

export const EXPENSE_CATEGORIES = [
  "Food & groceries",
  "Utilities",
  "Phone & internet",
  "Transport",
  "Car maintenance",
  "School & tuition",
  "Kids & baby",
  "Health & medicine",
  "Check-ups & vitamins",
  "Insurance",
  "Housing & repairs",
  "Household supplies",
  "Personal care",
  "Travel",
  "Leisure & dining",
  "Gifts & occasions",
  "Church & giving",
  "Debt payments",
  "Bank & card fees",
  "Other",
] as const;

export const REQUEST_CATEGORIES = [
  "Health & medicine",
  "Check-ups & vitamins",
  "School & tuition",
  "Emergency",
  "Car maintenance",
  "Housing & repairs",
  "Gifts & occasions",
  "Debt payments",
  "Other",
] as const;

export const ROLE_LABEL = {
  sender: "Sends money home",
  manager: "Manages household money",
  member: "Family member",
} as const;
