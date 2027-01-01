import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { getDb } from "@/services/database-auth/local-db";

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, posts: [], reels: [] },
      { status: 401 }
    );
  }

  const db = await getDb();
  const uid = session.id;

  const [posts, reels] = await Promise.all([
    db.all(
      `SELECT fp.id,
              fp.image_url AS imageUrl,
              fp.caption,
              fp.location,
              fp.album,
              COALESCE(u.handle, fp.author_handle) AS authorHandle,
              COALESCE(u.name, fp.author_name) AS authorName,
              COALESCE(u.avatar_url, fp.author_avatar) AS authorAvatar,
              (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = fp.id) AS likesCount,
              (SELECT COUNT(*) FROM feed_comments fc WHERE fc.post_id = fp.id) AS commentsCount,
              ps.created_at AS savedAt
       FROM post_saves ps
       JOIN feed_posts fp ON fp.id = ps.post_id
       LEFT JOIN users u ON u.id = fp.author_id
       LEFT JOIN user_settings us ON us.user_id = fp.author_id
       WHERE ps.user_id = ?
         AND NOT EXISTS (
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
       ORDER BY ps.created_at DESC
       LIMIT 120`,
      uid,
      uid,
      uid,
      uid,
      uid
    ),
    db.all(
      `SELECT r.id,
              r.media_url AS mediaUrl,
              r.media_kind AS mediaKind,
              r.caption,
              r.location,
              r.duration_sec AS durationSec,
              COALESCE(u.handle, r.author_handle) AS authorHandle,
              COALESCE(u.avatar_url, r.author_avatar) AS authorAvatar,
              (SELECT COUNT(*) FROM reel_likes rl WHERE rl.reel_id = r.id) AS likesCount,
              (SELECT COUNT(*) FROM reel_comments rc WHERE rc.reel_id = r.id) AS commentsCount,
              rs.created_at AS savedAt
       FROM reel_saves rs
       JOIN reels r ON r.id = rs.reel_id
       LEFT JOIN users u ON u.id = r.owner_id
       LEFT JOIN user_settings us ON us.user_id = r.owner_id
       WHERE rs.user_id = ?
         AND NOT EXISTS (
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
       ORDER BY rs.created_at DESC, rs.rowid DESC
       LIMIT 120`,
      uid,
      uid,
      uid,
      uid,
      uid
    ),
  ]);

  return NextResponse.json({
    ok: true,
    posts,
    reels,
  });
}
