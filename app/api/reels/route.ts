import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import {
  canViewUserContent,
  cleanupOrphanedMediaFile,
  createNotification,
  getDb,
} from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import { sanitizeImageUrl, sanitizeText } from "@/shared/utils/security";

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, reels: [] }, { status: 401 });
  }

  const db = await getDb();
  const uid = session.id;

  const rows = await db.all<Record<string, unknown>>(
    `SELECT r.*,
            u.name AS author_name,
            u.role AS author_role,
            u.avatar_url AS live_avatar,
            (SELECT COUNT(*) FROM reel_likes rl WHERE rl.reel_id = r.id) AS likes_count,
            (SELECT COUNT(*) FROM reel_reposts rp WHERE rp.reel_id = r.id) AS reposts_count
     FROM reels r
     LEFT JOIN users u ON u.id = r.owner_id
     LEFT JOIN user_settings us ON us.user_id = r.owner_id
     WHERE NOT EXISTS (
             SELECT 1 FROM blocked_users bu
             WHERE (bu.blocker_id = ? AND bu.blocked_id = r.owner_id)
                OR (bu.blocker_id = r.owner_id AND bu.blocked_id = ?)
           )
       AND (
             r.owner_id = ?
             OR COALESCE(us.private_profile, 0) = 0
             OR EXISTS (
               SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = r.owner_id
             )
           )
     ORDER BY r.created_at DESC
     LIMIT 60`,
    uid,
    uid,
    uid,
    uid
  );

  if (rows.length === 0) {
    return NextResponse.json({ ok: true, reels: [] });
  }

  const reelIds = rows.map((r) => String(r.id));
  const placeholders = reelIds.map(() => "?").join(",");

  const [likedRows, savedRows, repostedRows, followedRows, allComments] =
    await Promise.all([
      db.all<{ reel_id: string }>(
        "SELECT reel_id FROM reel_likes WHERE user_id = ?",
        uid
      ),
      db.all<{ reel_id: string }>(
        "SELECT reel_id FROM reel_saves WHERE user_id = ?",
        uid
      ),
      db.all<{ reel_id: string }>(
        "SELECT reel_id FROM reel_reposts WHERE user_id = ?",
        uid
      ),
      db.all<{ following_id: string }>(
        "SELECT following_id FROM follows WHERE follower_id = ?",
        uid
      ),
      db.all<{
        id: string;
        reelId: string;
        user: string;
        text: string;
        createdAt: number;
      }>(
        `SELECT id, reel_id AS reelId, author_handle AS user, body AS text, created_at AS createdAt
         FROM reel_comments
         WHERE reel_id IN (${placeholders})
         ORDER BY created_at ASC`,
        ...reelIds
      ),
    ]);

  const likedIds = new Set(likedRows.map((r) => r.reel_id));
  const savedIds = new Set(savedRows.map((r) => r.reel_id));
  const repostedIds = new Set(repostedRows.map((r) => r.reel_id));
  const followedIds = new Set(followedRows.map((r) => r.following_id));

  const commentsByReel = new Map<
    string,
    Array<{ id: string; user: string; text: string; createdAt: number; canDelete: boolean }>
  >();
  for (const c of allComments) {
    const list = commentsByReel.get(c.reelId) ?? [];
    list.push({
      id: c.id,
      user: c.user,
      text: c.text,
      createdAt: Number(c.createdAt),
      canDelete: c.user.toLowerCase() === session.handle.toLowerCase(),
    });
    commentsByReel.set(c.reelId, list);
  }

  const reels = rows.map((r) => {
    const id = String(r.id);
    const ownerId = String(r.owner_id);
    const isMine = ownerId === uid;
    const reelComments = (commentsByReel.get(id) ?? []).map((c) => ({
      ...c,
      canDelete: c.canDelete || isMine,
    }));

    return {
      id,
      ownerId,
      authorName: r.author_name ?? String(r.author_handle).replace("@", ""),
      authorRole: r.author_role ?? "CREATOR",
      createdAt: Number(r.created_at),
      handle: r.author_handle,
      avatar: r.live_avatar || r.author_avatar,
      mediaUrl: r.media_url,
      mediaKind: r.media_kind,
      caption: r.caption,
      location: r.location,
      durationSec: Number(r.duration_sec ?? 15),
      likes: Number(r.likes_count ?? 0),
      liked: likedIds.has(id),
      saved: savedIds.has(id),
      reposts: Number(r.reposts_count ?? 0),
      reposted: repostedIds.has(id),
      isFollowing: followedIds.has(ownerId),
      isMine,
      comments: reelComments,
    };
  });

  return NextResponse.json({ ok: true, reels });
}

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Sign in to upload or interact with reels." },
      { status: 401 }
    );
  }
  const rl = checkRateLimit(request, "reels_write", 90, 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Slow down a moment and try again." },
      { status: 429 }
    );
  }
  const db = await getDb();

  try {
    const body = (await request.json()) as {
      action?:
        | "create"
        | "like"
        | "save"
        | "repost"
        | "comment"
        | "deleteComment"
        | "report"
        | "delete";
      reelId?: string;
      commentId?: string;
      mediaUrl?: string;
      mediaKind?: "video" | "image";
      caption?: string;
      location?: string;
      durationSec?: number;
      comment?: string;
      reason?: string;
    };

    if (body.action === "like" && body.reelId) {
      const reel = await db.get<{ owner_id: string; caption: string }>(
        "SELECT owner_id, caption FROM reels WHERE id = ?",
        body.reelId
      );
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      if (!(await canViewUserContent(db, session.id, reel.owner_id))) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }

      const existing = await db.get(
        "SELECT 1 AS hit FROM reel_likes WHERE reel_id = ? AND user_id = ?",
        body.reelId,
        session.id
      );

      let liked = false;
      if (existing) {
        await db.run(
          "DELETE FROM reel_likes WHERE reel_id = ? AND user_id = ?",
          body.reelId,
          session.id
        );
      } else {
        await db.run(
          "INSERT INTO reel_likes (reel_id, user_id) VALUES (?, ?)",
          body.reelId,
          session.id
        );
        liked = true;
        await createNotification(
          db,
          reel.owner_id,
          session.id,
          session.handle,
          "likes",
          `liked your reel "${reel.caption.slice(0, 24)}".`,
          `/feed?reel=${encodeURIComponent(body.reelId)}`
        );
      }
      const likesRow = await db.get<{ c: number }>(
        "SELECT COUNT(*) AS c FROM reel_likes WHERE reel_id = ?",
        body.reelId
      );
      return NextResponse.json({ ok: true, liked, likes: Number(likesRow?.c ?? 0) });
    }

    if (body.action === "save" && body.reelId) {
      const reel = await db.get<{ owner_id: string }>(
        "SELECT owner_id FROM reels WHERE id = ?",
        body.reelId
      );
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      if (!(await canViewUserContent(db, session.id, reel.owner_id))) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }

      const existing = await db.get(
        "SELECT 1 AS hit FROM reel_saves WHERE reel_id = ? AND user_id = ?",
        body.reelId,
        session.id
      );
      let saved = false;
      if (existing) {
        await db.run(
          "DELETE FROM reel_saves WHERE reel_id = ? AND user_id = ?",
          body.reelId,
          session.id
        );
      } else {
        await db.run(
          "INSERT INTO reel_saves (reel_id, user_id, created_at) VALUES (?, ?, ?)",
          body.reelId,
          session.id,
          Date.now()
        );
        saved = true;
      }
      return NextResponse.json({ ok: true, saved });
    }

    if (body.action === "repost" && body.reelId) {
      const reel = await db.get<{ owner_id: string }>(
        "SELECT owner_id FROM reels WHERE id = ?",
        body.reelId
      );
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      if (!(await canViewUserContent(db, session.id, reel.owner_id))) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }

      const existing = await db.get(
        "SELECT 1 AS hit FROM reel_reposts WHERE reel_id = ? AND user_id = ?",
        body.reelId,
        session.id
      );
      let reposted = false;
      if (existing) {
        await db.run(
          "DELETE FROM reel_reposts WHERE reel_id = ? AND user_id = ?",
          body.reelId,
          session.id
        );
      } else {
        await db.run(
          "INSERT INTO reel_reposts (reel_id, user_id) VALUES (?, ?)",
          body.reelId,
          session.id
        );
        reposted = true;
      }
      const repostsRow = await db.get<{ c: number }>(
        "SELECT COUNT(*) AS c FROM reel_reposts WHERE reel_id = ?",
        body.reelId
      );
      return NextResponse.json({ ok: true, reposted, reposts: Number(repostsRow?.c ?? 0) });
    }

    if (body.action === "comment" && body.reelId) {
      const reel = await db.get<{ owner_id: string }>(
        "SELECT owner_id FROM reels WHERE id = ?",
        body.reelId
      );
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      if (!(await canViewUserContent(db, session.id, reel.owner_id))) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }
      if (reel.owner_id !== session.id) {
        const setting = await db.get<{ allow_comments: string }>(
          "SELECT COALESCE(allow_comments, 'everyone') AS allow_comments FROM user_settings WHERE user_id = ?",
          reel.owner_id
        );
        const policy = setting?.allow_comments ?? "everyone";
        if (policy === "none") {
          return NextResponse.json(
            { ok: false, message: "Comments are turned off for this reel." },
            { status: 403 }
          );
        }
        if (policy === "followers") {
          const isFollower = Boolean(
            await db.get(
              "SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?",
              session.id,
              reel.owner_id
            )
          );
          if (!isFollower) {
            return NextResponse.json(
              { ok: false, message: "Only followers can comment on this reel." },
              { status: 403 }
            );
          }
        }
      }

      const text = sanitizeText(body.comment ?? "", 240);
      if (!text) return NextResponse.json({ ok: false }, { status: 400 });

      const id = `rc-${crypto.randomUUID()}`;
      const createdAt = Date.now();
      await db.run(
        "INSERT INTO reel_comments (id, reel_id, author_handle, body, created_at) VALUES (?, ?, ?, ?, ?)",
        id,
        body.reelId,
        session.handle,
        text,
        createdAt
      );

      await createNotification(
        db,
        reel.owner_id,
        session.id,
        session.handle,
        "comments",
        `commented on your reel: ${text.slice(0, 42)}`,
        `/feed?reel=${encodeURIComponent(body.reelId)}`
      );

      return NextResponse.json({
        ok: true,
        id,
        user: session.handle,
        text,
        createdAt,
        canDelete: true,
      });
    }

    if (body.action === "deleteComment" && body.commentId) {
      const row = await db.get<{
        id: string;
        author_handle: string;
        owner_id: string;
      }>(
        `SELECT rc.id, rc.author_handle, r.owner_id
         FROM reel_comments rc
         JOIN reels r ON r.id = rc.reel_id
         WHERE rc.id = ?`,
        body.commentId
      );
      if (!row) return NextResponse.json({ ok: false }, { status: 404 });
      if (
        row.author_handle.toLowerCase() !== session.handle.toLowerCase() &&
        row.owner_id !== session.id
      ) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }
      await db.run("DELETE FROM reel_comments WHERE id = ?", body.commentId);
      return NextResponse.json({ ok: true });
    }

    if (body.action === "report" && body.reelId) {
      const reel = await db.get<{ owner_id: string }>(
        "SELECT owner_id FROM reels WHERE id = ?",
        body.reelId
      );
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      const reason = sanitizeText(body.reason ?? "Inappropriate content", 120);
      await db.run(
        "INSERT INTO reel_reports (id, reel_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)",
        `rep-${crypto.randomUUID()}`,
        body.reelId,
        session.id,
        reason,
        Date.now()
      );
      return NextResponse.json({ ok: true, message: "Report submitted for review." });
    }

    if (body.action === "delete" && body.reelId) {
      const reel = await db.get<{ media_url: string }>(
        "SELECT media_url FROM reels WHERE id = ? AND owner_id = ?",
        body.reelId,
        session.id
      );
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });

      await db.run("DELETE FROM reels WHERE id = ? AND owner_id = ?", body.reelId, session.id);
      await cleanupOrphanedMediaFile(db, reel.media_url);
      return NextResponse.json({ ok: true });
    }

    if (body.action === "create") {
      const mediaUrl = sanitizeImageUrl(body.mediaUrl ?? "");
      if (!mediaUrl) {
        return NextResponse.json(
          { ok: false, message: "Upload a short video or image first." },
          { status: 400 }
        );
      }
      const dur = Math.min(180, Math.max(1, Math.round(Number(body.durationSec) || 15)));
      const id = `rl-${crypto.randomUUID()}`;
      await db.run(
        `INSERT INTO reels (id, owner_id, author_handle, author_avatar, media_url, media_kind, caption, location, duration_sec, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        session.id,
        session.handle,
        session.avatarUrl,
        mediaUrl,
        body.mediaKind === "image" ? "image" : "video",
        sanitizeText(body.caption ?? "", 180),
        sanitizeText(body.location ?? "", 28),
        dur,
        Date.now()
      );
      return NextResponse.json({ ok: true, id });
    }

    return NextResponse.json({ ok: false }, { status: 400 });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
