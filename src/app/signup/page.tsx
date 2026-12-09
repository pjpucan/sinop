import Link from "next/link";
import { signupAction } from "../actions";
import { Flash } from "@/components/ui";
import { APP_NAME } from "@/lib/config";

export default async function Signup({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto max-w-sm px-6 py-12">
      <p className="text-sm font-semibold text-brand-600">{APP_NAME}</p>
      <h1 className="mt-1 mb-6 text-2xl font-bold">Create an account</h1>
      <Flash error={error} />
      <form action={signupAction} className="space-y-4">
        <div>
          <label className="label" htmlFor="name">Name</label>
          <input className="input" id="name" name="name" required autoComplete="name" />
        </div>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" required autoComplete="email" />
        </div>
        <div>
          <label className="label" htmlFor="password">Password (8+ characters)</label>
          <input className="input" id="password" name="password" type="password" minLength={8} required autoComplete="new-password" />
        </div>
        <button className="btn w-full">Create account</button>
      </form>
      <p className="muted mt-6">Already have an account? <Link href="/login" className="font-semibold text-brand-700">Log in</Link></p>
    </main>
  );
}
