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
    return NextResponse.json({ ok: false, posts: [] }, { status: 401 });
  }

  const db = await getDb();
  const uid = session.id;

  const posts = await db.all<Record<string, unknown>>(
    `SELECT fp.*,
            u.name AS live_name,
            u.avatar_url AS live_avatar,
            COALESCE(us.allow_comments, 'everyone') AS allow_comments,
            (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = fp.id) AS likes_count
     FROM feed_posts fp
     LEFT JOIN users u ON u.id = fp.author_id
     LEFT JOIN user_settings us ON us.user_id = fp.author_id
     WHERE NOT EXISTS (
             SELECT 1 FROM blocked_users bu
             WHERE (bu.blocker_id = ? AND bu.blocked_id = fp.author_id)
                OR (bu.blocker_id = fp.author_id AND bu.blocked_id = ?)
           )
       AND (
             fp.author_id = ?
             OR COALESCE(us.private_profile, 0) = 0
             OR EXISTS (
               SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = fp.author_id
             )
           )
     ORDER BY fp.created_at DESC
     LIMIT 60`,
    uid,
    uid,
    uid,
    uid
  );

  if (posts.length === 0) {
    return NextResponse.json({ ok: true, posts: [] });
  }

  const postIds = posts.map((p) => String(p.id));
  const placeholders = postIds.map(() => "?").join(",");

  const [comments, likedRows, savedRows, followedRows] = await Promise.all([
    db.all<{
      id: string;
      post_id: string;
      parentId: string | null;
      user: string;
      text: string;
      createdAt: number;
      avatar: string | null;
      likesCount: number;
      likedByMe: number;
    }>(
      `SELECT fc.id,
              fc.post_id,
              fc.parent_id AS parentId,
              fc.author_handle AS user,
              fc.body AS text,
              fc.created_at AS createdAt,
              u.avatar_url AS avatar,
              (SELECT COUNT(*) FROM feed_comment_likes cl WHERE cl.comment_id = fc.id) AS likesCount,
              EXISTS (
                SELECT 1 FROM feed_comment_likes cl WHERE cl.comment_id = fc.id AND cl.user_id = ?
              ) AS likedByMe
       FROM feed_comments fc
       LEFT JOIN users u ON lower(u.handle) = lower(fc.author_handle)
       WHERE fc.post_id IN (${placeholders})
       ORDER BY fc.created_at ASC`,
      uid,
      ...postIds
    ),
    db.all<{ post_id: string }>(
      "SELECT post_id FROM post_likes WHERE user_id = ?",
      uid
    ),
    db.all<{ post_id: string }>(
      "SELECT post_id FROM post_saves WHERE user_id = ?",
      uid
    ),
    db.all<{ following_id: string }>(
      "SELECT following_id FROM follows WHERE follower_id = ?",
      uid
    ),
  ]);

  const commentsByPost = new Map<
    string,
    Array<{
      id: string;
      parentId: string | null;
      user: string;
      avatar: string | null;
      text: string;
      createdAt: number;
      likes: number;
      liked: boolean;
      canDelete: boolean;
    }>
  >();

  for (const c of comments) {
    const list = commentsByPost.get(c.post_id) ?? [];
    list.push({
      id: c.id,
      parentId: c.parentId ?? null,
      user: c.user,
      avatar: c.avatar ?? null,
      text: c.text,
      createdAt: Number(c.createdAt),
      likes: Number(c.likesCount ?? 0),
      liked: Boolean(c.likedByMe),
      canDelete: c.user.toLowerCase() === session.handle.toLowerCase(),
    });
    commentsByPost.set(c.post_id, list);
  }

  const likedIds = new Set(likedRows.map((r) => r.post_id));
  const savedIds = new Set(savedRows.map((r) => r.post_id));
  const followedIds = new Set(followedRows.map((r) => r.following_id));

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
      createdAt: Number(p.created_at ?? Date.now()),
      allowComments: String(p.allow_comments ?? "everyone"),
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
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Sign in to interact with posts." },
      { status: 401 }
    );
  }
  const rl = checkRateLimit(request, "feed_write", 90, 60 * 1000, session.id);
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
        | "comment"
        | "likeComment"
        | "deleteComment"
        | "delete";
      postId?: string;
      commentId?: string;
      parentId?: string | null;
      caption?: string;
      location?: string;
      album?: string;
      imageUrl?: string;
      comment?: string;
    };

    if (body.action === "like" && body.postId) {
      const post = await db.get<{ author_id: string; caption: string }>(
        "SELECT author_id, caption FROM feed_posts WHERE id = ?",
        body.postId
      );
      if (!post) return NextResponse.json({ ok: false }, { status: 404 });
      if (!(await canViewUserContent(db, session.id, post.author_id))) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }

      const existing = await db.get(
        "SELECT 1 AS hit FROM post_likes WHERE post_id = ? AND user_id = ?",
        body.postId,
        session.id
      );

      let liked = false;
      if (existing) {
        await db.run(
          "DELETE FROM post_likes WHERE post_id = ? AND user_id = ?",
          body.postId,
          session.id
        );
      } else {
        await db.run(
          "INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)",
          body.postId,
          session.id,
          Date.now()
        );
        liked = true;
        await createNotification(
          db,
          post.author_id,
          session.id,
          session.handle,
          "likes",
          `liked your post "${post.caption.slice(0, 28)}".`,
          `/home#post-${encodeURIComponent(body.postId)}`
        );
      }

      const likesRow = await db.get<{ c: number }>(
        "SELECT COUNT(*) AS c FROM post_likes WHERE post_id = ?",
        body.postId
      );
      return NextResponse.json({ ok: true, liked, likes: Number(likesRow?.c ?? 0) });
    }

    if (body.action === "save" && body.postId) {
      const post = await db.get<{ author_id: string }>(
        "SELECT author_id FROM feed_posts WHERE id = ?",
        body.postId
      );
      if (!post) return NextResponse.json({ ok: false }, { status: 404 });
      if (!(await canViewUserContent(db, session.id, post.author_id))) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }

      const existing = await db.get(
        "SELECT 1 AS hit FROM post_saves WHERE post_id = ? AND user_id = ?",
        body.postId,
        session.id
      );
      let saved = false;
      if (existing) {
        await db.run(
          "DELETE FROM post_saves WHERE post_id = ? AND user_id = ?",
          body.postId,
          session.id
        );
      } else {
        await db.run(
          "INSERT INTO post_saves (post_id, user_id, created_at) VALUES (?, ?, ?)",
          body.postId,
          session.id,
          Date.now()
        );
        saved = true;
      }
      return NextResponse.json({ ok: true, saved });
    }

    if (body.action === "comment" && body.postId) {
      const post = await db.get<{ author_id: string }>(
        "SELECT author_id FROM feed_posts WHERE id = ?",
        body.postId
      );
      if (!post) return NextResponse.json({ ok: false }, { status: 404 });

      if (!(await canViewUserContent(db, session.id, post.author_id))) {
        return NextResponse.json({ ok: false, message: "Action unavailable." }, { status: 403 });
      }

      // Enforce author's comment privacy setting
      if (post.author_id !== session.id) {
        const setting = await db.get<{ allow_comments: string }>(
          "SELECT COALESCE(allow_comments, 'everyone') AS allow_comments FROM user_settings WHERE user_id = ?",
          post.author_id
        );
        const policy = setting?.allow_comments ?? "everyone";
        if (policy === "none") {
          return NextResponse.json(
            { ok: false, message: "Comments are turned off for this creator's posts." },
            { status: 403 }
          );
        }
        if (policy === "followers") {
          const isFollower = Boolean(
            await db.get(
              "SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?",
              session.id,
              post.author_id
            )
          );
          if (!isFollower) {
            return NextResponse.json(
              { ok: false, message: "Only followers can comment on this post." },
              { status: 403 }
            );
          }
        }
      }

      const text = sanitizeText(body.comment ?? "", 240);
      if (!text) return NextResponse.json({ ok: false }, { status: 400 });

      let resolvedParentId: string | null = null;
      if (body.parentId) {
        const parentRow = await db.get<{ id: string; parent_id: string | null }>(
          "SELECT id, parent_id FROM feed_comments WHERE id = ? AND post_id = ?",
          body.parentId,
          body.postId
        );
        if (parentRow) {
          resolvedParentId = parentRow.parent_id ?? parentRow.id;
        }
      }

      const id = `c-${crypto.randomUUID()}`;
      const now = Date.now();
      await db.run(
        "INSERT INTO feed_comments (id, post_id, parent_id, author_id, author_handle, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id,
        body.postId,
        resolvedParentId,
        session.id,
        session.handle,
        text,
        now
      );

      await createNotification(
        db,
        post.author_id,
        session.id,
        session.handle,
        "comments",
        resolvedParentId ? `replied: ${text.slice(0, 48)}` : `commented: ${text.slice(0, 48)}`,
        `/home#post-${encodeURIComponent(body.postId)}`
      );

      return NextResponse.json({
        ok: true,
        comment: {
          id,
          parentId: resolvedParentId,
          user: session.handle,
          avatar: session.avatarUrl,
          text,
          createdAt: now,
          likes: 0,
          liked: false,
          canDelete: true,
        },
      });
    }

    if (body.action === "likeComment" && body.commentId) {
      const comment = await db.get<{
        id: string;
        post_id: string;
        author_id: string;
        body: string;
        post_author_id: string;
      }>(
        `SELECT fc.id, fc.post_id, fc.author_id, fc.body, fp.author_id AS post_author_id
         FROM feed_comments fc
         JOIN feed_posts fp ON fp.id = fc.post_id
         WHERE fc.id = ?`,
        body.commentId
      );
      if (!comment) return NextResponse.json({ ok: false }, { status: 404 });
      if (!(await canViewUserContent(db, session.id, comment.post_author_id))) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }

      const existing = await db.get(
        "SELECT 1 AS hit FROM feed_comment_likes WHERE comment_id = ? AND user_id = ?",
        body.commentId,
        session.id
      );

      let liked = false;
      if (existing) {
        await db.run(
          "DELETE FROM feed_comment_likes WHERE comment_id = ? AND user_id = ?",
          body.commentId,
          session.id
        );
      } else {
        await db.run(
          "INSERT INTO feed_comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)",
          body.commentId,
          session.id,
          Date.now()
        );
        liked = true;
        if (comment.author_id) {
          await createNotification(
            db,
            comment.author_id,
            session.id,
            session.handle,
            "likes",
            `liked your comment "${comment.body.slice(0, 24)}".`,
            `/home#post-${encodeURIComponent(comment.post_id)}`
          );
        }
      }

      const likesRow = await db.get<{ c: number }>(
        "SELECT COUNT(*) AS c FROM feed_comment_likes WHERE comment_id = ?",
        body.commentId
      );

      return NextResponse.json({ ok: true, liked, likes: Number(likesRow?.c ?? 0) });
    }

    if (body.action === "deleteComment" && body.commentId) {
      const row = await db.get<{
        id: string;
        author_handle: string;
        author_id: string;
      }>(
        `SELECT fc.id, fc.author_handle, fp.author_id
         FROM feed_comments fc
         JOIN feed_posts fp ON fp.id = fc.post_id
         WHERE fc.id = ?`,
        body.commentId
      );
      if (!row) return NextResponse.json({ ok: false }, { status: 404 });
      if (
        row.author_handle.toLowerCase() !== session.handle.toLowerCase() &&
        row.author_id !== session.id
      ) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }
      await db.run(
        "DELETE FROM feed_comments WHERE id = ? OR parent_id = ?",
        body.commentId,
        body.commentId
      );
      return NextResponse.json({ ok: true });
    }

    if (body.action === "create") {
      const imageUrl = sanitizeImageUrl(body.imageUrl ?? "");
      if (!imageUrl) {
        return NextResponse.json(
          { ok: false, message: "Photo required." },
          { status: 400 }
        );
      }
      const caption = sanitizeText(body.caption ?? "", 300);

      const topCard = await db.get<{ accent_color: string }>(
        "SELECT accent_color FROM postcards WHERE owner_id = ? ORDER BY position ASC LIMIT 1",
        session.id
      );

      const id = `fp-${crypto.randomUUID()}`;
      await db.run(
        `INSERT INTO feed_posts (id, author_id, author_name, author_handle, author_avatar, album, location, image_url, caption, likes, accent_color, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        id,
        session.id,
        session.name,
        session.handle,
        session.avatarUrl,
        sanitizeText(body.album ?? "Highlights", 24) || "Highlights",
        sanitizeText(body.location ?? "", 28),
        imageUrl,
        caption,
        topCard?.accent_color ?? "#eb6a52",
        Date.now()
      );
      return NextResponse.json({ ok: true, id });
    }

    if (body.action === "delete" && body.postId) {
      const post = await db.get<{ image_url: string }>(
        "SELECT image_url FROM feed_posts WHERE id = ? AND author_id = ?",
        body.postId,
        session.id
      );
      if (!post) return NextResponse.json({ ok: false }, { status: 404 });

      await db.run(
        "DELETE FROM feed_posts WHERE id = ? AND author_id = ?",
        body.postId,
        session.id
      );
      await cleanupOrphanedMediaFile(db, post.image_url);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: false }, { status: 400 });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
