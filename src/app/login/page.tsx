import { Suspense } from "react";

export const metadata = { title: "Sign in · Command Center" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[1360px] flex-col px-5 sm:px-8">
      <header className="flex items-center gap-3 border-b border-rule-strong py-4">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
          <rect x="0.75" y="0.75" width="14.5" height="14.5" fill="none" stroke="var(--ink)" strokeWidth="1.5" />
          <rect x="5.5" y="5.5" width="5" height="5" fill="var(--ink)" />
        </svg>
        <span className="text-[15px] font-semibold tracking-[-0.01em]">Command Center</span>
      </header>

      <div className="flex flex-1 items-start pt-[14vh]">
        <form action="/api/login" method="post" className="w-full max-w-[360px]">
          <div className="label">Private</div>
          <h1 className="mt-2 text-[30px] leading-tight font-semibold tracking-[-0.02em]">Sign in</h1>
          <p className="mt-2 text-ink-2">Uptime, databases, CI and seed activity for MediNexus, LogBase, Duologue AI and the portfolio.</p>

          <label htmlFor="password" className="label mt-8 block">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            required
            autoFocus
            autoComplete="current-password"
            className="mt-2 h-10 w-full border-0 border-b border-ink bg-transparent px-0 text-[15px] outline-none focus:border-b-2 focus-visible:outline-none"
          />
          <Suspense fallback={null}>
            <LoginError searchParams={searchParams} />
          </Suspense>
          <button type="submit" className="mt-6 h-10 w-full bg-ink text-[14px] font-medium text-paper transition-opacity hover:opacity-85">
            Sign in
          </button>
        </form>
      </div>
    </main>
  );
}

async function LoginError({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { error } = await searchParams;
  if (!error) return null;
  return (
    <p className="mt-3 flex items-baseline gap-2 text-[13px]" role="alert">
      <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden className="shrink-0">
        <rect x=".6" y=".6" width="8.8" height="8.8" fill="var(--status-critical)" />
      </svg>
      {error === "config" ? "DASHBOARD_PASSWORD is not set on the server." : "That password isn't right."}
    </p>
  );
}
