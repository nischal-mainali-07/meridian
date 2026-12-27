import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { cleanupOrphanedMediaFile, getDb } from "@/services/database-auth/local-db";
import { sanitizeImageUrl, sanitizeText } from "@/shared/utils/security";

const DAY_MS = 24 * 60 * 60 * 1000;

function purgeExpiredStories(db: ReturnType<typeof getDb>, now: number) {
  const expired = db
    .prepare("SELECT id, image_url FROM stories WHERE expires_at <= ?")
    .all(now) as Array<{ id: string; image_url: string }>;
  if (expired.length === 0) return;

  db.prepare("DELETE FROM stories WHERE expires_at <= ?").run(now);
  for (const s of expired) {
    cleanupOrphanedMediaFile(db, s.image_url);
  }
}

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, stories: [] }, { status: 401 });
  }

  const db = getDb();
  const now = Date.now();
  purgeExpiredStories(db, now);

  const uid = session.id;
  const rows = db
    .prepare(
      `SELECT s.id, s.image_url AS imageUrl, s.caption, s.created_at AS createdAt, s.expires_at AS expiresAt,
              u.id AS userId, u.name, u.handle, u.avatar_url AS avatarUrl
       FROM stories s
       JOIN users u ON u.id = s.owner_id
       LEFT JOIN user_settings us ON us.user_id = s.owner_id
       WHERE s.expires_at > ?
         AND (
           s.owner_id = ?
           OR COALESCE(us.private_profile, 0) = 0
           OR EXISTS (
             SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = s.owner_id
           )
         )
       ORDER BY CASE WHEN s.owner_id = ? THEN 0 ELSE 1 END, s.created_at ASC`
    )
    .all(now, uid, uid, uid) as Array<{
    id: string;
    imageUrl: string;
    caption: string;
    createdAt: number;
    expiresAt: number;
    userId: string;
    name: string;
    handle: string;
    avatarUrl: string;
  }>;

  const byUser = new Map<
    string,
    {
      userId: string;
      name: string;
      handle: string;
      avatarUrl: string;
      items: Array<{
        id: string;
        imageUrl: string;
        caption: string;
        createdAt: number;
        expiresAt: number;
      }>;
    }
  >();

  for (const r of rows) {
    if (!byUser.has(r.userId)) {
      byUser.set(r.userId, {
        userId: r.userId,
        name: r.name,
        handle: r.handle,
        avatarUrl: r.avatarUrl,
        items: [],
      });
    }
    byUser.get(r.userId)!.items.push({
      id: r.id,
      imageUrl: r.imageUrl,
      caption: r.caption,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
    });
  }

  return NextResponse.json({ ok: true, stories: Array.from(byUser.values()) });
}

export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Sign in to post a 24h story." },
      { status: 401 }
    );
  }
  try {
    const body = (await request.json()) as { imageUrl?: string; caption?: string };
    const imageUrl = sanitizeImageUrl(body.imageUrl ?? "");
    if (!imageUrl) {
      return NextResponse.json(
        { ok: false, message: "Upload or select a story image first." },
        { status: 400 }
      );
    }
    const db = getDb();
    const id = `st-${crypto.randomUUID()}`;
    const now = Date.now();
    db.prepare(
      "INSERT INTO stories (id, owner_id, image_url, caption, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(id, session.id, imageUrl, sanitizeText(body.caption ?? "", 140), now, now + DAY_MS);

    return NextResponse.json({ ok: true, id });
  } catch {
    return NextResponse.json({ ok: false, message: "Could not post story." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ ok: false }, { status: 400 });

  const db = getDb();
  const story = db
    .prepare("SELECT image_url FROM stories WHERE id = ? AND owner_id = ?")
    .get(id, session.id) as { image_url: string } | undefined;
  if (!story) return NextResponse.json({ ok: false }, { status: 404 });

  db.prepare("DELETE FROM stories WHERE id = ? AND owner_id = ?").run(id, session.id);
  cleanupOrphanedMediaFile(db, story.image_url);
  return NextResponse.json({ ok: true });
}
