import { NextResponse } from "next/server";
import { getDb } from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{1,22}[a-z0-9])?$/;

export async function GET(request: Request) {
  const rl = checkRateLimit(request, "check_username", 60, 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, valid: false, available: false, message: "Slow down a moment and try again." },
      { status: 429 }
    );
  }
  const { searchParams } = new URL(request.url);
  const raw = (searchParams.get("u") ?? "").trim().replace(/^@+/, "").toLowerCase();

  if (!raw) {
    return NextResponse.json({
      ok: true,
      valid: false,
      available: false,
      message: "Use 3–24 characters: letters, numbers, dot (.), underscore (_), or hyphen (-).",
    });
  }

  if (raw.length < 3 || raw.length > 24 || !USERNAME_RE.test(raw)) {
    return NextResponse.json({
      ok: true,
      valid: false,
      available: false,
      message:
        "3–24 characters only. Start and end with a letter or number; dot (.), underscore (_), or hyphen (-) allowed inside.",
    });
  }

  const db = await getDb();
  const handle = `@${raw}`;
  const exists = await db.get(
    "SELECT id FROM users WHERE lower(handle) = lower(?)",
    handle
  );

  if (exists) {
    return NextResponse.json({
      ok: true,
      valid: true,
      available: false,
      handle,
      message: `${handle} is already taken. Try a different username.`,
    });
  }

  return NextResponse.json({
    ok: true,
    valid: true,
    available: true,
    handle,
    message: `${handle} is available!`,
  });
}
