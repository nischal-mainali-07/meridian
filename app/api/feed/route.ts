import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import {
  cleanupOrphanedMediaFile,
  createNotification,
  getDb,
} from "@/services/database-auth/local-db";
import { sanitizeImageUrl, sanitizeText } from "@/shared/utils/security";

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, posts: [] }, { status: 401 });
  }

  const db = getDb();
  const uid = session.id;

  const posts = db
    .prepare(
      `SELECT fp.*,
              u.name AS live_name,
              u.avatar_url AS live_avatar,
              (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = fp.id) AS likes_count
       FROM feed_posts fp
       LEFT JOIN users u ON u.id = fp.author_id
       LEFT JOIN user_settings us ON us.user_id = fp.author_id
       WHERE fp.author_id = ?
          OR COALESCE(us.private_profile, 0) = 0
          OR EXISTS (
            SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = fp.author_id
          )
       ORDER BY fp.created_at DESC
       LIMIT 60`
    )
    .all(uid, uid) as Array<Record<string, unknown>>;

  if (posts.length === 0) {
    return NextResponse.json({ ok: true, posts: [] });
  }

  const postIds = posts.map((p) => String(p.id));
  const placeholders = postIds.map(() => "?").join(",");

  const comments = db
    .prepare(
      `SELECT id, post_id, author_handle AS user, body AS text
       FROM feed_comments
       WHERE post_id IN (${placeholders})
       ORDER BY created_at ASC`
    )
    .all(...postIds) as Array<{ id: string; post_id: string; user: string; text: string }>;

  const commentsByPost = new Map<
    string,
    Array<{ id: string; user: string; text: string; canDelete: boolean }>
  >();
  for (const c of comments) {
    const list = commentsByPost.get(c.post_id) ?? [];
    list.push({
      id: c.id,
      user: c.user,
      text: c.text,
      canDelete: c.user.toLowerCase() === session.handle.toLowerCase(),
    });
    commentsByPost.set(c.post_id, list);
  }

  const likedIds = new Set(
    (
      db.prepare("SELECT post_id FROM post_likes WHERE user_id = ?").all(uid) as Array<{
        post_id: string;
      }>
    ).map((r) => r.post_id)
  );
  const savedIds = new Set(
    (
      db.prepare("SELECT post_id FROM post_saves WHERE user_id = ?").all(uid) as Array<{
        post_id: string;
      }>
    ).map((r) => r.post_id)
  );
  const followedIds = new Set(
    (
      db.prepare("SELECT following_id FROM follows WHERE follower_id = ?").all(uid) as Array<{
        following_id: string;
      }>
    ).map((r) => r.following_id)
  );

  const result = posts.map((p) => {
    const pid = String(p.id);
    const authorId = String(p.author_id);
    const isMine = authorId === uid;
    const postComments = (commentsByPost.get(pid) ?? []).map((c) => ({
      ...c,
      canDelete: c.canDelete || isMine,
    }));

    return {
      id: pid,
      authorId,
      author: p.live_name ?? p.author_name,
      handle: p.author_handle,
      avatar: p.live_avatar ?? p.author_avatar,
      album: p.album,
      location: p.location,
      imageUrl: p.image_url,
      caption: p.caption,
      likes: Number(p.likes_count ?? 0),
      liked: likedIds.has(pid),
      saved: savedIds.has(pid),
      isFollowingAuthor: followedIds.has(authorId),
      isMine,
      accentColor: p.accent_color,
      comments: postComments,
    };
  });

  return NextResponse.json({ ok: true, posts: result });
}

export async function POST(request: Request) {
  const db = getDb();
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Sign in to interact with posts." },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json()) as {
      action?: "create" | "like" | "save" | "comment" | "deleteComment" | "delete";
      postId?: string;
      commentId?: string;
      caption?: string;
      location?: string;
      album?: string;
      imageUrl?: string;
      comment?: string;
    };

    if (body.action === "like" && body.postId) {
      const post = db
        .prepare("SELECT author_id, caption FROM feed_posts WHERE id = ?")
        .get(body.postId) as { author_id: string; caption: string } | undefined;
      if (!post) return NextResponse.json({ ok: false }, { status: 404 });

      const existing = db
        .prepare("SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?")
        .get(body.postId, session.id);

      let liked = false;
      if (existing) {
        db.prepare("DELETE FROM post_likes WHERE post_id = ? AND user_id = ?").run(
          body.postId,
          session.id
        );
      } else {
        db.prepare(
          "INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)"
        ).run(body.postId, session.id, Date.now());
        liked = true;
        createNotification(
          db,
          post.author_id,
          session.id,
          session.handle,
          "likes",
          `liked your post "${post.caption.slice(0, 28)}".`,
          `/home#post-${encodeURIComponent(body.postId)}`
        );
      }

      const likes = (
        db.prepare("SELECT COUNT(*) as c FROM post_likes WHERE post_id = ?").get(body.postId) as {
          c: number;
        }
      ).c;
      return NextResponse.json({ ok: true, liked, likes });
    }

    if (body.action === "save" && body.postId) {
      const postExists = db.prepare("SELECT 1 FROM feed_posts WHERE id = ?").get(body.postId);
      if (!postExists) return NextResponse.json({ ok: false }, { status: 404 });

      const existing = db
        .prepare("SELECT 1 FROM post_saves WHERE post_id = ? AND user_id = ?")
        .get(body.postId, session.id);
      let saved = false;
      if (existing) {
        db.prepare("DELETE FROM post_saves WHERE post_id = ? AND user_id = ?").run(
          body.postId,
          session.id
        );
      } else {
        db.prepare(
          "INSERT INTO post_saves (post_id, user_id, created_at) VALUES (?, ?, ?)"
        ).run(body.postId, session.id, Date.now());
        saved = true;
      }
      return NextResponse.json({ ok: true, saved });
    }

    if (body.action === "comment" && body.postId) {
      const post = db
        .prepare("SELECT author_id FROM feed_posts WHERE id = ?")
        .get(body.postId) as { author_id: string } | undefined;
      if (!post) return NextResponse.json({ ok: false }, { status: 404 });

      const text = sanitizeText(body.comment ?? "", 240);
      if (!text) return NextResponse.json({ ok: false }, { status: 400 });

      const id = `c-${crypto.randomUUID()}`;
      db.prepare(
        "INSERT INTO feed_comments (id, post_id, author_handle, body, created_at) VALUES (?, ?, ?, ?, ?)"
      ).run(id, body.postId, session.handle, text, Date.now());

      createNotification(
        db,
        post.author_id,
        session.id,
        session.handle,
        "comments",
        `commented: ${text.slice(0, 48)}`,
        `/home#post-${encodeURIComponent(body.postId)}`
      );

      return NextResponse.json({
        ok: true,
        id,
        user: session.handle,
        text,
        canDelete: true,
      });
    }

    if (body.action === "deleteComment" && body.commentId) {
      const row = db
        .prepare(
          `SELECT fc.id, fc.author_handle, fp.author_id
           FROM feed_comments fc
           JOIN feed_posts fp ON fp.id = fc.post_id
           WHERE fc.id = ?`
        )
        .get(body.commentId) as
        | { id: string; author_handle: string; author_id: string }
        | undefined;
      if (!row) return NextResponse.json({ ok: false }, { status: 404 });
      if (
        row.author_handle.toLowerCase() !== session.handle.toLowerCase() &&
        row.author_id !== session.id
      ) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }
      db.prepare("DELETE FROM feed_comments WHERE id = ?").run(body.commentId);
      return NextResponse.json({ ok: true });
    }

    if (body.action === "create") {
      const imageUrl = sanitizeImageUrl(body.imageUrl ?? "");
      const caption = sanitizeText(body.caption ?? "", 300);
      if (!imageUrl || !caption) {
        return NextResponse.json(
          { ok: false, message: "Image and caption required." },
          { status: 400 }
        );
      }

      const topCard = db
        .prepare("SELECT accent_color FROM postcards WHERE owner_id = ? ORDER BY position ASC LIMIT 1")
        .get(session.id) as { accent_color: string } | undefined;

      const id = `fp-${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO feed_posts (id, author_id, author_name, author_handle, author_avatar, album, location, image_url, caption, likes, accent_color, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(
        id,
        session.id,
        session.name,
        session.handle,
        session.avatarUrl,
        sanitizeText(body.album ?? "General", 24),
        sanitizeText(body.location ?? "Archive", 28),
        imageUrl,
        caption,
        topCard?.accent_color ?? "#eb6a52",
        Date.now()
      );
      return NextResponse.json({ ok: true, id });
    }

    if (body.action === "delete" && body.postId) {
      const post = db
        .prepare("SELECT image_url FROM feed_posts WHERE id = ? AND author_id = ?")
        .get(body.postId, session.id) as { image_url: string } | undefined;
      if (!post) return NextResponse.json({ ok: false }, { status: 404 });

      db.prepare("DELETE FROM feed_posts WHERE id = ? AND author_id = ?").run(
        body.postId,
        session.id
      );
      cleanupOrphanedMediaFile(db, post.image_url);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: false }, { status: 400 });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
