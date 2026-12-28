import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { createNotification, getDb, isBlockedBetween } from "@/services/database-auth/local-db";

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, users: [] }, { status: 401 });
  }

  const db = getDb();
  const myId = session.id;

  const users = db
    .prepare(
      `SELECT u.id, u.name, u.handle, u.role, u.avatar_url AS avatarUrl,
              (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) AS followers,
              EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = u.id) AS isFollowing
       FROM users u
       WHERE u.id != ?
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users bu
           WHERE (bu.blocker_id = ? AND bu.blocked_id = u.id)
              OR (bu.blocker_id = u.id AND bu.blocked_id = ?)
         )
       ORDER BY followers DESC, u.created_at DESC
       LIMIT 15`
    )
    .all(myId, myId, myId, myId)
    .map((u) => ({
      ...(u as Record<string, unknown>),
      isFollowing: Boolean((u as Record<string, unknown>).isFollowing),
    }));

  return NextResponse.json({ ok: true, users });
}

export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, message: "Sign in to follow creators." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as { targetUserId?: string; targetHandle?: string };
    const db = getDb();
    const target = body.targetUserId
      ? (db.prepare("SELECT id, handle FROM users WHERE id = ?").get(body.targetUserId) as
          | { id: string; handle: string }
          | undefined)
      : body.targetHandle
      ? (db
          .prepare("SELECT id, handle FROM users WHERE lower(handle) = lower(?)")
          .get(body.targetHandle) as { id: string; handle: string } | undefined)
      : undefined;

    if (!target || target.id === session.id) {
      return NextResponse.json({ ok: false, message: "Invalid target user." }, { status: 400 });
    }
    if (isBlockedBetween(db, session.id, target.id)) {
      return NextResponse.json({ ok: false, message: "Cannot follow this account." }, { status: 403 });
    }

    const existing = db
      .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?")
      .get(session.id, target.id);

    let following = false;
    if (existing) {
      db.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(
        session.id,
        target.id
      );
    } else {
      db.prepare(
        "INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)"
      ).run(session.id, target.id, Date.now());
      following = true;
      createNotification(
        db,
        target.id,
        session.id,
        session.handle,
        "follows",
        "started following you.",
        `/profile?handle=${encodeURIComponent(session.handle)}`
      );
    }

    const followers = (
      db.prepare("SELECT COUNT(*) as c FROM follows WHERE following_id = ?").get(target.id) as {
        c: number;
      }
    ).c;

    return NextResponse.json({ ok: true, following, followers });
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }
}
