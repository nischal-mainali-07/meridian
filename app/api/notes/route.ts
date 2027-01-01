import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { getDb } from "@/services/database-auth/local-db";

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, notes: [], highlights: [] }, { status: 401 });
  }

  const db = await getDb();
  const uid = session.id;

  const [notes, highlights] = await Promise.all([
    db.all(
      `SELECT n.id, n.text, n.track_title AS trackTitle, n.track_artist AS trackArtist,
              n.spotify_id AS spotifyId, COALESCE(n.embed_kind, 'track') AS embedKind,
              n.expires_at AS expiresAt,
              u.id AS userId, u.name, u.handle, u.avatar_url AS avatarUrl
       FROM notes n
       JOIN users u ON u.id = n.owner_id
       LEFT JOIN user_settings us ON us.user_id = n.owner_id
       WHERE n.expires_at > ?
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users bu
           WHERE (bu.blocker_id = ? AND bu.blocked_id = n.owner_id)
              OR (bu.blocker_id = n.owner_id AND bu.blocked_id = ?)
         )
         AND (
           n.owner_id = ?
           OR COALESCE(us.private_profile, 0) = 0
           OR EXISTS (
             SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = n.owner_id
           )
         )
       ORDER BY CASE WHEN n.owner_id = ? THEN 0 ELSE 1 END, n.created_at DESC
       LIMIT 20`,
      Date.now(),
      uid,
      uid,
      uid,
      uid,
      uid
    ),
    db.all(
      `SELECT h.id, h.label, h.image_url AS imageUrl, COALESCE(h.media_kind, 'image') AS mediaKind, u.handle
       FROM highlights h
       JOIN users u ON u.id = h.owner_id
       LEFT JOIN user_settings us ON us.user_id = h.owner_id
       WHERE NOT EXISTS (
               SELECT 1 FROM blocked_users bu
               WHERE (bu.blocker_id = ? AND bu.blocked_id = h.owner_id)
                  OR (bu.blocker_id = h.owner_id AND bu.blocked_id = ?)
             )
         AND (
               h.owner_id = ?
               OR COALESCE(us.private_profile, 0) = 0
               OR EXISTS (
                 SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = h.owner_id
               )
             )
       ORDER BY h.position ASC
       LIMIT 16`,
      uid,
      uid,
      uid,
      uid
    ),
  ]);

  return NextResponse.json({ ok: true, notes, highlights });
}
