import {
  pgTable,
  uuid,
  text,
  integer,
  bigint,
  numeric,
  timestamp,
  pgEnum,
  boolean,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

// All money amounts are stored as integer centavos (PHP x 100) to avoid float errors.

export const memberRole = pgEnum("member_role", ["sender", "manager", "member"]);
export const bucketKind = pgEnum("bucket_kind", ["needs", "emergency", "goal"]);
export const entrySource = pgEnum("entry_source", ["manual", "text", "receipt", "voice", "messenger", "import"]);
export const requestStatus = pgEnum("request_status", ["pending", "approved", "declined"]);
export const incomeKind = pgEnum("income_kind", ["padala", "salary", "business", "other"]);
export const billFrequency = pgEnum("bill_frequency", ["monthly", "quarterly", "yearly"]);
export const accountType = pgEnum("account_type", ["bank", "ewallet", "credit_card", "cash"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const families = pgTable("families", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  inviteCode: text("invite_code").notNull().unique(),
  // Home currency of the sender abroad, e.g. "AED", "SAR", "USD". Null = sends within PH.
  senderCurrency: text("sender_currency"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const members = pgTable(
  "members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    displayName: text("display_name").notNull(),
    // e.g. "Nanay", "Tatay", "Anak", "Kuya"
    relation: text("relation"),
    role: memberRole("role").notNull().default("member"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("members_family_user").on(t.familyId, t.userId)],
);

export const buckets = pgTable(
  "buckets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    kind: bucketKind("kind").notNull(),
    name: text("name").notNull(),
    // Percent of each remittance that goes to this bucket (0-100). Buckets in a family sum to 100.
    splitPct: integer("split_pct").notNull(),
    // Optional target for goal / emergency buckets, in centavos.
    targetCentavos: bigint("target_centavos", { mode: "number" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("buckets_family_kind").on(t.familyId, t.kind)],
);

// Where money sits or is spent from: bank accounts, e-wallets, credit cards, cash.
export const accounts = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  name: text("name").notNull(), // e.g. "UnionBank savings", "UnionBank Visa"
  type: accountType("type").notNull(),
  institution: text("institution"), // e.g. "UnionBank"
  last4: text("last4"),
  // Credit cards only:
  creditLimitCentavos: bigint("credit_limit_centavos", { mode: "number" }),
  statementDay: integer("statement_day"),
  dueDay: integer("due_day"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const remittances = pgTable(
  "remittances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    senderMemberId: uuid("sender_member_id").references(() => members.id, { onDelete: "set null" }),
    amountCentavos: bigint("amount_centavos", { mode: "number" }).notNull(),
    // Remittances double as the family's income ledger (padala, salary, business, other).
    kind: incomeKind("kind").notNull().default("salary"),
    // Original foreign amount and rate, when known.
    foreignAmount: numeric("foreign_amount", { precision: 14, scale: 2 }),
    foreignCurrency: text("foreign_currency"),
    fxRate: numeric("fx_rate", { precision: 14, scale: 6 }),
    channel: text("channel"),
    reference: text("reference"),
    note: text("note"),
    source: entrySource("source").notNull().default("manual"),
    accountId: uuid("account_id").references(() => accounts.id, { onDelete: "set null" }),
    // Fingerprint of an imported statement line, to skip duplicates on re-import.
    importHash: text("import_hash"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("remittances_family_sent").on(t.familyId, t.sentAt), uniqueIndex("remittances_import").on(t.familyId, t.importHash)],
);

export const allocations = pgTable("allocations", {
  id: uuid("id").primaryKey().defaultRandom(),
  remittanceId: uuid("remittance_id").notNull().references(() => remittances.id, { onDelete: "cascade" }),
  bucketId: uuid("bucket_id").notNull().references(() => buckets.id, { onDelete: "cascade" }),
  amountCentavos: bigint("amount_centavos", { mode: "number" }).notNull(),
});

export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").references(() => members.id, { onDelete: "set null" }),
    bucketId: uuid("bucket_id").notNull().references(() => buckets.id, { onDelete: "restrict" }),
    amountCentavos: bigint("amount_centavos", { mode: "number" }).notNull(),
    category: text("category").notNull(),
    note: text("note"),
    source: entrySource("source").notNull().default("manual"),
    requestId: uuid("request_id"),
    accountId: uuid("account_id").references(() => accounts.id, { onDelete: "set null" }),
    importHash: text("import_hash"),
    spentAt: timestamp("spent_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("expenses_family_spent").on(t.familyId, t.spentAt), uniqueIndex("expenses_import").on(t.familyId, t.importHash)],
);

// "Hingi" requests: a family member asks for extra money with a reason.
export const moneyRequests = pgTable("money_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  requesterMemberId: uuid("requester_member_id").references(() => members.id, { onDelete: "set null" }),
  amountCentavos: bigint("amount_centavos", { mode: "number" }).notNull(),
  category: text("category").notNull(),
  reason: text("reason").notNull(),
  status: requestStatus("status").notNull().default("pending"),
  // JSON from the AI plan check (verdict, suggested bucket, message).
  aiAdvice: text("ai_advice"),
  decidedByMemberId: uuid("decided_by_member_id").references(() => members.id, { onDelete: "set null" }),
  decisionNote: text("decision_note"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Links a Facebook Messenger user (page-scoped id) to a family member.
export const messengerLinks = pgTable("messenger_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  psid: text("psid").notNull().unique(),
  memberId: uuid("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// One-time codes a member generates in the app to link their Messenger account.
export const linkCodes = pgTable("link_codes", {
  code: text("code").primaryKey(),
  memberId: uuid("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

// Monthly spending limit per expense category.
export const categoryBudgets = pgTable(
  "category_budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    limitCentavos: bigint("limit_centavos", { mode: "number" }).notNull(),
  },
  (t) => [uniqueIndex("category_budgets_family_cat").on(t.familyId, t.category)],
);

// Recurring bills (kuryente, tubig, internet, tuition, insurance, loan amortization...).
export const bills = pgTable("bills", {
  id: uuid("id").primaryKey().defaultRandom(),
  familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category").notNull(),
  amountCentavos: bigint("amount_centavos", { mode: "number" }).notNull(),
  dueDay: integer("due_day").notNull(), // 1-31; clamped to the month's last day
  frequency: billFrequency("frequency").notNull().default("monthly"),
  // First month the bill is due, "YYYY-MM". Anchors quarterly and yearly bills.
  startMonth: text("start_month").notNull(),
  bucketKind: bucketKind("bucket_kind").notNull().default("needs"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const billPayments = pgTable(
  "bill_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    billId: uuid("bill_id").notNull().references(() => bills.id, { onDelete: "cascade" }),
    period: text("period").notNull(), // "YYYY-MM"
    expenseId: uuid("expense_id").references(() => expenses.id, { onDelete: "set null" }),
    amountCentavos: bigint("amount_centavos", { mode: "number" }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("bill_payments_bill_period").on(t.billId, t.period)],
);

// Named savings goals funded from the "goal" bucket (e.g. Christmas, new fridge, trip home).
export const savingsGoals = pgTable("savings_goals", {
  id: uuid("id").primaryKey().defaultRandom(),
  familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  targetCentavos: bigint("target_centavos", { mode: "number" }).notNull(),
  targetDate: text("target_date"), // "YYYY-MM-DD"
  // Group from the goal templates (safety, health, insurance, car, home, lifestyle, family, long-term).
  goalGroup: text("goal_group"),
  archived: boolean("archived").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Positive = money set aside for the goal; negative = money taken back out.
export const goalContributions = pgTable("goal_contributions", {
  id: uuid("id").primaryKey().defaultRandom(),
  goalId: uuid("goal_id").notNull().references(() => savingsGoals.id, { onDelete: "cascade" }),
  amountCentavos: bigint("amount_centavos", { mode: "number" }).notNull(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Money moving between the family's own accounts, e.g. paying a credit card from UnionBank.
// Not income and not spending, so reports and buckets ignore it.
// fromAccountId null = source not tracked (e.g. card payment seen only on the card statement).
export const transfers = pgTable(
  "transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    fromAccountId: uuid("from_account_id").references(() => accounts.id, { onDelete: "set null" }),
    toAccountId: uuid("to_account_id").references(() => accounts.id, { onDelete: "set null" }),
    amountCentavos: bigint("amount_centavos", { mode: "number" }).notNull(),
    kind: text("kind").notNull().default("transfer"), // "card_payment" | "refund" | "transfer"
    note: text("note"),
    importHash: text("import_hash"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("transfers_import").on(t.familyId, t.importHash)],
);

// Parsed statement lines waiting for the family to review. Deleted once saved.
export const importBatches = pgTable("import_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  accountId: uuid("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  fileName: text("file_name"),
  rowsJson: text("rows_json").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// A phone or browser that accepted notifications (Web Push).
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Each family member's reminder choices.
export const notificationSettings = pgTable("notification_settings", {
  memberId: uuid("member_id").primaryKey().references(() => members.id, { onDelete: "cascade" }),
  pushEnabled: boolean("push_enabled").notNull().default(true),
  emailEnabled: boolean("email_enabled").notNull().default(true),
  billReminders: boolean("bill_reminders").notNull().default(true),
  cardReminders: boolean("card_reminders").notNull().default(true),
});

// One row per reminder sent, so the same reminder never goes out twice.
export const reminderLog = pgTable(
  "reminder_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
    reminderKey: text("reminder_key").notNull(), // e.g. bill:<id>:2026-12:upcoming
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("reminder_log_member_key").on(t.memberId, t.reminderKey)],
);

export type Bucket = typeof buckets.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Bill = typeof bills.$inferSelect;
export type Member = typeof members.$inferSelect;
export type Family = typeof families.$inferSelect;
