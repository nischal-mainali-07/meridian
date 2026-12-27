import { NextResponse } from "next/server";
import { attachSessionCookie, createSessionToken } from "@/services/database-auth/auth";
import { getDb, verifyPassword } from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";

export async function POST(request: Request) {
  const rl = checkRateLimit(request, "login", 10, 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: `Too many login attempts. Try again in ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
    };
    const email = (body.email ?? "").trim().toLowerCase();
    const password = body.password ?? "";

    if (!email || email.length > 120 || !password || password.length > 128) {
      return NextResponse.json(
        { ok: false, message: "Incorrect email or password." },
        { status: 401 }
      );
    }

    const db = getDb();
    const user = db
      .prepare(
        "SELECT id, email, password_hash, name, handle, role, avatar_url FROM users WHERE lower(email) = lower(?)"
      )
      .get(email) as
      | {
          id: string;
          email: string;
          password_hash: string;
          name: string;
          handle: string;
          role: string;
          avatar_url: string;
        }
      | undefined;

    if (!user || !verifyPassword(password, user.password_hash)) {
      return NextResponse.json(
        { ok: false, message: "Incorrect email or password." },
        { status: 401 }
      );
    }

    const token = createSessionToken(user.id);
    const res = NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        handle: user.handle,
        role: user.role,
        avatarUrl: user.avatar_url,
      },
    });
    attachSessionCookie(res, token, request);
    return res;
  } catch {
    return NextResponse.json(
      { ok: false, message: "Login failed." },
      { status: 500 }
    );
  }
}
