import Link from "next/link";
import { loginAction } from "../actions";
import { Flash } from "@/components/ui";
import { APP_NAME } from "@/lib/config";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto max-w-sm px-6 py-12">
      <p className="text-sm font-semibold text-brand-600">{APP_NAME}</p>
      <h1 className="mt-1 mb-6 text-2xl font-bold">Log in</h1>
      <Flash error={error} />
      <form action={loginAction} className="space-y-4">
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" required autoComplete="email" />
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input className="input" id="password" name="password" type="password" required autoComplete="current-password" />
        </div>
        <button className="btn w-full">Log in</button>
      </form>
      <p className="muted mt-6">No account yet? <Link href="/signup" className="font-semibold text-brand-700">Create one</Link></p>
    </main>
  );
}
