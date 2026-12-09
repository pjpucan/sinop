// Channel-agnostic chat logic for the family bot (Messenger now, Viber later).
// Takes a sender id + text, returns the reply text. No network calls here.
import type { AnyDb } from "@/db";
import type { AiProvider } from "@/ai/types";
import { addExpense, consumeLinkCode, getBalances, getMemberByPsid } from "./family";
import { formatPeso } from "./money";

const HELP = [
  "You can type:",
  "• \"500 electricity\" or \"350 gamot\" to log an expense",
  "• \"balance\" to see what's left",
  "• \"help\" for this list",
].join("\n");

export async function handleBotMessage(db: AnyDb, ai: AiProvider, senderId: string, text: string): Promise<string> {
  const msg = text.trim();
  const link = msg.match(/^link\s+([a-z0-9]{6})$/i);
  if (link) {
    const member = await consumeLinkCode(db, link[1], senderId);
    return member
      ? `Thanks, ${member.displayName}! You're connected.\n\n${HELP}`
      : "That code is invalid or expired. Get a new one in the app (Plan > Connect Messenger).";
  }

  const member = await getMemberByPsid(db, senderId);
  if (!member) {
    return "Hi! To use this, open the app, go to Plan > Connect Messenger, and send \"LINK\" + your code here.";
  }

  if (/^(tulong|help|menu)$/i.test(msg)) return HELP;

  if (/^(magkano|balance|natitira|bal)\b/i.test(msg)) {
    const balances = await getBalances(db, member.familyId);
    return ["What's left now:", ...balances.map((b) => `• ${b.name}: ${formatPeso(b.balanceCentavos)}`)].join("\n");
  }

  const parsed = await ai.parseExpenseText(msg);
  if (parsed) {
    await addExpense(db, {
      familyId: member.familyId,
      memberId: member.id,
      bucketKind: parsed.suggestedBucket,
      amountCentavos: parsed.amountCentavos,
      category: parsed.category,
      note: parsed.note,
      source: "messenger",
    });
    const balances = await getBalances(db, member.familyId);
    const b = balances.find((x) => x.kind === parsed.suggestedBucket);
    return `Logged: ${formatPeso(parsed.amountCentavos)} · ${parsed.category}.${b ? `\nLeft in ${b.name}: ${formatPeso(b.balanceCentavos)}` : ""}`;
  }

  return `Sorry, I didn't get that. ${HELP}`;
}
