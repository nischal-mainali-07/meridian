import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createTransport } from "nodemailer";
import type { DbExecutor } from "./local-db";

export type VerificationPurpose = "signup_verify" | "login_2fa" | "password_reset";

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ATTEMPTS = 5;

function parseDotEnvLocal(): Record<string, string> {
  const out: Record<string, string> = {};
  const envPath = path.join(process.cwd(), ".env.local");
  try {
    if (!fs.existsSync(envPath)) return out;
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key) out[key] = val;
    }
  } catch {
    // Ignore read errors on .env.local
  }
  return out;
}

function getConfigValue(fileEnv: Record<string, string>, key: string): string {
  const fromProc = process.env[key]?.trim();
  if (fromProc) return fromProc;
  return fileEnv[key]?.trim() ?? "";
}

function parseFromHeader(
  customFrom: string,
  fallbackEmail: string
): { name: string; email: string } {
  const match = customFrom.match(/^(?:"?([^"<]+)"?\s*)?<([^>]+)>$/);
  if (match) {
    return {
      name: (match[1] ?? "Meridian").trim() || "Meridian",
      email: match[2].trim(),
    };
  }
  if (customFrom.includes("@")) {
    return { name: "Meridian", email: customFrom.trim() };
  }
  return { name: "Meridian", email: fallbackEmail };
}

async function getHmacSecret(db: DbExecutor): Promise<string> {
  if (process.env.AUTH_PEPPER && process.env.AUTH_PEPPER.length >= 16) {
    return process.env.AUTH_PEPPER;
  }
  const existing = await db.get<{ value: string }>(
    "SELECT value FROM app_meta WHERE key = 'otp_hmac_secret'"
  );
  if (existing?.value) return existing.value;

  const generated = crypto.randomBytes(32).toString("hex");
  await db.run(
    "INSERT INTO app_meta (key, value) VALUES ('otp_hmac_secret', ?) ON CONFLICT(key) DO NOTHING",
    generated
  );
  const after = await db.get<{ value: string }>(
    "SELECT value FROM app_meta WHERE key = 'otp_hmac_secret'"
  );
  return after?.value || generated;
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

function buildOtpMessage(purpose: VerificationPurpose, code: string) {
  const subject =
    purpose === "password_reset"
      ? `${code} is your Meridian password recovery code`
      : purpose === "signup_verify"
      ? `${code} — Verify your new Meridian account`
      : `${code} is your Meridian login verification code`;

  const heading =
    purpose === "password_reset"
      ? "Reset Your Meridian Password"
      : purpose === "signup_verify"
      ? "Verify Your Meridian Account"
      : "2-Step Sign-In Verification";

  const text = `${heading}\n\nYour 6-digit Meridian verification code is: ${code}\n\nThis code expires in 10 minutes. If you did not request this code, ignore this email.`;

  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:480px;margin:0 auto;padding:28px;background:#0c0d10;color:#ffffff;border-radius:20px;border:1px solid rgba(255,255,255,0.12)">
    <div style="margin-bottom:16px">
      <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#eb6a52;margin-right:8px"></span>
      <span style="font-size:20px;font-weight:600;letter-spacing:0.4px">Meridian</span>
    </div>
    <h2 style="margin:0 0 10px;font-size:20px;font-weight:600;color:#ffffff">${heading}</h2>
    <p style="margin:0 0 18px;color:#c7c9d1;font-size:14px;line-height:1.5">
      Enter this 6-digit verification code in Meridian within the next <strong>10 minutes</strong>:
    </p>
    <div style="padding:16px 20px;background:#15171e;border-radius:14px;border:1px solid rgba(235,106,82,0.35);text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:32px;letter-spacing:10px;font-weight:700;color:#eb6a52;margin:18px 0">
      ${code}
    </div>
    <p style="margin:16px 0 0;color:#8a8d98;font-size:12px;line-height:1.5">
      Never share this code with anyone. If you did not initiate this request, you can safely ignore this email.
    </p>
  </div>`;

  return { subject, text, html };
}

async function deliverRealOtpEmail(
  email: string,
  purpose: VerificationPurpose,
  code: string
): Promise<{ sent: true } | { sent: false; reason: string }> {
  const fileEnv = parseDotEnvLocal();
  const smtpUser = getConfigValue(fileEnv, "SMTP_USER");
  const rawSmtpPass = getConfigValue(fileEnv, "SMTP_PASS");
  const smtpHost = getConfigValue(fileEnv, "SMTP_HOST") || "smtp.gmail.com";
  const smtpPort = Number(getConfigValue(fileEnv, "SMTP_PORT") || "465");
  const smtpSecureRaw = getConfigValue(fileEnv, "SMTP_SECURE").toLowerCase();
  const smtpSecure =
    smtpSecureRaw === "true"
      ? true
      : smtpSecureRaw === "false"
      ? false
      : smtpPort === 465;

  const brevoApiKey = getConfigValue(fileEnv, "BREVO_API_KEY");
  const resendApiKey = getConfigValue(fileEnv, "RESEND_API_KEY");
  const customFrom = getConfigValue(fileEnv, "EMAIL_FROM");

  const { subject, text, html } = buildOtpMessage(purpose, code);

  // 1. Brevo HTTPS API (Works on hosts like Render Free Tier that block outbound SMTP ports!)
  if (brevoApiKey) {
    const sender = parseFromHeader(customFrom, smtpUser || "noreply@meridian.app");
    try {
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": brevoApiKey,
          "Content-Type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          sender,
          to: [{ email }],
          subject,
          textContent: text,
          htmlContent: html,
        }),
      });
      if (res.ok) return { sent: true };
      const errBody = await res.text().catch(() => "");
      return {
        sent: false,
        reason: `Brevo email API error (${res.status}): ${errBody.slice(0, 120)}`,
      };
    } catch {
      return {
        sent: false,
        reason: "Could not reach Brevo HTTPS email API.",
      };
    }
  }

  // 2. Resend HTTPS API (When RESEND_API_KEY is configured)
  if (resendApiKey) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: customFrom || "Meridian <onboarding@resend.dev>",
          to: [email],
          subject,
          text,
          html,
        }),
      });
      if (res.ok) return { sent: true };
      const errBody = await res.text().catch(() => "");
      return {
        sent: false,
        reason: `Email provider rejected OTP send (${res.status}). ${errBody.slice(0, 120)}`,
      };
    } catch {
      return {
        sent: false,
        reason: "Could not reach Resend email service.",
      };
    }
  }

  // 3. Direct SMTP via Nodemailer (Gmail App Password / Brevo port 2525 / local SMTP)
  if (smtpUser && rawSmtpPass) {
    const normalizedPass = smtpHost.toLowerCase().includes("gmail")
      ? rawSmtpPass.replace(/\s+/g, "")
      : rawSmtpPass;

    try {
      const transporter = createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpSecure,
        auth: {
          user: smtpUser,
          pass: normalizedPass,
        },
        connectionTimeout: 12_000,
        greetingTimeout: 12_000,
        socketTimeout: 15_000,
      });

      await transporter.sendMail({
        from: customFrom || `"Meridian" <${smtpUser}>`,
        to: email,
        subject,
        text,
        html,
      });
      return { sent: true };
    } catch (err) {
      const detail = err instanceof Error ? err.message : "SMTP error";
      return {
        sent: false,
        reason: `Could not deliver OTP email via ${smtpHost} (${detail}). Note: if your cloud host blocks SMTP port ${smtpPort}, set BREVO_API_KEY (HTTPS) or Brevo SMTP port 2525.`,
      };
    }
  }

  return {
    sent: false,
    reason:
      "Email OTP sender is not configured yet. Add SMTP_USER & SMTP_PASS (or BREVO_API_KEY) in .env.local / hosting environment.",
  };
}

export async function issueVerificationChallenge(
  db: DbExecutor,
  userId: string,
  email: string,
  purpose: VerificationPurpose
): Promise<
  | {
      ok: true;
      challengeId: string;
      maskedEmail: string;
      expiresInSeconds: number;
    }
  | {
      ok: false;
      error: string;
    }
> {
  const now = Date.now();
  await db.run(
    "DELETE FROM auth_verifications WHERE expires_at < ? OR (user_id = ? AND purpose = ?)",
    now,
    userId,
    purpose
  );

  const code = String(crypto.randomInt(100000, 1000000));
  const challengeId = `vrf-${crypto.randomUUID()}`;
  const secret = await getHmacSecret(db);
  const codeHash = hashVerificationCode(secret, userId, purpose, code);

  await db.run(
    `INSERT INTO auth_verifications (id, user_id, purpose, code_hash, attempts, expires_at, created_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`,
    challengeId,
    userId,
    purpose,
    codeHash,
    now + CODE_TTL_MS,
    now
  );

  const delivery = await deliverRealOtpEmail(email, purpose, code);
  if (!delivery.sent) {
    await db.run("DELETE FROM auth_verifications WHERE id = ?", challengeId);
    return {
      ok: false,
      error: delivery.reason,
    };
  }

  return {
    ok: true,
    challengeId,
    maskedEmail: maskEmail(email),
    expiresInSeconds: Math.floor(CODE_TTL_MS / 1000),
  };
}

export async function verifyChallengeCode(
  db: DbExecutor,
  challengeId: string,
  purpose: VerificationPurpose,
  rawCode: string
): Promise<
  | { ok: true; userId: string }
  | { ok: false; status: number; message: string }
> {
  const code = rawCode.trim();
  if (!/^\d{6}$/.test(code)) {
    return {
      ok: false,
      status: 400,
      message: "Please enter a valid 6-digit verification code.",
    };
  }

  const row = await db.get<{
    id: string;
    user_id: string;
    purpose: VerificationPurpose;
    code_hash: string;
    attempts: number;
    expires_at: number;
  }>(
    "SELECT id, user_id, purpose, code_hash, attempts, expires_at FROM auth_verifications WHERE id = ? AND purpose = ?",
    challengeId,
    purpose
  );

  if (!row) {
    return {
      ok: false,
      status: 400,
      message: "Verification session expired or invalid. Please request a new code.",
    };
  }

  if (Date.now() > Number(row.expires_at)) {
    await db.run("DELETE FROM auth_verifications WHERE id = ?", challengeId);
    return {
      ok: false,
      status: 400,
      message: "Verification code expired. Click Resend to get a fresh code.",
    };
  }

  const currentAttempts = Number(row.attempts ?? 0);
  if (currentAttempts >= MAX_ATTEMPTS) {
    await db.run("DELETE FROM auth_verifications WHERE id = ?", challengeId);
    return {
      ok: false,
      status: 429,
      message: "Too many incorrect attempts. Request a new code.",
    };
  }

  const secret = await getHmacSecret(db);
  const expectedBuf = Buffer.from(row.code_hash, "hex");
  const actualBuf = Buffer.from(
    hashVerificationCode(secret, row.user_id, purpose, code),
    "hex"
  );

  const matches =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);

  if (!matches) {
    const nextAttempts = currentAttempts + 1;
    if (nextAttempts >= MAX_ATTEMPTS) {
      await db.run("DELETE FROM auth_verifications WHERE id = ?", challengeId);
      return {
        ok: false,
        status: 429,
        message: "Too many incorrect attempts. Request a new code.",
      };
    }
    await db.run(
      "UPDATE auth_verifications SET attempts = ? WHERE id = ?",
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

  await db.run("DELETE FROM auth_verifications WHERE id = ?", challengeId);
  return { ok: true, userId: row.user_id };
}
