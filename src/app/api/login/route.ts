import { NextResponse, type NextRequest } from "next/server";
import { createSession, safeEqual, SESSION_COOKIE } from "@/lib/session";

export async function POST(request: NextRequest) {
  const form = await request.formData();
  const password = String(form.get("password") ?? "");
  const expected = process.env.DASHBOARD_PASSWORD;

  if (!expected) {
    return NextResponse.redirect(new URL("/login?error=config", request.url), 303);
  }
  if (!safeEqual(password, expected)) {
    // Small fixed delay blunts online guessing.
    await new Promise((r) => setTimeout(r, 800));
    return NextResponse.redirect(new URL("/login?error=1", request.url), 303);
  }

  const { token, maxAge } = await createSession();
  const res = NextResponse.redirect(new URL("/", request.url), 303);
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge,
  });
  return res;
}
