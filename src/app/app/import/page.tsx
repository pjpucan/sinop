import Link from "next/link";
import { uploadStatementAction } from "../../actions";
import { Flash, PageTitle } from "@/components/ui";
import { requireFamily } from "@/lib/current";
import { ACCOUNT_TYPE_LABEL, listAccounts } from "@/lib/accounts";

type SP = Promise<{ error?: string; account?: string; needsPassword?: string }>;

export default async function ImportStatement({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { db, family } = await requireFamily();
  const accounts = (await listAccounts(db, family.id)).filter((a) => a.type !== "cash");

  return (
    <>
      <PageTitle title="Import a statement" sub="Upload a bank, e-wallet or credit card statement. You'll review every line before anything is saved." />
      <Flash error={sp.error} />

      {accounts.length === 0 ? (
        <section className="card">
          <p>First add the account or credit card this statement belongs to.</p>
          <Link href="/app/accounts" className="btn mt-3 w-full">Add an account</Link>
        </section>
      ) : (
        <section className="card">
          <form action={uploadStatementAction} className="space-y-4">
            <div>
              <label className="label" htmlFor="accountId">Statement for</label>
              <select className="input" id="accountId" name="accountId" defaultValue={sp.account}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}{a.last4 ? ` ··${a.last4}` : ""} ({ACCOUNT_TYPE_LABEL[a.type]})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="file">Statement file</label>
              <input className="input" id="file" name="file" type="file" accept=".csv,.pdf,text/csv,application/pdf" required />
            </div>
            <div>
              <label className="label" htmlFor="password">PDF password {sp.needsPassword ? "(needed)" : "(if any)"}</label>
              <input className={`input ${sp.needsPassword ? "ring-2 ring-amber-300" : ""}`} id="password" name="password" type="password" autoComplete="off" />
              <p className="muted mt-1">Used once to open the file, never saved.</p>
            </div>
            <button className="btn w-full">Read statement</button>
          </form>
        </section>
      )}

      <section className="card mt-4 text-sm leading-relaxed">
        <h2 className="font-semibold">Tips</h2>
        <ul className="mt-2 space-y-1.5 text-stone-700">
          <li>• <b>CSV works best.</b> In online banking, look for Download or Export on your transaction history.</li>
          <li>• <b>PDF e-statements work too</b>, including password-protected credit card statements.</li>
          <li>• <b>Card payments are detected</b> on both the bank and card statements and saved as transfers, so nothing is counted twice.</li>
          <li>• <b>Importing the same file again is safe.</b> Lines already saved are flagged and left unticked.</li>
          <li>• The file itself isn&apos;t kept. The lines wait for your review for up to a day, then are deleted.</li>
        </ul>
      </section>
    </>
  );
}
