import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import { getDb } from "@/services/database-auth/local-db";
import { sanitizeText } from "@/shared/utils/security";

export async function GET() {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ ok: true, history: [] });

  const db = await getDb();
  const history = await db.all(
    `SELECT id, query, created_at AS createdAt
     FROM search_history
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT 12`,
    session.id
  );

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

    const db = await getDb();
    const id = `sh-${crypto.randomUUID()}`;
    await db.batch([
      {
        sql: "DELETE FROM search_history WHERE user_id = ? AND lower(query) = lower(?)",
        args: [session.id, query],
      },
      {
        sql: "INSERT INTO search_history (id, user_id, query, created_at) VALUES (?, ?, ?, ?)",
        args: [id, session.id, query, Date.now()],
      },
    ]);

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
  const db = await getDb();

  if (clear) {
    await db.run("DELETE FROM search_history WHERE user_id = ?", session.id);
  } else if (id) {
    await db.run(
      "DELETE FROM search_history WHERE id = ? AND user_id = ?",
      id,
      session.id
    );
  }

  return NextResponse.json({ ok: true });
}
