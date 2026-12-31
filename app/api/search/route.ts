import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { getDb } from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import { escapeLikePattern, sanitizeText } from "@/shared/utils/security";

export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, query: "", users: [], items: [] }, { status: 401 });
  }

  const rl = checkRateLimit(request, "search", 120, 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json({ ok: false, query: "", users: [], items: [] }, { status: 429 });
  }

  const { searchParams } = new URL(request.url);
  const rawQ = sanitizeText(searchParams.get("q") ?? "", 60);
  const db = getDb();
  const uid = session.id;
  const pattern = `%${escapeLikePattern(rawQ)}%`;

  const users = rawQ
    ? db
        .prepare(
          `SELECT id, name, handle, role, avatar_url AS avatarUrl
           FROM users
           WHERE NOT EXISTS (
                   SELECT 1 FROM blocked_users bu
                   WHERE (bu.blocker_id = ? AND bu.blocked_id = users.id)
                      OR (bu.blocker_id = users.id AND bu.blocked_id = ?)
                 )
             AND (
                   lower(name) LIKE lower(?) ESCAPE '\\'
                OR lower(handle) LIKE lower(?) ESCAPE '\\'
                OR lower(bio) LIKE lower(?) ESCAPE '\\'
                 )
           ORDER BY name ASC LIMIT 16`
        )
        .all(uid, uid, pattern, pattern, pattern)
    : db
        .prepare(
          `SELECT id, name, handle, role, avatar_url AS avatarUrl
           FROM users
           WHERE NOT EXISTS (
             SELECT 1 FROM blocked_users bu
             WHERE (bu.blocker_id = ? AND bu.blocked_id = users.id)
                OR (bu.blocker_id = users.id AND bu.blocked_id = ?)
           )
           ORDER BY created_at DESC LIMIT 16`
        )
        .all(uid, uid);

  const items = rawQ
    ? db
        .prepare(
          `SELECT pc.id, pc.title, pc.location, pc.image_url AS imageUrl, 'postcard' AS kind, u.handle AS ownerHandle
           FROM postcards pc
           JOIN users u ON u.id = pc.owner_id
           LEFT JOIN user_settings us ON us.user_id = pc.owner_id
           WHERE NOT EXISTS (
                   SELECT 1 FROM blocked_users bu
                   WHERE (bu.blocker_id = ? AND bu.blocked_id = pc.owner_id)
                      OR (bu.blocker_id = pc.owner_id AND bu.blocked_id = ?)
                 )
             AND (pc.owner_id = ? OR COALESCE(us.private_profile, 0) = 0 OR EXISTS (
                   SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = pc.owner_id
                 ))
             AND (lower(pc.title) LIKE lower(?) ESCAPE '\\' OR lower(pc.location) LIKE lower(?) ESCAPE '\\')
           UNION ALL
           SELECT vp.id, vp.title, vp.location, vp.image_url AS imageUrl, 'photo' AS kind, u.handle AS ownerHandle
           FROM vision_photos vp
           JOIN users u ON u.id = vp.owner_id
           LEFT JOIN user_settings us ON us.user_id = vp.owner_id
           WHERE NOT EXISTS (
                   SELECT 1 FROM blocked_users bu
                   WHERE (bu.blocker_id = ? AND bu.blocked_id = vp.owner_id)
                      OR (bu.blocker_id = vp.owner_id AND bu.blocked_id = ?)
                 )
             AND (vp.owner_id = ? OR COALESCE(us.private_profile, 0) = 0 OR EXISTS (
                   SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = vp.owner_id
                 ))
             AND (lower(vp.title) LIKE lower(?) ESCAPE '\\' OR lower(vp.location) LIKE lower(?) ESCAPE '\\')
           UNION ALL
           SELECT fp.id, fp.caption AS title, fp.location, fp.image_url AS imageUrl, 'post' AS kind, fp.author_handle AS ownerHandle
           FROM feed_posts fp
           LEFT JOIN user_settings us ON us.user_id = fp.author_id
           WHERE NOT EXISTS (
                   SELECT 1 FROM blocked_users bu
                   WHERE (bu.blocker_id = ? AND bu.blocked_id = fp.author_id)
                      OR (bu.blocker_id = fp.author_id AND bu.blocked_id = ?)
                 )
             AND (fp.author_id = ? OR COALESCE(us.private_profile, 0) = 0 OR EXISTS (
                   SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = fp.author_id
                 ))
             AND (lower(fp.caption) LIKE lower(?) ESCAPE '\\' OR lower(fp.location) LIKE lower(?) ESCAPE '\\')
           LIMIT 32`
        )
        .all(
          uid,
          uid,
          uid,
          uid,
          pattern,
          pattern,
          uid,
          uid,
          uid,
          uid,
          pattern,
          pattern,
          uid,
          uid,
          uid,
          uid,
          pattern,
          pattern
        )
    : db
        .prepare(
          `SELECT pc.id, pc.title, pc.location, pc.image_url AS imageUrl, 'postcard' AS kind, u.handle AS ownerHandle
           FROM postcards pc
           JOIN users u ON u.id = pc.owner_id
           LEFT JOIN user_settings us ON us.user_id = pc.owner_id
           WHERE NOT EXISTS (
                   SELECT 1 FROM blocked_users bu
                   WHERE (bu.blocker_id = ? AND bu.blocked_id = pc.owner_id)
                      OR (bu.blocker_id = pc.owner_id AND bu.blocked_id = ?)
                 )
             AND (pc.owner_id = ? OR COALESCE(us.private_profile, 0) = 0 OR EXISTS (
                   SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = pc.owner_id
                 ))
           UNION ALL
           SELECT vp.id, vp.title, vp.location, vp.image_url AS imageUrl, 'photo' AS kind, u.handle AS ownerHandle
           FROM vision_photos vp
           JOIN users u ON u.id = vp.owner_id
           LEFT JOIN user_settings us ON us.user_id = vp.owner_id
           WHERE NOT EXISTS (
                   SELECT 1 FROM blocked_users bu
                   WHERE (bu.blocker_id = ? AND bu.blocked_id = vp.owner_id)
                      OR (bu.blocker_id = vp.owner_id AND bu.blocked_id = ?)
                 )
             AND (vp.owner_id = ? OR COALESCE(us.private_profile, 0) = 0 OR EXISTS (
                   SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = vp.owner_id
                 ))
           UNION ALL
           SELECT fp.id, fp.caption AS title, fp.location, fp.image_url AS imageUrl, 'post' AS kind, fp.author_handle AS ownerHandle
           FROM feed_posts fp
           LEFT JOIN user_settings us ON us.user_id = fp.author_id
           WHERE NOT EXISTS (
                   SELECT 1 FROM blocked_users bu
                   WHERE (bu.blocker_id = ? AND bu.blocked_id = fp.author_id)
                      OR (bu.blocker_id = fp.author_id AND bu.blocked_id = ?)
                 )
             AND (fp.author_id = ? OR COALESCE(us.private_profile, 0) = 0 OR EXISTS (
                   SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = fp.author_id
                 ))
           LIMIT 32`
        )
        .all(
          uid,
          uid,
          uid,
          uid,
          uid,
          uid,
          uid,
          uid,
          uid,
          uid,
          uid,
          uid
        );

  return NextResponse.json({ ok: true, query: rawQ, users, items });
}
