import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type VerificationPurpose = "signup_verify" | "login_2fa" | "password_reset";

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ATTEMPTS = 5;

function getHmacSecret(db: DatabaseSync): string {
  if (process.env.AUTH_PEPPER && process.env.AUTH_PEPPER.length >= 16) {
    return process.env.AUTH_PEPPER;
  }
  const existing = db
    .prepare("SELECT value FROM app_meta WHERE key = 'otp_hmac_secret'")
    .get() as { value: string } | undefined;
  if (existing?.value) return existing.value;

  const generated = crypto.randomBytes(32).toString("hex");
  db.prepare(
    "INSERT INTO app_meta (key, value) VALUES ('otp_hmac_secret', ?) ON CONFLICT(key) DO NOTHING"
  ).run(generated);
  return generated;
}

function hashVerificationCode(
  secret: string,
  userId: string,
  purpose: VerificationPurpose,
  code: string
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${userId}:${purpose}:${code}`)
    .digest("hex");
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${"*".repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

async function tryDeliverEmail(
  email: string,
  purpose: VerificationPurpose,
  code: string
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromAddr = process.env.EMAIL_FROM?.trim() || "Meridian <onboarding@resend.dev>";
  if (!apiKey || process.env.EMAIL_DELIVERY_ENABLED !== "true") {
    return false;
  }

  const subject =
    purpose === "password_reset"
      ? `${code} is your Meridian password recovery code`
      : purpose === "signup_verify"
      ? `${code} — Verify your new Meridian account`
      : `${code} is your Meridian login verification code`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [email],
        subject,
        html: `<div style="font-family:sans-serif;padding:24px;background:#0c0d10;color:#fff;border-radius:16px">
          <h2 style="margin:0 0 12px">Meridian Security Verification</h2>
          <p style="color:#ccc;font-size:14px">Enter this 6-digit verification code within 10 minutes:</p>
          <div style="font-size:32px;letter-spacing:8px;font-weight:700;color:#eb6a52;margin:16px 0">${code}</div>
          <p style="color:#888;font-size:12px">If you did not request this code, you can safely ignore this email.</p>
        </div>`,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function issueVerificationChallenge(
  db: DatabaseSync,
  userId: string,
  email: string,
  purpose: VerificationPurpose
): Promise<{
  challengeId: string;
  maskedEmail: string;
  expiresInSeconds: number;
  deliveredByEmail: boolean;
  previewCode?: string;
}> {
  const now = Date.now();
  // Purge expired challenges and invalidate older challenges of same user + purpose
  db.prepare(
    "DELETE FROM auth_verifications WHERE expires_at < ? OR (user_id = ? AND purpose = ?)"
  ).run(now, userId, purpose);

  const code = String(crypto.randomInt(100000, 1000000));
  const challengeId = `vrf-${crypto.randomUUID()}`;
  const secret = getHmacSecret(db);
  const codeHash = hashVerificationCode(secret, userId, purpose, code);

  db.prepare(
    `INSERT INTO auth_verifications (id, user_id, purpose, code_hash, attempts, expires_at, created_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`
  ).run(challengeId, userId, purpose, codeHash, now + CODE_TTL_MS, now);

  const deliveredByEmail = await tryDeliverEmail(email, purpose, code);
  if (!deliveredByEmail) {
    console.info(`[Meridian Auth] ${purpose} code for ${email}: ${code}`);
  }

  return {
    challengeId,
    maskedEmail: maskEmail(email),
    expiresInSeconds: Math.floor(CODE_TTL_MS / 1000),
    deliveredByEmail,
    ...(deliveredByEmail ? {} : { previewCode: code }),
  };
}

export function verifyChallengeCode(
  db: DatabaseSync,
  challengeId: string,
  purpose: VerificationPurpose,
  rawCode: string
):
  | { ok: true; userId: string }
  | { ok: false; status: number; message: string } {
  const code = rawCode.trim();
  if (!/^\d{6}$/.test(code)) {
    return {
      ok: false,
      status: 400,
      message: "Please enter a valid 6-digit verification code.",
    };
  }

  const row = db
    .prepare(
      "SELECT id, user_id, purpose, code_hash, attempts, expires_at FROM auth_verifications WHERE id = ? AND purpose = ?"
    )
    .get(challengeId, purpose) as
    | {
        id: string;
        user_id: string;
        purpose: VerificationPurpose;
        code_hash: string;
        attempts: number;
        expires_at: number;
      }
    | undefined;

  if (!row) {
    return {
      ok: false,
      status: 400,
      message: "Verification session expired or invalid. Please request a new code.",
    };
  }

  if (Date.now() > row.expires_at) {
    db.prepare("DELETE FROM auth_verifications WHERE id = ?").run(challengeId);
    return {
      ok: false,
      status: 400,
      message: "Verification code expired. Click Resend to get a fresh code.",
    };
  }

  if (row.attempts >= MAX_ATTEMPTS) {
    db.prepare("DELETE FROM auth_verifications WHERE id = ?").run(challengeId);
    return {
      ok: false,
      status: 429,
      message: "Too many incorrect attempts. Request a new code.",
    };
  }

  const secret = getHmacSecret(db);
  const expectedBuf = Buffer.from(row.code_hash, "hex");
  const actualBuf = Buffer.from(
    hashVerificationCode(secret, row.user_id, purpose, code),
    "hex"
  );

  const matches =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);

  if (!matches) {
    const nextAttempts = row.attempts + 1;
    if (nextAttempts >= MAX_ATTEMPTS) {
      db.prepare("DELETE FROM auth_verifications WHERE id = ?").run(challengeId);
      return {
        ok: false,
        status: 429,
        message: "Too many incorrect attempts. Request a new code.",
      };
    }
    db.prepare("UPDATE auth_verifications SET attempts = ? WHERE id = ?").run(
      nextAttempts,
      challengeId
    );
    return {
      ok: false,
      status: 401,
      message: `Incorrect code (${MAX_ATTEMPTS - nextAttempts} attempt${
        MAX_ATTEMPTS - nextAttempts === 1 ? "" : "s"
      } remaining).`,
    };
  }

  db.prepare("DELETE FROM auth_verifications WHERE id = ?").run(challengeId);
  return { ok: true, userId: row.user_id };
}
