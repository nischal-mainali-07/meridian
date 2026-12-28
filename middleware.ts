import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "meridian_session";
const PUBLIC_PATHS = ["/login", "/api/", "/embed/"];
const TOKEN_FORMAT_RE = /^[a-f0-9]{64}$/;

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    PUBLIC_PATHS.some((p) => pathname.startsWith(p))
  ) {
    return NextResponse.next();
  }

  const rawToken = request.cookies.get(SESSION_COOKIE)?.value ?? "";
  if (!TOKEN_FORMAT_RE.test(rawToken)) {
    const loginUrl = new URL("/login", request.url);
    const res = NextResponse.redirect(loginUrl);
    if (rawToken) {
      res.cookies.delete(SESSION_COOKIE);
    }
    return res;
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api/|embed/|_next/static|_next/image|favicon.ico).*)"],
};
