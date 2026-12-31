import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import { getDb } from "@/services/database-auth/local-db";
import { sanitizeText } from "@/shared/utils/security";

export async function GET() {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ ok: true, history: [] });

  const db = getDb();
  const history = db
    .prepare(
      `SELECT id, query, created_at AS createdAt
       FROM search_history
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 12`
    )
    .all(session.id);

  return NextResponse.json({ ok: true, history });
}

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  try {
    const body = (await request.json()) as { query?: string };
    const query = sanitizeText(body.query ?? "", 60);
    if (!query) return NextResponse.json({ ok: false }, { status: 400 });

    const db = getDb();
    db.prepare(
      "DELETE FROM search_history WHERE user_id = ? AND lower(query) = lower(?)"
    ).run(session.id, query);
    const id = `sh-${crypto.randomUUID()}`;
    db.prepare(
      "INSERT INTO search_history (id, user_id, query, created_at) VALUES (?, ?, ?, ?)"
    ).run(id, session.id, query, Date.now());

    return NextResponse.json({ ok: true, id, query });
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const clear = searchParams.get("clear") === "1";
  const db = getDb();

  if (clear) {
    db.prepare("DELETE FROM search_history WHERE user_id = ?").run(session.id);
  } else if (id) {
    db.prepare("DELETE FROM search_history WHERE id = ? AND user_id = ?").run(id, session.id);
  }

  return NextResponse.json({ ok: true });
}
