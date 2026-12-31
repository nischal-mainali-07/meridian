import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import {
  canViewUserContent,
  createNotification,
  getDb,
  isBlockedBetween,
  runInTransaction,
} from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";

function syncUserFollowCounts(db: ReturnType<typeof getDb>, userId: string) {
  const followers = (
    db.prepare("SELECT COUNT(*) AS c FROM follows WHERE following_id = ?").get(userId) as {
      c: number;
    }
  ).c;
  const following = (
    db.prepare("SELECT COUNT(*) AS c FROM follows WHERE follower_id = ?").get(userId) as {
      c: number;
    }
  ).c;
  db.prepare(
    "UPDATE users SET followers_count = ?, following_count = ? WHERE id = ?"
  ).run(String(followers), following, userId);
  return { followers, following };
}

export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, users: [] }, { status: 401 });
  }

  const db = getDb();
  const myId = session.id;
  const { searchParams } = new URL(request.url);
  const listKind = searchParams.get("list"); // "followers" | "following" | null
  const requestedUserId = searchParams.get("userId")?.trim();
  const requestedHandle = searchParams.get("handle")?.trim();

  // Mode 1: Followers or Following list for a specific profile
  if (listKind === "followers" || listKind === "following") {
    const owner = requestedUserId
      ? (db
          .prepare("SELECT id, handle, name FROM users WHERE id = ?")
          .get(requestedUserId) as { id: string; handle: string; name: string } | undefined)
      : requestedHandle
      ? (db
          .prepare("SELECT id, handle, name FROM users WHERE lower(handle) = lower(?)")
          .get(requestedHandle.startsWith("@") ? requestedHandle : `@${requestedHandle}`) as
          | { id: string; handle: string; name: string }
          | undefined)
      : (db
          .prepare("SELECT id, handle, name FROM users WHERE id = ?")
          .get(myId) as { id: string; handle: string; name: string } | undefined);

    if (!owner || (owner.id !== myId && isBlockedBetween(db, myId, owner.id))) {
      return NextResponse.json(
        { ok: false, message: "Profile unavailable.", users: [] },
        { status: 404 }
      );
    }

    const followersCount = (
      db.prepare("SELECT COUNT(*) AS c FROM follows WHERE following_id = ?").get(owner.id) as {
        c: number;
      }
    ).c;
    const followingCount = (
      db.prepare("SELECT COUNT(*) AS c FROM follows WHERE follower_id = ?").get(owner.id) as {
        c: number;
      }
    ).c;

    if (!canViewUserContent(db, myId, owner.id)) {
      return NextResponse.json({
        ok: true,
        locked: true,
        isOwner: false,
        ownerId: owner.id,
        ownerHandle: owner.handle,
        followersCount,
        followingCount,
        users: [],
      });
    }

    const joinSql =
      listKind === "followers"
        ? "JOIN follows f ON f.follower_id = u.id WHERE f.following_id = ?"
        : "JOIN follows f ON f.following_id = u.id WHERE f.follower_id = ?";

    const rows = db
      .prepare(
        `SELECT u.id,
                u.name,
                u.handle,
                u.role,
                u.avatar_url AS avatarUrl,
                EXISTS(SELECT 1 FROM follows mf WHERE mf.follower_id = ? AND mf.following_id = u.id) AS isFollowing,
                EXISTS(SELECT 1 FROM follows tf WHERE tf.follower_id = u.id AND tf.following_id = ?) AS followsMe
         FROM users u
         ${joinSql}
           AND NOT EXISTS (
             SELECT 1 FROM blocked_users bu
             WHERE (bu.blocker_id = ? AND bu.blocked_id = u.id)
                OR (bu.blocker_id = u.id AND bu.blocked_id = ?)
           )
         ORDER BY CASE WHEN u.id = ? THEN 0 ELSE 1 END, f.created_at DESC`
      )
      .all(myId, myId, owner.id, myId, myId, myId) as Array<Record<string, unknown>>;

    const users = rows.map((u) => ({
      id: String(u.id),
      name: String(u.name),
      handle: String(u.handle),
      role: String(u.role),
      avatarUrl: String(u.avatarUrl),
      isMe: String(u.id) === myId,
      isFollowing: Boolean(u.isFollowing),
      followsMe: Boolean(u.followsMe),
    }));

    return NextResponse.json({
      ok: true,
      locked: false,
      isOwner: owner.id === myId,
      ownerId: owner.id,
      ownerHandle: owner.handle,
      followersCount,
      followingCount,
      users,
    });
  }

  // Mode 2: Suggested people sidebar on /home
  const users = db
    .prepare(
      `SELECT u.id, u.name, u.handle, u.role, u.avatar_url AS avatarUrl,
              (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) AS followers,
              EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = u.id) AS isFollowing,
              EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.following_id = ?) AS followsMe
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
    .all(myId, myId, myId, myId, myId)
    .map((u) => ({
      ...(u as Record<string, unknown>),
      isFollowing: Boolean((u as Record<string, unknown>).isFollowing),
      followsMe: Boolean((u as Record<string, unknown>).followsMe),
    }));

  return NextResponse.json({ ok: true, users });
}

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, message: "Sign in to follow creators." }, { status: 401 });
  }
  const rl = checkRateLimit(request, "follows_write", 60, 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Slow down a moment and try again." },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      action?: "toggle" | "follow" | "unfollow" | "removeFollower";
      targetUserId?: string;
      targetHandle?: string;
    };
    const db = getDb();
    const rawHandle = body.targetHandle?.trim();
    const normalizedHandle = rawHandle
      ? rawHandle.startsWith("@")
        ? rawHandle
        : `@${rawHandle}`
      : "";

    const target = body.targetUserId
      ? (db.prepare("SELECT id, handle FROM users WHERE id = ?").get(body.targetUserId) as
          | { id: string; handle: string }
          | undefined)
      : normalizedHandle
      ? (db
          .prepare("SELECT id, handle FROM users WHERE lower(handle) = lower(?)")
          .get(normalizedHandle) as { id: string; handle: string } | undefined)
      : undefined;

    if (!target || target.id === session.id) {
      return NextResponse.json({ ok: false, message: "Invalid target user." }, { status: 400 });
    }
    if (isBlockedBetween(db, session.id, target.id)) {
      return NextResponse.json({ ok: false, message: "Cannot follow this account." }, { status: 403 });
    }

    const mode = body.action ?? "toggle";

    // Owner removing a follower from their own Followers modal
    if (mode === "removeFollower") {
      const counts = runInTransaction(db, () => {
        db.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(
          target.id,
          session.id
        );
        db.prepare(
          `DELETE FROM notifications
           WHERE recipient_id = ?
             AND type = 'follows'
             AND (actor_id = ? OR lower(actor_handle) = lower(?))`
        ).run(session.id, target.id, target.handle);

        const mine = syncUserFollowCounts(db, session.id);
        const theirs = syncUserFollowCounts(db, target.id);
        return { mine, theirs };
      });

      const stillFollowingThem = Boolean(
        db
          .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?")
          .get(session.id, target.id)
      );

      return NextResponse.json({
        ok: true,
        removedFollower: true,
        targetUserId: target.id,
        following: stillFollowingThem,
        followers: counts.theirs.followers,
        targetFollowing: counts.theirs.following,
        myFollowers: counts.mine.followers,
        myFollowing: counts.mine.following,
      });
    }

    const existing = Boolean(
      db
        .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?")
        .get(session.id, target.id)
    );

    const shouldFollow =
      mode === "follow" ? true : mode === "unfollow" ? false : !existing;

    const counts = runInTransaction(db, () => {
      if (!shouldFollow) {
        db.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(
          session.id,
          target.id
        );
        db.prepare(
          `DELETE FROM notifications
           WHERE recipient_id = ?
             AND type = 'follows'
             AND (actor_id = ? OR lower(actor_handle) = lower(?))`
        ).run(target.id, session.id, session.handle);
      } else if (!existing) {
        db.prepare(
          "INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)"
        ).run(session.id, target.id, Date.now());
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

      const mine = syncUserFollowCounts(db, session.id);
      const theirs = syncUserFollowCounts(db, target.id);
      return { mine, theirs };
    });

    return NextResponse.json({
      ok: true,
      targetUserId: target.id,
      following: shouldFollow,
      followers: counts.theirs.followers,
      targetFollowing: counts.theirs.following,
      myFollowers: counts.mine.followers,
      myFollowing: counts.mine.following,
    });
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }
}
