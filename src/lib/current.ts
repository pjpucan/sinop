import "server-only";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireUser } from "./auth";
import { getMembership } from "./family";

/** The signed-in user plus their family; redirects to login or onboarding when missing. */
export async function requireFamily() {
  const user = await requireUser();
  const db = await getDb();
  const m = await getMembership(db, user.id);
  if (!m) redirect("/onboarding");
  return { db, user, member: m.member, family: m.family };
}

export function canDecide(role: string) {
  return role === "sender" || role === "manager";
}
