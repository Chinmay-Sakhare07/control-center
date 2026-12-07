import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, verifySession } from "./session";

/** Server-side gate for pages and server actions (the proxy is only an optimistic check). */
export async function requireSession(): Promise<void> {
  const store = await cookies();
  if (!(await verifySession(store.get(SESSION_COOKIE)?.value))) redirect("/login");
}
