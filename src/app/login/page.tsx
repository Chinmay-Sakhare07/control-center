import { Suspense } from "react";

export const metadata = { title: "Sign in · Command Center" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <form action="/api/login" method="post" className="w-full max-w-sm rounded-xl border border-line bg-surface-1 p-6">
        <h1 className="text-lg font-semibold text-ink">Command Center</h1>
        <p className="mt-1 text-sm text-ink-2">Private dashboard. Enter the password.</p>
        <label className="mt-5 block text-xs font-medium text-ink-2" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          required
          autoFocus
          autoComplete="current-password"
          className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm text-ink outline-none focus:border-series-1"
        />
        <Suspense fallback={null}>
          <LoginError searchParams={searchParams} />
        </Suspense>
        <button type="submit" className="mt-4 w-full rounded-lg bg-series-1 px-3 py-2 text-sm font-medium text-white hover:opacity-90">
          Sign in
        </button>
      </form>
    </main>
  );
}

async function LoginError({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { error } = await searchParams;
  if (!error) return null;
  return (
    <p className="mt-2 text-sm text-ink" role="alert">
      ✕ {error === "config" ? "DASHBOARD_PASSWORD is not set on the server." : "Wrong password."}
    </p>
  );
}
