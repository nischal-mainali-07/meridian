import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { getDb } from "@/services/database-auth/local-db";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: true, notifications: [], unread: 0 });
  }

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, actor_handle AS user, type, text, link, is_read AS isRead, created_at AS createdAt
       FROM notifications
       WHERE recipient_id = ?
       ORDER BY created_at DESC
       LIMIT 40`
    )
    .all(session.id) as Array<{
    id: string;
    user: string;
    type: string;
    text: string;
    link: string;
    isRead: number;
    createdAt: number;
  }>;

  const now = Date.now();
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const startOfYesterday = startOfToday - DAY_MS;

  const notifications = rows.map((r) => {
    const diffMin = Math.max(1, Math.floor((now - r.createdAt) / 60000));
    const time =
      diffMin < 60
        ? `${diffMin}m`
        : diffMin < 1440
        ? `${Math.floor(diffMin / 60)}h`
        : `${Math.floor(diffMin / 1440)}d`;
    const group =
      r.createdAt >= startOfToday
        ? "Today"
        : r.createdAt >= startOfYesterday
        ? "Yesterday"
        : "Earlier";

    return {
      id: r.id,
      user: r.user,
      type: r.type,
      text: r.text,
      link: r.link,
      isRead: Boolean(r.isRead),
      group,
      time,
    };
  });

  const unread = notifications.filter((n) => !n.isRead).length;
  return NextResponse.json({ ok: true, notifications, unread });
}

export async function POST() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const db = getDb();
  db.prepare("UPDATE notifications SET is_read = 1 WHERE recipient_id = ?").run(session.id);
  return NextResponse.json({ ok: true });
}
