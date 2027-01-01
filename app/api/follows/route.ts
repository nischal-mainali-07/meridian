import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import {
  canViewUserContent,
  createNotification,
  getDb,
  isBlockedBetween,
  type DbExecutor,
} from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";

async function syncUserFollowCounts(
  db: DbExecutor,
  userId: string
): Promise<{ followers: number; following: number }> {
  const followersRow = await db.get<{ c: number }>(
    "SELECT COUNT(*) AS c FROM follows WHERE following_id = ?",
    userId
  );
  const followingRow = await db.get<{ c: number }>(
    "SELECT COUNT(*) AS c FROM follows WHERE follower_id = ?",
    userId
  );
  const followers = Number(followersRow?.c ?? 0);
  const following = Number(followingRow?.c ?? 0);
  await db.run(
    "UPDATE users SET followers_count = ?, following_count = ? WHERE id = ?",
    String(followers),
    following,
    userId
  );
  return { followers, following };
}

export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, users: [] }, { status: 401 });
  }

  const db = await getDb();
  const myId = session.id;
  const { searchParams } = new URL(request.url);
  const listKind = searchParams.get("list"); // "followers" | "following" | null
  const requestedUserId = searchParams.get("userId")?.trim();
  const requestedHandle = searchParams.get("handle")?.trim();

  // Mode 1: Followers or Following list for a specific profile
  if (listKind === "followers" || listKind === "following") {
    const owner = requestedUserId
      ? await db.get<{ id: string; handle: string; name: string }>(
          "SELECT id, handle, name FROM users WHERE id = ?",
          requestedUserId
        )
      : requestedHandle
      ? await db.get<{ id: string; handle: string; name: string }>(
          "SELECT id, handle, name FROM users WHERE lower(handle) = lower(?)",
          requestedHandle.startsWith("@") ? requestedHandle : `@${requestedHandle}`
        )
      : await db.get<{ id: string; handle: string; name: string }>(
          "SELECT id, handle, name FROM users WHERE id = ?",
          myId
        );

    if (!owner || (owner.id !== myId && (await isBlockedBetween(db, myId, owner.id)))) {
      return NextResponse.json(
        { ok: false, message: "Profile unavailable.", users: [] },
        { status: 404 }
      );
    }

    const [followersRow, followingRow, allowed] = await Promise.all([
      db.get<{ c: number }>(
        "SELECT COUNT(*) AS c FROM follows WHERE following_id = ?",
        owner.id
      ),
      db.get<{ c: number }>(
        "SELECT COUNT(*) AS c FROM follows WHERE follower_id = ?",
        owner.id
      ),
      canViewUserContent(db, myId, owner.id),
    ]);

    const followersCount = Number(followersRow?.c ?? 0);
    const followingCount = Number(followingRow?.c ?? 0);

    if (!allowed) {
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

    const rows = await db.all<Record<string, unknown>>(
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
       ORDER BY CASE WHEN u.id = ? THEN 0 ELSE 1 END, f.created_at DESC`,
      myId,
      myId,
      owner.id,
      myId,
      myId,
      myId
    );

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
  const rows = await db.all<Record<string, unknown>>(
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
     LIMIT 15`,
    myId,
    myId,
    myId,
    myId,
    myId
  );

  const users = rows.map((u) => ({
    ...u,
    isFollowing: Boolean(u.isFollowing),
    followsMe: Boolean(u.followsMe),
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
    const db = await getDb();
    const rawHandle = body.targetHandle?.trim();
    const normalizedHandle = rawHandle
      ? rawHandle.startsWith("@")
        ? rawHandle
        : `@${rawHandle}`
      : "";

    const target = body.targetUserId
      ? await db.get<{ id: string; handle: string }>(
          "SELECT id, handle FROM users WHERE id = ?",
          body.targetUserId
        )
      : normalizedHandle
      ? await db.get<{ id: string; handle: string }>(
          "SELECT id, handle FROM users WHERE lower(handle) = lower(?)",
          normalizedHandle
        )
      : undefined;

    if (!target || target.id === session.id) {
      return NextResponse.json({ ok: false, message: "Invalid target user." }, { status: 400 });
    }
    if (await isBlockedBetween(db, session.id, target.id)) {
      return NextResponse.json({ ok: false, message: "Cannot follow this account." }, { status: 403 });
    }

    const mode = body.action ?? "toggle";

    // Owner removing a follower from their own Followers modal
    if (mode === "removeFollower") {
      const counts = await db.transaction(async (tx) => {
        await tx.run(
          "DELETE FROM follows WHERE follower_id = ? AND following_id = ?",
          target.id,
          session.id
        );
        await tx.run(
          `DELETE FROM notifications
           WHERE recipient_id = ?
             AND type = 'follows'
             AND (actor_id = ? OR lower(actor_handle) = lower(?))`,
          session.id,
          target.id,
          target.handle
        );

        const mine = await syncUserFollowCounts(tx, session.id);
        const theirs = await syncUserFollowCounts(tx, target.id);
        return { mine, theirs };
      });

      const stillFollowingThem = Boolean(
        await db.get(
          "SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?",
          session.id,
          target.id
        )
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
      await db.get(
        "SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?",
        session.id,
        target.id
      )
    );

    const shouldFollow =
      mode === "follow" ? true : mode === "unfollow" ? false : !existing;

    const counts = await db.transaction(async (tx) => {
      if (!shouldFollow) {
        await tx.run(
          "DELETE FROM follows WHERE follower_id = ? AND following_id = ?",
          session.id,
          target.id
        );
        await tx.run(
          `DELETE FROM notifications
           WHERE recipient_id = ?
             AND type = 'follows'
             AND (actor_id = ? OR lower(actor_handle) = lower(?))`,
          target.id,
          session.id,
          session.handle
        );
      } else if (!existing) {
        await tx.run(
          "INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)",
          session.id,
          target.id,
          Date.now()
        );
        await createNotification(
          tx,
          target.id,
          session.id,
          session.handle,
          "follows",
          "started following you.",
          `/profile?handle=${encodeURIComponent(session.handle)}`
        );
      }

      const mine = await syncUserFollowCounts(tx, session.id);
      const theirs = await syncUserFollowCounts(tx, target.id);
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
