// Ready-made savings goals families can start with one tap.
// Targets are starting suggestions in PHP; families edit them before saving.

export type GoalGroup = "safety" | "health" | "insurance" | "car" | "home" | "lifestyle" | "family" | "long-term";

export const GOAL_GROUPS: Record<GoalGroup, string> = {
  safety: "Safety nets",
  health: "Health",
  insurance: "Insurance",
  car: "Car",
  home: "Home",
  lifestyle: "Travel & lifestyle",
  family: "Family & occasions",
  "long-term": "Long-term",
};

export interface GoalTemplate {
  key: string;
  name: string;
  group: GoalGroup;
  /** Suggested target in pesos. null = computed (emergency fund uses the family's own spending). */
  targetPesos: number | null;
  /** Suggested time to reach it, in months from today. */
  months: number;
  /** Shown under the name: what it covers. */
  hint: string;
}

export const GOAL_TEMPLATES: GoalTemplate[] = [
  // Safety nets
  { key: "emergency-fund", name: "Emergency fund", group: "safety", targetPesos: null, months: 12, hint: "3 to 6 months of family expenses for job loss or big surprises" },
  { key: "calamity-fund", name: "Calamity fund", group: "safety", targetPesos: 20000, months: 6, hint: "Typhoons, floods, earthquakes: food, water, repairs, evacuation" },
  { key: "medical-fund", name: "Medical emergency fund", group: "safety", targetPesos: 50000, months: 12, hint: "Hospital bills not covered by PhilHealth or HMO" },

  // Health
  { key: "check-ups", name: "Check-ups & lab tests", group: "health", targetPesos: 10000, months: 12, hint: "Yearly physical exams, lab work, pedia visits" },
  { key: "vitamins", name: "Vitamins & maintenance meds", group: "health", targetPesos: 6000, months: 12, hint: "A year of vitamins and regular medicines" },
  { key: "dental-eye", name: "Dental & eye care", group: "health", targetPesos: 8000, months: 12, hint: "Cleaning, fillings, braces, glasses" },

  // Insurance
  { key: "life-health-insurance", name: "Life & health insurance premiums", group: "insurance", targetPesos: 30000, months: 12, hint: "Annual or semi-annual premiums, so they never catch you short" },
  { key: "car-insurance", name: "Car insurance renewal", group: "insurance", targetPesos: 20000, months: 12, hint: "Comprehensive insurance renewal every year" },
  { key: "home-insurance", name: "Home & fire insurance", group: "insurance", targetPesos: 8000, months: 12, hint: "Home, fire and calamity coverage" },

  // Car
  { key: "car-maintenance", name: "Car maintenance", group: "car", targetPesos: 30000, months: 12, hint: "PMS, change oil, tires, battery, brake pads, aircon cleaning" },
  { key: "car-registration", name: "Car registration (LTO)", group: "car", targetPesos: 5000, months: 12, hint: "Yearly registration, emission test, and related fees" },
  { key: "car-secondhand", name: "Buy a car (second-hand)", group: "car", targetPesos: 400000, months: 24, hint: "Full payment or a big down payment on a used car" },
  { key: "car-brand-new", name: "Brand-new car", group: "car", targetPesos: 300000, months: 24, hint: "Down payment, first-year insurance, registration and accessories" },

  // Home
  { key: "home-maintenance", name: "Home maintenance & repairs", group: "home", targetPesos: 20000, months: 12, hint: "Roof, plumbing, paint, electrical, termite treatment" },
  { key: "appliances", name: "Appliance replacement", group: "home", targetPesos: 25000, months: 12, hint: "Ref, aircon, washing machine when they break down" },
  { key: "house-down-payment", name: "House or lot down payment", group: "home", targetPesos: 500000, months: 36, hint: "Equity or down payment for your own home" },

  // Travel & lifestyle
  { key: "travel", name: "Family travel", group: "lifestyle", targetPesos: 50000, months: 12, hint: "Flights, hotels, food and pasalubong for a family trip" },
  { key: "gadgets", name: "Gadgets", group: "lifestyle", targetPesos: 30000, months: 12, hint: "New phone, laptop or tablet without using a credit card" },

  // Family & occasions
  { key: "christmas", name: "Christmas & holidays", group: "family", targetPesos: 20000, months: 12, hint: "Noche Buena, gifts, ninong/ninang duties, 13th month top-up" },
  { key: "school-year", name: "School year expenses", group: "family", targetPesos: 30000, months: 10, hint: "Enrollment, books, uniforms and supplies every June" },
  { key: "occasions", name: "Birthdays & occasions", group: "family", targetPesos: 15000, months: 12, hint: "Birthdays, weddings, baptisms, fiestas" },
  { key: "parents-support", name: "Support for parents", group: "family", targetPesos: 24000, months: 12, hint: "Allowance or medicine for parents and lolo/lola" },

  // Long-term
  { key: "retirement", name: "Retirement fund", group: "long-term", targetPesos: 1000000, months: 240, hint: "Savings on top of SSS or GSIS pension" },
  { key: "college", name: "Kids' college fund", group: "long-term", targetPesos: 500000, months: 120, hint: "Tuition and allowance when the kids reach college" },
  { key: "business-capital", name: "Business capital", group: "long-term", targetPesos: 100000, months: 18, hint: "Starting or growing a small business" },
  { key: "investments", name: "Investments", group: "long-term", targetPesos: 100000, months: 24, hint: "Money set aside for long-term investing, e.g. Pag-IBIG MP2" },
];

export function findTemplate(key: string | undefined | null): GoalTemplate | undefined {
  return key ? GOAL_TEMPLATES.find((t) => t.key === key) : undefined;
}

/** Emergency fund target: 6 months of average spending, rounded up to the nearest ₱5,000 (min ₱30,000). */
export function emergencyTargetPesos(avgMonthlySpendCentavos: number): number {
  const sixMonths = (avgMonthlySpendCentavos / 100) * 6;
  return Math.max(30000, Math.ceil(sixMonths / 5000) * 5000);
}

/** "YYYY-MM-DD" n months from today, in Philippine time. */
export function dateInMonths(months: number, now = new Date()): string {
  const ph = new Date(now.getTime() + 8 * 3600 * 1000);
  const d = new Date(Date.UTC(ph.getUTCFullYear(), ph.getUTCMonth() + months, 1));
  return d.toISOString().slice(0, 10);
}
