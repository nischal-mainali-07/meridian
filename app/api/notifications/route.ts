import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import { getDb } from "@/services/database-auth/local-db";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: true, notifications: [], unread: 0 });
  }

  const db = getDb();
  const uid = session.id;

  const rows = db
    .prepare(
      `SELECT n.id,
              u.id AS actorId,
              u.handle AS user,
              u.avatar_url AS avatarUrl,
              n.type,
              n.text,
              n.link,
              n.is_read AS isRead,
              n.created_at AS createdAt,
              EXISTS(
                SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = u.id
              ) AS isFollowingActor
       FROM notifications n
       JOIN users u ON (
         (n.actor_id != '' AND u.id = n.actor_id)
         OR (n.actor_id = '' AND lower(u.handle) = lower(n.actor_handle))
       )
       WHERE n.recipient_id = ?
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users bu
           WHERE (bu.blocker_id = ? AND bu.blocked_id = u.id)
              OR (bu.blocker_id = u.id AND bu.blocked_id = ?)
         )
         AND (
           n.type != 'follows'
           OR EXISTS (
             SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.following_id = ?
           )
         )
       ORDER BY n.created_at DESC
       LIMIT 40`
    )
    .all(uid, uid, uid, uid, uid) as Array<{
    id: string;
    actorId: string;
    user: string;
    avatarUrl: string;
    type: string;
    text: string;
    link: string;
    isRead: number;
    createdAt: number;
    isFollowingActor: number;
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
      actorId: r.actorId,
      user: r.user,
      avatarUrl: r.avatarUrl,
      type: r.type,
      text: r.text,
      link:
        r.type === "follows"
          ? `/profile?handle=${encodeURIComponent(r.user)}`
          : r.link,
      isRead: Boolean(r.isRead),
      isFollowingActor: Boolean(r.isFollowingActor),
      group,
      time,
    };
  });

  const unread = notifications.filter((n) => !n.isRead).length;
  return NextResponse.json({ ok: true, notifications, unread });
}

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const db = getDb();
  db.prepare("UPDATE notifications SET is_read = 1 WHERE recipient_id = ?").run(session.id);
  return NextResponse.json({ ok: true });
}
