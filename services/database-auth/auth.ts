import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb } from "./local-db";

export const SESSION_COOKIE = "meridian_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS_PER_USER = 10;

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  handle: string;
  role: string;
  avatarUrl: string;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function isHttpsRequest(request?: Request): boolean {
  if (process.env.FORCE_HTTPS === "true") return true;
  if (!request) return false;
  const proto = request.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return request.url.startsWith("https://");
}

/**
 * Verifies that browser state-changing requests (POST / PUT / DELETE) originate
 * from the same host, blocking cross-site request forgery (CSRF).
 */
export function isCrossOriginWrite(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const expectedHost = (
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    ""
  )
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (!expectedHost) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    return originHost !== expectedHost;
  } catch {
    return true;
  }
}

export function createSessionToken(userId: string): string {
  const db = getDb();
  const now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);

  // Cap concurrent active sessions per account so abandoned logins cannot bloat DB
  db.prepare(
    `DELETE FROM sessions
     WHERE user_id = ?
       AND token_hash NOT IN (
         SELECT token_hash FROM sessions
         WHERE user_id = ?
         ORDER BY expires_at DESC
         LIMIT ?
       )`
  ).run(userId, userId, MAX_ACTIVE_SESSIONS_PER_USER - 1);

  const raw = crypto.randomBytes(32).toString("hex");
  const expiresAt = now + SESSION_TTL_MS;
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)"
  ).run(hashToken(raw), userId, expiresAt);
  return raw;
}

export function attachSessionCookie(
  res: NextResponse,
  token: string,
  request?: Request
) {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
    secure: process.env.NODE_ENV === "production" && isHttpsRequest(request),
  });
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;

  const db = getDb();
  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.handle, u.role, u.avatar_url, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        id: string;
        email: string;
        name: string;
        handle: string;
        role: string;
        avatar_url: string;
        expires_at: number;
      }
    | undefined;

  if (!row) return null;

  if (row.expires_at < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    handle: row.handle,
    role: row.role,
    avatarUrl: row.avatar_url,
  };
}

export async function destroySession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return;
  const db = getDb();
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
}
