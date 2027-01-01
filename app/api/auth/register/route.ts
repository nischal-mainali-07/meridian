import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { isCrossOriginWrite } from "@/services/database-auth/auth";
import { getDb, hashPasswordAsync } from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import { issueVerificationChallenge } from "@/services/database-auth/verification";
import { generateAvatarDataUrl, sanitizeText } from "@/shared/utils/security";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{1,22}[a-z0-9])?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false, message: "Forbidden origin." }, { status: 403 });
  }
  const rl = checkRateLimit(request, "register", 6, 10 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: `Too many signup attempts. Please wait ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
      name?: string;
      handle?: string;
    };

    const email = (body.email ?? "").trim().toLowerCase();
    const password = body.password ?? "";
    const name = sanitizeText(body.name ?? "", 40);
    const cleaned = (body.handle ?? "")
      .trim()
      .replace(/^@+/, "")
      .toLowerCase();

    if (!name) {
      return NextResponse.json(
        { ok: false, message: "Please enter your name." },
        { status: 400 }
      );
    }

    if (cleaned.length < 3 || cleaned.length > 24 || !USERNAME_RE.test(cleaned)) {
      return NextResponse.json(
        {
          ok: false,
          message:
            "Username must be 3–24 characters using letters, numbers, dot (.), underscore (_), or hyphen (-), starting and ending with a letter or number.",
        },
        { status: 400 }
      );
    }

    if (email.length > 120 || !EMAIL_RE.test(email)) {
      return NextResponse.json(
        { ok: false, message: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    if (password.length < 6 || password.length > 128) {
      return NextResponse.json(
        { ok: false, message: "Password must be between 6 and 128 characters." },
        { status: 400 }
      );
    }

    const handle = `@${cleaned}`;
    const db = await getDb();

    const emailExists = await db.get<{ handle: string }>(
      "SELECT handle FROM users WHERE lower(email) = lower(?)",
      email
    );
    if (emailExists) {
      return NextResponse.json(
        {
          ok: false,
          message: `An account (${emailExists.handle}) already uses this email. Use "Forgot password?" on Sign In to recover it.`,
        },
        { status: 409 }
      );
    }

    const handleExists = await db.get(
      "SELECT id FROM users WHERE lower(handle) = lower(?)",
      handle
    );
    if (handleExists) {
      return NextResponse.json(
        { ok: false, message: `${handle} is already taken. Please pick another username.` },
        { status: 409 }
      );
    }

    const userId = `user-${crypto.randomUUID()}`;
    const now = Date.now();
    const defaultAvatar = generateAvatarDataUrl(name, "#eb6a52");
    const passwordHash = await hashPasswordAsync(password);

    await db.batch([
      {
        sql: `INSERT INTO users (id, email, password_hash, name, handle, role, bio, avatar_url, posts_count, followers_count, following_count, protected_mode, layout_mode, drift_theme, drift_enabled, email_verified, created_at)
              VALUES (?, ?, ?, ?, ?, 'CREATOR', ?, ?, 0, '0', 0, 1, 'messy', 'water', 1, 0, ?)`,
        args: [
          userId,
          email,
          passwordHash,
          name,
          handle,
          "Welcome to my Meridian profile. Click Edit to personalize your photos and theme.",
          defaultAvatar,
          now,
        ],
      },
      {
        sql: `INSERT INTO postcards (id, owner_id, title, location, image_url, accent_color, glow_color, position)
              VALUES (?, ?, 'Crimson Dusk', 'MARRAKESH', 'https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=900&q=80', '#eb6a52', '#6e2920', 0)`,
        args: [`pc-${crypto.randomUUID()}`, userId],
      },
      {
        sql: `INSERT INTO albums (id, owner_id, name, position) VALUES (?, ?, 'Highlights', 0)`,
        args: [`alb-${crypto.randomUUID()}`, userId],
      },
      {
        sql: `INSERT INTO user_settings (user_id) VALUES (?)`,
        args: [userId],
      },
    ]);

    const challenge = await issueVerificationChallenge(
      db,
      userId,
      email,
      "signup_verify"
    );

    if (!challenge.ok) {
      await db.run("DELETE FROM users WHERE id = ?", userId);
      return NextResponse.json(
        { ok: false, message: challenge.error },
        { status: 503 }
      );
    }

    return NextResponse.json({
      ok: true,
      requiresVerification: true,
      purpose: "signup_verify",
      challengeId: challenge.challengeId,
      maskedEmail: challenge.maskedEmail,
      handle,
    });
  } catch {
    return NextResponse.json(
      { ok: false, message: "Could not create your account right now." },
      { status: 500 }
    );
  }
}
