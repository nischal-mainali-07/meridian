import { NextResponse } from "next/server";
import {
  attachSessionCookie,
  createSessionToken,
  isCrossOriginWrite,
} from "@/services/database-auth/auth";
import { getDb } from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import {
  issueVerificationChallenge,
  verifyChallengeCode,
  type VerificationPurpose,
} from "@/services/database-auth/verification";

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false, message: "Forbidden origin." }, { status: 403 });
  }
  const rl = checkRateLimit(request, "auth_verify", 15, 5 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: `Too many requests. Please wait ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      action?: "verify" | "resend";
      challengeId?: string;
      purpose?: VerificationPurpose;
      code?: string;
    };

    const challengeId = (body.challengeId ?? "").trim();
    const purpose = body.purpose;
    if (
      !challengeId ||
      (purpose !== "signup_verify" && purpose !== "login_2fa")
    ) {
      return NextResponse.json(
        { ok: false, message: "Invalid verification request." },
        { status: 400 }
      );
    }

    const db = getDb();

    if (body.action === "resend") {
      const existing = db
        .prepare("SELECT user_id FROM auth_verifications WHERE id = ? AND purpose = ?")
        .get(challengeId, purpose) as { user_id: string } | undefined;
      if (!existing) {
        return NextResponse.json(
          { ok: false, message: "Verification session expired. Please sign in again." },
          { status: 400 }
        );
      }

      const user = db
        .prepare("SELECT id, email, handle FROM users WHERE id = ?")
        .get(existing.user_id) as { id: string; email: string; handle: string } | undefined;
      if (!user) {
        return NextResponse.json({ ok: false, message: "Account not found." }, { status: 404 });
      }

      const fresh = await issueVerificationChallenge(db, user.id, user.email, purpose);
      if (!fresh.ok) {
        return NextResponse.json(
          { ok: false, message: fresh.error },
          { status: 503 }
        );
      }
      return NextResponse.json({
        ok: true,
        challengeId: fresh.challengeId,
        maskedEmail: fresh.maskedEmail,
        message: "A fresh 6-digit verification code was sent to your email.",
      });
    }

    const result = verifyChallengeCode(db, challengeId, purpose, body.code ?? "");
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, message: result.message },
        { status: result.status }
      );
    }

    db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(result.userId);

    const user = db
      .prepare(
        "SELECT id, email, name, handle, role, avatar_url FROM users WHERE id = ?"
      )
      .get(result.userId) as
      | {
          id: string;
          email: string;
          name: string;
          handle: string;
          role: string;
          avatar_url: string;
        }
      | undefined;

    if (!user) {
      return NextResponse.json({ ok: false, message: "Account not found." }, { status: 404 });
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
      { ok: false, message: "Verification failed." },
      { status: 500 }
    );
  }
}
