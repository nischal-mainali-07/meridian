import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { getDb } from "@/services/database-auth/local-db";

export async function GET() {
  const db = getDb();
  db.prepare("SELECT 1").get();

  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({
      ok: true,
      status: "healthy",
    });
  }

  const users = (db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number }).c;
  const photos = (db.prepare("SELECT COUNT(*) as c FROM vision_photos").get() as { c: number }).c;
  const posts = (db.prepare("SELECT COUNT(*) as c FROM feed_posts").get() as { c: number }).c;
  const reels = (db.prepare("SELECT COUNT(*) as c FROM reels").get() as { c: number }).c;
  const messages = (db.prepare("SELECT COUNT(*) as c FROM messages").get() as { c: number }).c;

  return NextResponse.json({
    ok: true,
    status: "healthy",
    counts: { users, photos, posts, reels, messages },
  });
}
