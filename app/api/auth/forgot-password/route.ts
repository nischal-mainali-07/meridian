import { NextResponse } from "next/server";
import {
  attachSessionCookie,
  createSessionToken,
  isCrossOriginWrite,
} from "@/services/database-auth/auth";
import { getDb, hashPasswordAsync, runInTransaction } from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import {
  issueVerificationChallenge,
  verifyChallengeCode,
} from "@/services/database-auth/verification";

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false, message: "Forbidden origin." }, { status: 403 });
  }
  const rl = checkRateLimit(request, "forgot_password", 8, 5 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: `Too many recovery requests. Try again in ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      action?: "request" | "reset";
      identifier?: string;
      challengeId?: string;
      code?: string;
      newPassword?: string;
    };

    const db = getDb();

    if (body.action === "request") {
      const raw = (body.identifier ?? "").trim().toLowerCase();
      if (!raw || raw.length > 120) {
        return NextResponse.json(
          { ok: false, message: "Enter your account email or @username." },
          { status: 400 }
        );
      }

      const asHandle = raw.startsWith("@") ? raw : `@${raw}`;
      const user = db
        .prepare(
          "SELECT id, email, handle FROM users WHERE lower(email) = lower(?) OR lower(handle) = lower(?)"
        )
        .get(raw, asHandle) as { id: string; email: string; handle: string } | undefined;

      if (!user) {
        return NextResponse.json(
          { ok: false, message: "No account found with that email or @username." },
          { status: 404 }
        );
      }

      const challenge = await issueVerificationChallenge(
        db,
        user.id,
        user.email,
        "password_reset"
      );

      if (!challenge.ok) {
        return NextResponse.json(
          { ok: false, message: challenge.error },
          { status: 503 }
        );
      }

      return NextResponse.json({
        ok: true,
        challengeId: challenge.challengeId,
        maskedEmail: challenge.maskedEmail,
        handle: user.handle,
      });
    }

    if (body.action === "reset") {
      const challengeId = (body.challengeId ?? "").trim();
      const newPassword = body.newPassword ?? "";
      if (!challengeId) {
        return NextResponse.json(
          { ok: false, message: "Recovery session missing. Request a new code." },
          { status: 400 }
        );
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        return NextResponse.json(
          { ok: false, message: "New password must be between 6 and 128 characters." },
          { status: 400 }
        );
      }

      const verified = verifyChallengeCode(
        db,
        challengeId,
        "password_reset",
        body.code ?? ""
      );
      if (!verified.ok) {
        return NextResponse.json(
          { ok: false, message: verified.message },
          { status: verified.status }
        );
      }

      const passwordHash = await hashPasswordAsync(newPassword);
      runInTransaction(db, () => {
        db.prepare(
          "UPDATE users SET password_hash = ?, email_verified = 1 WHERE id = ?"
        ).run(passwordHash, verified.userId);
        // Revoke all previous active sessions upon password change
        db.prepare("DELETE FROM sessions WHERE user_id = ?").run(verified.userId);
      });

      const user = db
        .prepare("SELECT id, email, name, handle, role, avatar_url FROM users WHERE id = ?")
        .get(verified.userId) as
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
        handle: user.handle,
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
    }

    return NextResponse.json({ ok: false, message: "Invalid action." }, { status: 400 });
  } catch {
    return NextResponse.json(
      { ok: false, message: "Could not process password recovery." },
      { status: 500 }
    );
  }
}
