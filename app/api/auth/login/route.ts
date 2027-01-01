import { NextResponse } from "next/server";
import {
  attachSessionCookie,
  createSessionToken,
  isCrossOriginWrite,
} from "@/services/database-auth/auth";
import { getDb, verifyPasswordAsync } from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import { issueVerificationChallenge } from "@/services/database-auth/verification";

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false, message: "Forbidden origin." }, { status: 403 });
  }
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
    const identifier = (body.email ?? "").trim().toLowerCase();
    const password = body.password ?? "";

    if (!identifier || identifier.length > 120 || !password || password.length > 128) {
      return NextResponse.json(
        { ok: false, message: "Incorrect email/username or password." },
        { status: 401 }
      );
    }

    const db = await getDb();
    const normalizedHandle = identifier.startsWith("@") ? identifier : `@${identifier}`;
    const user = await db.get<{
      id: string;
      email: string;
      password_hash: string;
      name: string;
      handle: string;
      role: string;
      avatar_url: string;
      email_verified: number;
    }>(
      `SELECT id, email, password_hash, name, handle, role, avatar_url, COALESCE(email_verified, 1) AS email_verified
       FROM users
       WHERE lower(email) = lower(?) OR lower(handle) = lower(?)`,
      identifier,
      normalizedHandle
    );

    if (!user || !(await verifyPasswordAsync(password, user.password_hash))) {
      return NextResponse.json(
        { ok: false, message: "Incorrect email/username or password." },
        { status: 401 }
      );
    }

    const settings = await db.get<{ two_factor_otp: number }>(
      "SELECT two_factor_otp FROM user_settings WHERE user_id = ?",
      user.id
    );

    const needsVerification =
      Number(user.email_verified) === 0 || Boolean(settings?.two_factor_otp ?? 1);

    if (needsVerification) {
      const purpose = Number(user.email_verified) === 0 ? "signup_verify" : "login_2fa";
      const challenge = await issueVerificationChallenge(
        db,
        user.id,
        user.email,
        purpose
      );
      if (!challenge.ok) {
        return NextResponse.json(
          { ok: false, message: challenge.error },
          { status: 503 }
        );
      }
      return NextResponse.json({
        ok: true,
        requiresVerification: true,
        purpose,
        challengeId: challenge.challengeId,
        maskedEmail: challenge.maskedEmail,
        handle: user.handle,
      });
    }

    const token = await createSessionToken(user.id);
    const res = NextResponse.json({
      ok: true,
      requiresVerification: false,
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
