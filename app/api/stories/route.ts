import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import { cleanupOrphanedMediaFile, getDb } from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import { sanitizeImageUrl, sanitizeText } from "@/shared/utils/security";

const DAY_MS = 24 * 60 * 60 * 1000;
let lastStoryPurgeAt = 0;

function sanitizeStoryMediaUrl(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("/api/media/")) {
    return /^\/api\/media\/[a-zA-Z0-9._-]+$/.test(trimmed) ? trimmed : "";
  }
  return sanitizeImageUrl(trimmed);
}

function purgeExpiredStories(db: ReturnType<typeof getDb>, now: number) {
  if (now - lastStoryPurgeAt < 60_000) return;
  lastStoryPurgeAt = now;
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
      `SELECT s.id, s.image_url AS imageUrl, COALESCE(s.media_kind, 'image') AS mediaKind,
              s.caption, s.created_at AS createdAt, s.expires_at AS expiresAt,
              u.id AS userId, u.name, u.handle, u.avatar_url AS avatarUrl
       FROM stories s
       JOIN users u ON u.id = s.owner_id
       LEFT JOIN user_settings us ON us.user_id = s.owner_id
       WHERE s.expires_at > ?
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users bu
           WHERE (bu.blocker_id = ? AND bu.blocked_id = s.owner_id)
              OR (bu.blocker_id = s.owner_id AND bu.blocked_id = ?)
         )
         AND (
           s.owner_id = ?
           OR COALESCE(us.private_profile, 0) = 0
           OR EXISTS (
             SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = s.owner_id
           )
         )
       ORDER BY CASE WHEN s.owner_id = ? THEN 0 ELSE 1 END, s.created_at ASC`
    )
    .all(now, uid, uid, uid, uid, uid) as Array<{
    id: string;
    imageUrl: string;
    mediaKind: "image" | "video";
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
        mediaKind: "image" | "video";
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
      mediaKind: r.mediaKind === "video" ? "video" : "image",
      caption: r.caption,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
    });
  }

  return NextResponse.json({ ok: true, stories: Array.from(byUser.values()) });
}

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Sign in to post a 24h story." },
      { status: 401 }
    );
  }
  const rl = checkRateLimit(request, "stories_write", 30, 5 * 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Too many story uploads. Wait a moment." },
      { status: 429 }
    );
  }
  try {
    const body = (await request.json()) as {
      imageUrl?: string;
      mediaKind?: "image" | "video";
      caption?: string;
    };
    const mediaUrl = sanitizeStoryMediaUrl(body.imageUrl ?? "");
    if (!mediaUrl) {
      return NextResponse.json(
        { ok: false, message: "Upload a photo or video from your computer first." },
        { status: 400 }
      );
    }
    const mediaKind = body.mediaKind === "video" ? "video" : "image";
    const db = getDb();
    const id = `st-${crypto.randomUUID()}`;
    const now = Date.now();
    db.prepare(
      "INSERT INTO stories (id, owner_id, image_url, media_kind, caption, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(
      id,
      session.id,
      mediaUrl,
      mediaKind,
      sanitizeText(body.caption ?? "", 140),
      now,
      now + DAY_MS
    );

    return NextResponse.json({ ok: true, id });
  } catch {
    return NextResponse.json({ ok: false, message: "Could not post story." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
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
