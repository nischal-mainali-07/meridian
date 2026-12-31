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

  const db = getDb();
  const uid = session.id;

  const rows = db
    .prepare(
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
       LIMIT 60`
    )
    .all(uid, uid, uid, uid) as Array<Record<string, unknown>>;

  if (rows.length === 0) {
    return NextResponse.json({ ok: true, reels: [] });
  }

  const likedIds = new Set(
    (
      db.prepare("SELECT reel_id FROM reel_likes WHERE user_id = ?").all(uid) as Array<{
        reel_id: string;
      }>
    ).map((r) => r.reel_id)
  );
  const savedIds = new Set(
    (
      db.prepare("SELECT reel_id FROM reel_saves WHERE user_id = ?").all(uid) as Array<{
        reel_id: string;
      }>
    ).map((r) => r.reel_id)
  );
  const repostedIds = new Set(
    (
      db.prepare("SELECT reel_id FROM reel_reposts WHERE user_id = ?").all(uid) as Array<{
        reel_id: string;
      }>
    ).map((r) => r.reel_id)
  );
  const followedIds = new Set(
    (
      db.prepare("SELECT following_id FROM follows WHERE follower_id = ?").all(uid) as Array<{
        following_id: string;
      }>
    ).map((r) => r.following_id)
  );

  const reelIds = rows.map((r) => String(r.id));
  const placeholders = reelIds.map(() => "?").join(",");
  const allComments = db
    .prepare(
      `SELECT id, reel_id AS reelId, author_handle AS user, body AS text, created_at AS createdAt
       FROM reel_comments
       WHERE reel_id IN (${placeholders})
       ORDER BY created_at ASC`
    )
    .all(...reelIds) as Array<{
    id: string;
    reelId: string;
    user: string;
    text: string;
    createdAt: number;
  }>;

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
      createdAt: c.createdAt,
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
      createdAt: r.created_at,
      handle: r.author_handle,
      avatar: r.live_avatar || r.author_avatar,
      mediaUrl: r.media_url,
      mediaKind: r.media_kind,
      caption: r.caption,
      location: r.location,
      durationSec: r.duration_sec,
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
  const db = getDb();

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
      const reel = db
        .prepare("SELECT owner_id, caption FROM reels WHERE id = ?")
        .get(body.reelId) as { owner_id: string; caption: string } | undefined;
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      if (!canViewUserContent(db, session.id, reel.owner_id)) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }

      const existing = db
        .prepare("SELECT 1 FROM reel_likes WHERE reel_id = ? AND user_id = ?")
        .get(body.reelId, session.id);

      let liked = false;
      if (existing) {
        db.prepare("DELETE FROM reel_likes WHERE reel_id = ? AND user_id = ?").run(
          body.reelId,
          session.id
        );
      } else {
        db.prepare("INSERT INTO reel_likes (reel_id, user_id) VALUES (?, ?)").run(
          body.reelId,
          session.id
        );
        liked = true;
        createNotification(
          db,
          reel.owner_id,
          session.id,
          session.handle,
          "likes",
          `liked your reel "${reel.caption.slice(0, 24)}".`,
          `/feed?reel=${encodeURIComponent(body.reelId)}`
        );
      }
      const likes = (
        db.prepare("SELECT COUNT(*) as c FROM reel_likes WHERE reel_id = ?").get(body.reelId) as {
          c: number;
        }
      ).c;
      return NextResponse.json({ ok: true, liked, likes });
    }

    if (body.action === "save" && body.reelId) {
      const reel = db
        .prepare("SELECT owner_id FROM reels WHERE id = ?")
        .get(body.reelId) as { owner_id: string } | undefined;
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      if (!canViewUserContent(db, session.id, reel.owner_id)) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }

      const existing = db
        .prepare("SELECT 1 FROM reel_saves WHERE reel_id = ? AND user_id = ?")
        .get(body.reelId, session.id);
      let saved = false;
      if (existing) {
        db.prepare("DELETE FROM reel_saves WHERE reel_id = ? AND user_id = ?").run(
          body.reelId,
          session.id
        );
      } else {
        db.prepare(
          "INSERT INTO reel_saves (reel_id, user_id, created_at) VALUES (?, ?, ?)"
        ).run(body.reelId, session.id, Date.now());
        saved = true;
      }
      return NextResponse.json({ ok: true, saved });
    }

    if (body.action === "repost" && body.reelId) {
      const reel = db
        .prepare("SELECT owner_id FROM reels WHERE id = ?")
        .get(body.reelId) as { owner_id: string } | undefined;
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      if (!canViewUserContent(db, session.id, reel.owner_id)) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }

      const existing = db
        .prepare("SELECT 1 FROM reel_reposts WHERE reel_id = ? AND user_id = ?")
        .get(body.reelId, session.id);
      let reposted = false;
      if (existing) {
        db.prepare("DELETE FROM reel_reposts WHERE reel_id = ? AND user_id = ?").run(
          body.reelId,
          session.id
        );
      } else {
        db.prepare("INSERT INTO reel_reposts (reel_id, user_id) VALUES (?, ?)").run(
          body.reelId,
          session.id
        );
        reposted = true;
      }
      const reposts = (
        db
          .prepare("SELECT COUNT(*) as c FROM reel_reposts WHERE reel_id = ?")
          .get(body.reelId) as { c: number }
      ).c;
      return NextResponse.json({ ok: true, reposted, reposts });
    }

    if (body.action === "comment" && body.reelId) {
      const reel = db
        .prepare("SELECT owner_id FROM reels WHERE id = ?")
        .get(body.reelId) as { owner_id: string } | undefined;
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      if (!canViewUserContent(db, session.id, reel.owner_id)) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }
      if (reel.owner_id !== session.id) {
        const setting = db
          .prepare("SELECT COALESCE(allow_comments, 'everyone') AS allow_comments FROM user_settings WHERE user_id = ?")
          .get(reel.owner_id) as { allow_comments: string } | undefined;
        const policy = setting?.allow_comments ?? "everyone";
        if (policy === "none") {
          return NextResponse.json(
            { ok: false, message: "Comments are turned off for this reel." },
            { status: 403 }
          );
        }
        if (policy === "followers") {
          const isFollower = Boolean(
            db
              .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?")
              .get(session.id, reel.owner_id)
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
      db.prepare(
        "INSERT INTO reel_comments (id, reel_id, author_handle, body, created_at) VALUES (?, ?, ?, ?, ?)"
      ).run(id, body.reelId, session.handle, text, createdAt);

      createNotification(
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
      const row = db
        .prepare(
          `SELECT rc.id, rc.author_handle, r.owner_id
           FROM reel_comments rc
           JOIN reels r ON r.id = rc.reel_id
           WHERE rc.id = ?`
        )
        .get(body.commentId) as
        | { id: string; author_handle: string; owner_id: string }
        | undefined;
      if (!row) return NextResponse.json({ ok: false }, { status: 404 });
      if (
        row.author_handle.toLowerCase() !== session.handle.toLowerCase() &&
        row.owner_id !== session.id
      ) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }
      db.prepare("DELETE FROM reel_comments WHERE id = ?").run(body.commentId);
      return NextResponse.json({ ok: true });
    }

    if (body.action === "report" && body.reelId) {
      const reel = db
        .prepare("SELECT owner_id FROM reels WHERE id = ?")
        .get(body.reelId) as { owner_id: string } | undefined;
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });
      const reason = sanitizeText(body.reason ?? "Inappropriate content", 120);
      db.prepare(
        "INSERT INTO reel_reports (id, reel_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)"
      ).run(`rep-${crypto.randomUUID()}`, body.reelId, session.id, reason, Date.now());
      return NextResponse.json({ ok: true, message: "Report submitted for review." });
    }

    if (body.action === "delete" && body.reelId) {
      const reel = db
        .prepare("SELECT media_url FROM reels WHERE id = ? AND owner_id = ?")
        .get(body.reelId, session.id) as { media_url: string } | undefined;
      if (!reel) return NextResponse.json({ ok: false }, { status: 404 });

      db.prepare("DELETE FROM reels WHERE id = ? AND owner_id = ?").run(body.reelId, session.id);
      cleanupOrphanedMediaFile(db, reel.media_url);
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
      db.prepare(
        `INSERT INTO reels (id, owner_id, author_handle, author_avatar, media_url, media_kind, caption, location, duration_sec, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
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
