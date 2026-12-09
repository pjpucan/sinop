"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { endSession, hashPassword, requireUser, startSession, verifyPassword } from "@/lib/auth";
import { canDecide, requireFamily } from "@/lib/current";
import {
  addExpense,
  addRemittance,
  deleteRemittance,
  getRemittance,
  updateRemittance,
  createFamily,
  createLinkCode,
  createRequest,
  deleteExpense,
  getExpense,
  updateExpense,
  decideRequest,
  getBalances,
  joinFamily,
  updatePlan,
} from "@/lib/family";
import { isMonthKey, monthKey, pesosToCentavos, phDateFromInput, validateSplit } from "@/lib/money";
import { addBill, payBill, setBillActive, unpayBill } from "@/lib/bills";
import { contributeToGoal, createGoal, setGoalArchived } from "@/lib/goals";
import { setBudgetLimits } from "@/lib/budgets";
import { GOAL_GROUPS } from "@/lib/goal-templates";
import { createAccount, getAccount, payCard, setAccountActive, type AccountType } from "@/lib/accounts";
import { buildImportRows, commitImport, createImportBatch, discardImportBatch, getImportBatch, type ImportAction, type RowDecision } from "@/lib/import";
import { parseCsvStatement, parsePdfLines } from "@/lib/statements";
import { pdfToLines, PdfPasswordError } from "@/lib/pdf-text";
import { APP_NAME, INCOME_KINDS, type IncomeKind } from "@/lib/config";
import { savePrefs } from "@/lib/reminders";
import { liveSenders } from "@/lib/notify";
import { EXPENSE_CATEGORIES } from "@/lib/config";
import { getAi } from "@/ai";

/** Accepts an account id from a form only if it belongs to this family. */
async function ownAccountId(familyId: string, id: string): Promise<string | null> {
  if (!id) return null;
  const db = await getDb();
  return (await getAccount(db, familyId, id))?.id ?? null;
}

function back(path: string, error: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}`);
}

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

// ---------- Auth ----------

const signupSchema = z.object({
  name: z.string().min(1, "Please enter your name."),
  email: z.email("Please enter a valid email."),
  password: z.string().min(8, "Password needs at least 8 characters."),
});

export async function signupAction(fd: FormData) {
  const parsed = signupSchema.safeParse({ name: str(fd, "name"), email: str(fd, "email").toLowerCase(), password: String(fd.get("password") ?? "") });
  if (!parsed.success) back("/signup", parsed.error.issues[0].message);
  const db = await getDb();
  const existing = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, parsed.data.email));
  if (existing.length) back("/signup", "An account with this email already exists. Please log in.");
  const [user] = await db
    .insert(schema.users)
    .values({ name: parsed.data.name, email: parsed.data.email, passwordHash: await hashPassword(parsed.data.password) })
    .returning();
  await startSession(user.id);
  redirect("/onboarding");
}

export async function loginAction(fd: FormData) {
  const email = str(fd, "email").toLowerCase();
  const password = String(fd.get("password") ?? "");
  const db = await getDb();
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  if (!user || !(await verifyPassword(password, user.passwordHash))) back("/login", "Wrong email or password.");
  await startSession(user.id);
  redirect("/app");
}

export async function logoutAction() {
  await endSession();
  redirect("/");
}

// ---------- Onboarding ----------

export async function createFamilyAction(fd: FormData) {
  const user = await requireUser();
  const familyName = str(fd, "familyName");
  const role = str(fd, "role") === "sender" ? "sender" : "manager";
  if (!familyName) back("/onboarding", "Please enter a family name.");
  const currency = str(fd, "senderCurrency").toUpperCase();
  if (currency && !/^[A-Z]{3}$/.test(currency)) back("/onboarding", "Use a 3-letter currency code, e.g. AED.");
  const db = await getDb();
  await createFamily(db, {
    userId: user.id,
    displayName: str(fd, "displayName") || user.name,
    familyName,
    role,
    relation: str(fd, "relation") || null,
    senderCurrency: currency || null,
  });
  redirect("/app");
}

export async function joinFamilyAction(fd: FormData) {
  const user = await requireUser();
  const code = str(fd, "inviteCode");
  if (!code) back("/onboarding", "Please enter the invite code.");
  const db = await getDb();
  const res = await joinFamily(db, {
    userId: user.id,
    displayName: str(fd, "displayName") || user.name,
    inviteCode: code,
    relation: str(fd, "relation") || null,
    role: str(fd, "role") === "sender" ? "sender" : "member",
  });
  if ("error" in res) back("/onboarding", res.error ?? "Could not join.");
  redirect("/app");
}

// ---------- Remittances ----------

export async function parseRemittanceAction(fd: FormData) {
  const { family } = await requireFamily();
  const text = str(fd, "smsText");
  const parsed = await getAi().parseRemittanceText(text, family.senderCurrency);
  if (!parsed) back("/app/income", "Couldn't find an amount in that text. Please enter it manually.");
  const q = new URLSearchParams();
  if (parsed.amountCentavos) q.set("amount", (parsed.amountCentavos / 100).toFixed(2));
  if (parsed.foreignAmount) q.set("foreignAmount", String(parsed.foreignAmount));
  if (parsed.foreignCurrency) q.set("foreignCurrency", parsed.foreignCurrency);
  if (parsed.fxRate) q.set("fxRate", String(parsed.fxRate));
  if (parsed.channel) q.set("channel", parsed.channel);
  if (parsed.reference) q.set("reference", parsed.reference);
  q.set("parsed", "1");
  redirect(`/app/income?${q.toString()}`);
}

/** Reads the income form fields shared by add and edit. */
async function incomeFields(fd: FormData, familyId: string, back_: string, keepDate?: Date) {
  const amount = pesosToCentavos(str(fd, "amount"));
  if (!amount || amount <= 0) back(back_, "Please enter an amount in pesos.");
  const foreignAmount = str(fd, "foreignAmount") ? Number(str(fd, "foreignAmount").replace(/,/g, "")) : null;
  const fxRate = str(fd, "fxRate") ? Number(str(fd, "fxRate")) : null;
  const sentAt = str(fd, "sentAt") ? phDateFromInput(str(fd, "sentAt"), keepDate) : keepDate ?? new Date();
  if (!sentAt) back(back_, "Please pick a valid date that isn't in the future.");
  return {
    amountCentavos: amount,
    kind: (["padala", "salary", "business", "other"] as const).find((k) => k === str(fd, "kind")) ?? "salary",
    foreignAmount: Number.isFinite(foreignAmount) ? foreignAmount : null,
    foreignCurrency: str(fd, "foreignCurrency").toUpperCase() || null,
    fxRate: Number.isFinite(fxRate) ? fxRate : null,
    channel: str(fd, "channel") || null,
    reference: str(fd, "reference") || null,
    note: str(fd, "note") || null,
    sentAt,
    accountId: await ownAccountId(familyId, str(fd, "accountId")),
  };
}

export async function addRemittanceAction(fd: FormData) {
  const { db, family, member } = await requireFamily();
  const fields = await incomeFields(fd, family.id, "/app/income");
  await addRemittance(db, {
    ...fields,
    familyId: family.id,
    senderMemberId: member.role === "sender" ? member.id : null,
    source: str(fd, "source") === "text" ? "text" : "manual",
  });
  revalidatePath("/app");
  redirect("/app/income?ok=1");
}

export async function updateRemittanceAction(fd: FormData) {
  const { db, family } = await requireFamily();
  const id = str(fd, "id");
  const existing = await getRemittance(db, family.id, id);
  if (!existing) back("/app/income", "That income entry no longer exists.");
  const fields = await incomeFields(fd, family.id, `/app/income?edit=${id}`, existing.sentAt);
  await updateRemittance(db, family.id, id, fields);
  revalidatePath("/app");
  redirect("/app/income?ok=updated");
}

export async function deleteRemittanceAction(fd: FormData) {
  const { db, family } = await requireFamily();
  if (!(await deleteRemittance(db, family.id, str(fd, "id")))) back("/app/income", "That income entry no longer exists.");
  revalidatePath("/app");
  redirect("/app/income?ok=deleted");
}

// ---------- Expenses ----------

export async function quickExpenseAction(fd: FormData) {
  const { db, family, member } = await requireFamily();
  const parsed = await getAi().parseExpenseText(str(fd, "text"));
  if (!parsed) back("/app/expenses", "Couldn't find an amount. Example: \"500 electricity\"");
  await addExpense(db, {
    familyId: family.id,
    memberId: member.id,
    bucketKind: parsed.suggestedBucket,
    amountCentavos: parsed.amountCentavos,
    category: parsed.category,
    note: parsed.note,
    source: "text",
    accountId: await ownAccountId(family.id, str(fd, "accountId")),
  });
  revalidatePath("/app");
  redirect("/app/expenses?ok=1");
}

/** Reads the expense form fields shared by add and edit. */
async function expenseFields(fd: FormData, familyId: string, back_: string, keepDate?: Date) {
  const amount = pesosToCentavos(str(fd, "amount"));
  if (!amount || amount <= 0) back(back_, "Please enter an amount in pesos.");
  const category = str(fd, "category");
  if (!category) back(back_, "Please choose a category.");
  const spentAt = str(fd, "spentAt") ? phDateFromInput(str(fd, "spentAt"), keepDate) : keepDate ?? new Date();
  if (!spentAt) back(back_, "Please pick a valid date that isn't in the future.");
  return {
    amountCentavos: amount,
    bucketId: str(fd, "bucketId"),
    category,
    note: str(fd, "note") || null,
    spentAt,
    accountId: await ownAccountId(familyId, str(fd, "accountId")),
  };
}

export async function addExpenseAction(fd: FormData) {
  const { db, family, member } = await requireFamily();
  const fields = await expenseFields(fd, family.id, "/app/expenses");
  await addExpense(db, { ...fields, familyId: family.id, memberId: member.id });
  revalidatePath("/app");
  redirect("/app/expenses?ok=1");
}

export async function updateExpenseAction(fd: FormData) {
  const { db, family } = await requireFamily();
  const id = str(fd, "id");
  const existing = await getExpense(db, family.id, id);
  if (!existing) back("/app/expenses", "That expense no longer exists.");
  const backTo = `/app/expenses?edit=${id}`;
  const fields = await expenseFields(fd, family.id, backTo, existing.spentAt);
  try {
    await updateExpense(db, family.id, id, fields);
  } catch (e) {
    back(backTo, e instanceof Error ? e.message : "Could not save.");
  }
  revalidatePath("/app");
  redirect("/app/expenses?ok=updated");
}

export async function deleteExpenseAction(fd: FormData) {
  const { db, family } = await requireFamily();
  if (!(await deleteExpense(db, family.id, str(fd, "id")))) back("/app/expenses", "That expense no longer exists.");
  revalidatePath("/app");
  redirect("/app/expenses?ok=deleted");
}

// ---------- Requests (hingi) ----------

export async function createRequestAction(fd: FormData) {
  const { db, family, member } = await requireFamily();
  const amount = pesosToCentavos(str(fd, "amount"));
  if (!amount || amount <= 0) back("/app/requests", "Please enter an amount in pesos.");
  const reason = str(fd, "reason");
  if (reason.length < 3) back("/app/requests", "Please say what the request is for.");
  await createRequest(db, getAi(), {
    familyId: family.id,
    requesterMemberId: member.id,
    amountCentavos: amount,
    category: str(fd, "category") || "Iba pa (Other)",
    reason,
  });
  revalidatePath("/app");
  redirect("/app/requests?ok=1");
}

export async function decideRequestAction(fd: FormData) {
  const { db, family, member } = await requireFamily();
  if (!canDecide(member.role)) back("/app/requests", "Only the person sending money or managing the household can approve.");
  const decision = str(fd, "decision");
  const bucketKind = str(fd, "bucketKind");
  try {
    await decideRequest(db, {
      familyId: family.id,
      requestId: str(fd, "requestId"),
      deciderMemberId: member.id,
      approve: decision === "approve",
      note: str(fd, "note") || null,
      bucketKind: bucketKind === "needs" || bucketKind === "emergency" || bucketKind === "goal" ? bucketKind : undefined,
    });
  } catch (e) {
    back("/app/requests", e instanceof Error ? e.message : "Could not save.");
  }
  revalidatePath("/app");
  redirect("/app/requests");
}

// ---------- Plan ----------

export async function updatePlanAction(fd: FormData) {
  const { db, family, member } = await requireFamily();
  if (!canDecide(member.role)) back("/app/plan", "Only the person sending money or managing the household can change the plan.");
  const balances = await getBalances(db, family.id);
  const updates = balances.map((b) => {
    const target = str(fd, `target_${b.id}`);
    return {
      id: b.id,
      splitPct: Number(str(fd, `split_${b.id}`)),
      targetCentavos: target ? pesosToCentavos(target) : null,
      name: str(fd, `name_${b.id}`) || undefined,
    };
  });
  const err = validateSplit(updates.map((u) => u.splitPct));
  if (err) back("/app/plan", err);
  await updatePlan(db, family.id, updates);
  revalidatePath("/app");
  redirect("/app/plan?ok=1");
}

export async function messengerCodeAction() {
  const { db, member } = await requireFamily();
  const code = await createLinkCode(db, member.id);
  redirect(`/app/plan?linkCode=${code}`);
}

// ---------- Bills ----------

export async function addBillAction(fd: FormData) {
  const { db, family } = await requireFamily();
  const amount = pesosToCentavos(str(fd, "amount"));
  const dueDay = Number(str(fd, "dueDay"));
  const frequency = (["monthly", "quarterly", "yearly"] as const).find((f) => f === str(fd, "frequency")) ?? "monthly";
  const startMonth = isMonthKey(str(fd, "startMonth")) ? str(fd, "startMonth") : monthKey();
  if (!str(fd, "name")) back("/app/bills", "Please enter the bill name.");
  if (!amount || amount <= 0) back("/app/bills", "Please enter the usual bill amount.");
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) back("/app/bills", "Due day must be a day from 1 to 31.");
  await addBill(db, {
    familyId: family.id,
    name: str(fd, "name"),
    category: str(fd, "category") || "Iba pa (Other)",
    amountCentavos: amount,
    dueDay,
    frequency,
    startMonth,
  });
  revalidatePath("/app");
  redirect("/app/bills?ok=1");
}

export async function payBillAction(fd: FormData) {
  const { db, family, member } = await requireFamily();
  const period = isMonthKey(str(fd, "period")) ? str(fd, "period") : monthKey();
  const amount = str(fd, "amount") ? pesosToCentavos(str(fd, "amount")) : undefined;
  if (amount === null) back(`/app/bills`, "That amount isn't valid.");
  try {
    await payBill(db, { familyId: family.id, billId: str(fd, "billId"), memberId: member.id, period, amountCentavos: amount });
  } catch (e) {
    back("/app/bills", e instanceof Error ? e.message : "Could not save.");
  }
  revalidatePath("/app");
  redirect(`/app/bills?month=${period}`);
}

export async function unpayBillAction(fd: FormData) {
  const { db, family } = await requireFamily();
  const period = isMonthKey(str(fd, "period")) ? str(fd, "period") : monthKey();
  await unpayBill(db, { familyId: family.id, billId: str(fd, "billId"), period });
  revalidatePath("/app");
  redirect(`/app/bills?month=${period}`);
}

export async function toggleBillAction(fd: FormData) {
  const { db, family } = await requireFamily();
  await setBillActive(db, family.id, str(fd, "billId"), str(fd, "active") === "1");
  revalidatePath("/app");
  redirect("/app/bills");
}

// ---------- Savings goals ----------

export async function createGoalAction(fd: FormData) {
  const { db, family } = await requireFamily();
  const target = pesosToCentavos(str(fd, "target"));
  if (!str(fd, "name")) back("/app/goals", "Please enter a goal name.");
  if (!target || target <= 0) back("/app/goals", "Please enter a target amount.");
  const date = str(fd, "targetDate");
  const group = str(fd, "group");
  await createGoal(db, {
    familyId: family.id,
    name: str(fd, "name"),
    targetCentavos: target,
    targetDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    group: group in GOAL_GROUPS ? group : null,
  });
  redirect("/app/goals?ok=1");
}

export async function contributeGoalAction(fd: FormData) {
  const { db, family } = await requireFamily();
  const amount = pesosToCentavos(str(fd, "amount"));
  if (!amount || amount <= 0) back("/app/goals", "Please enter an amount.");
  const sign = str(fd, "direction") === "out" ? -1 : 1;
  try {
    await contributeToGoal(db, { familyId: family.id, goalId: str(fd, "goalId"), amountCentavos: sign * amount, note: str(fd, "note") || null });
  } catch (e) {
    back("/app/goals", e instanceof Error ? e.message : "Could not save.");
  }
  revalidatePath("/app");
  redirect("/app/goals");
}

export async function archiveGoalAction(fd: FormData) {
  const { db, family } = await requireFamily();
  await setGoalArchived(db, family.id, str(fd, "goalId"), str(fd, "archived") === "1");
  redirect("/app/goals");
}

// ---------- Budgets ----------

export async function saveBudgetsAction(fd: FormData) {
  const { db, family, member } = await requireFamily();
  if (!canDecide(member.role)) back("/app/budget", "Only the person managing the household can change the budget.");
  const limits: Record<string, number | null> = {};
  for (const c of EXPENSE_CATEGORIES) {
    const raw = str(fd, `limit_${c}`);
    if (!raw) {
      limits[c] = null;
      continue;
    }
    const v = pesosToCentavos(raw);
    if (v === null) back("/app/budget", `The amount for ${c} isn't valid.`);
    limits[c] = v;
  }
  await setBudgetLimits(db, family.id, limits);
  revalidatePath("/app");
  redirect("/app/budget?ok=1");
}

// ---------- Accounts & credit cards ----------

export async function createAccountAction(fd: FormData) {
  const { db, family } = await requireFamily();
  const type = (["bank", "ewallet", "credit_card", "cash"] as const).find((t) => t === str(fd, "type")) as AccountType | undefined;
  if (!type) back("/app/accounts", "Please choose an account type.");
  if (!str(fd, "name")) back("/app/accounts", "Please name the account, e.g. UnionBank savings.");
  const day = (k: string) => (str(fd, k) ? Number(str(fd, k)) : null);
  const limit = str(fd, "creditLimit") ? pesosToCentavos(str(fd, "creditLimit")) : null;
  try {
    await createAccount(db, {
      familyId: family.id,
      name: str(fd, "name"),
      type,
      institution: str(fd, "institution") || null,
      last4: str(fd, "last4") || null,
      creditLimitCentavos: limit,
      statementDay: day("statementDay"),
      dueDay: day("dueDay"),
    });
  } catch (e) {
    back("/app/accounts", e instanceof Error ? e.message : "Could not save.");
  }
  revalidatePath("/app");
  redirect("/app/accounts?ok=1");
}

export async function toggleAccountAction(fd: FormData) {
  const { db, family } = await requireFamily();
  await setAccountActive(db, family.id, str(fd, "accountId"), str(fd, "active") === "1");
  redirect("/app/accounts");
}

export async function payCardAction(fd: FormData) {
  const { db, family } = await requireFamily();
  const amount = pesosToCentavos(str(fd, "amount"));
  if (!amount || amount <= 0) back("/app/accounts", "Please enter the payment amount.");
  try {
    await payCard(db, {
      familyId: family.id,
      cardId: str(fd, "cardId"),
      fromAccountId: await ownAccountId(family.id, str(fd, "fromAccountId")),
      amountCentavos: amount,
    });
  } catch (e) {
    back("/app/accounts", e instanceof Error ? e.message : "Could not save.");
  }
  revalidatePath("/app");
  redirect("/app/accounts?paid=1");
}

// ---------- Statement import ----------

export async function uploadStatementAction(fd: FormData) {
  const { db, family } = await requireFamily();
  const accountId = str(fd, "accountId");
  const backTo = `/app/import?account=${encodeURIComponent(accountId)}`;
  const account = await getAccount(db, family.id, accountId);
  if (!account) back("/app/import", "Choose which account this statement is for.");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) back(backTo, "Choose a statement file (CSV or PDF).");
  if (file.size > 10 * 1024 * 1024) back(backTo, "That file is over 10 MB. Try a single month's statement.");
  const kind = account.type === "credit_card" ? "card" : "bank";
  const name = file.name || "statement";
  const bytes = new Uint8Array(await file.arrayBuffer());
  let lines;
  try {
    if (/\.pdf$/i.test(name) || file.type === "application/pdf") {
      lines = parsePdfLines(await pdfToLines(bytes, String(fd.get("password") ?? "")), kind);
    } else {
      lines = parseCsvStatement(new TextDecoder().decode(bytes), kind);
    }
  } catch (e) {
    if (e instanceof PdfPasswordError) {
      back(backTo + "&needsPassword=1", e.reason === "wrong" ? "That password didn't open the PDF. Choose the file again and re-enter the password." : "This PDF is password-protected. Choose the file again and enter its password (your bank's statement email usually says what it is).");
    }
    back(backTo, e instanceof Error ? e.message : "Couldn't read that file.");
  }
  if (!lines.length) {
    back(backTo, "No transactions found in that file. If it's a PDF, try the CSV export from online banking, or send a redacted sample so the reader can be tuned.");
  }
  const rows = await buildImportRows(db, family.id, account, lines);
  const batch = await createImportBatch(db, { familyId: family.id, accountId: account.id, fileName: name, rows });
  redirect(`/app/import/${batch.id}`);
}

export async function commitImportAction(fd: FormData) {
  const { db, family, member } = await requireFamily();
  const batchId = str(fd, "batchId");
  const batch = await getImportBatch(db, family.id, batchId);
  if (!batch) back("/app/import", "This import has expired. Please upload the statement again.");
  const decisions = new Map<number, RowDecision>();
  const actions: ImportAction[] = ["expense", "income", "card_payment", "refund", "skip"];
  for (const row of batch.rows) {
    const a = str(fd, `action_${row.i}`) as ImportAction;
    const ik = str(fd, `incomeKind_${row.i}`);
    decisions.set(row.i, {
      include: fd.get(`include_${row.i}`) === "on",
      action: actions.includes(a) ? a : undefined,
      category: str(fd, `category_${row.i}`) || undefined,
      incomeKind: ik in INCOME_KINDS ? (ik as IncomeKind) : undefined,
      cardId: (await ownAccountId(family.id, str(fd, `cardId_${row.i}`))) ?? undefined,
    });
  }
  let res;
  try {
    res = await commitImport(db, { familyId: family.id, batchId, memberId: member.id, decisions });
  } catch (e) {
    back(`/app/import/${batchId}`, e instanceof Error ? e.message : "Could not save.");
  }
  revalidatePath("/app");
  const q = new URLSearchParams({ imported: "1", e: String(res.expenses), i: String(res.income), p: String(res.payments), r: String(res.refunds), s: String(res.skipped) });
  redirect(`/app/accounts?${q}`);
}

export async function discardImportAction(fd: FormData) {
  const { db, family } = await requireFamily();
  await discardImportBatch(db, family.id, str(fd, "batchId"));
  redirect("/app/accounts");
}

// ---------- Reminders & notifications ----------

export async function savePushSubscriptionAction(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent: string) {
  const user = await requireUser();
  if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) return { ok: false };
  const db = await getDb();
  await db
    .insert(schema.pushSubscriptions)
    .values({ userId: user.id, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent: userAgent.slice(0, 200) })
    .onConflictDoUpdate({ target: schema.pushSubscriptions.endpoint, set: { userId: user.id, p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
  revalidatePath("/app/reminders");
  return { ok: true };
}

export async function removePushSubscriptionAction(endpoint: string) {
  const user = await requireUser();
  const db = await getDb();
  await db
    .delete(schema.pushSubscriptions)
    .where(and(eq(schema.pushSubscriptions.endpoint, endpoint), eq(schema.pushSubscriptions.userId, user.id)));
  revalidatePath("/app/reminders");
  return { ok: true };
}

export async function saveReminderPrefsAction(fd: FormData) {
  const { db, member } = await requireFamily();
  await savePrefs(db, member.id, {
    pushEnabled: fd.get("pushEnabled") === "on",
    emailEnabled: fd.get("emailEnabled") === "on",
    billReminders: fd.get("billReminders") === "on",
    cardReminders: fd.get("cardReminders") === "on",
  });
  redirect("/app/reminders?ok=1");
}

export async function sendTestReminderAction() {
  const { db, user } = await requireFamily();
  const subs = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, user.id));
  let pushed = 0;
  for (const sub of subs) {
    const r = await liveSenders.push(sub, { title: "Test reminder", body: "Push notifications are working. You'll hear from us 5 days before each bill is due.", url: "/app/bills", tag: "test" });
    if (r === "sent") pushed++;
    if (r === "gone") await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, sub.id));
  }
  const mailed = await liveSenders.email(
    user.email,
    `${APP_NAME}: test reminder`,
    "Reminders are working. You'll get an email 5 days before each bill is due, on the due date, and the day after if it's still unpaid.",
    "<p>Reminders are working. You'll get an email 5 days before each bill is due, on the due date, and the day after if it's still unpaid.</p>",
  );
  const parts = [
    subs.length ? `${pushed} of ${subs.length} phone${subs.length > 1 ? "s" : ""} notified` : "no phone set up yet",
    mailed === "sent" ? `email sent to ${user.email}` : mailed === "off" ? "email isn't set up on the server yet" : "email failed",
  ];
  redirect(`/app/reminders?test=${encodeURIComponent(parts.join(", "))}`);
}
