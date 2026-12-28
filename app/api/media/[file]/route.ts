import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { canViewUserContent, getDb, UPLOAD_DIR } from "@/services/database-auth/local-db";

const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/x-m4v",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".ogv": "video/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
};

const SAFE_FILE_RE =
  /^[a-f0-9-]+\.(jpg|jpeg|png|webp|heic|mp4|webm|mov|m4v|mkv|avi|ogv|mp3|wav|m4a)$/i;

function resolveMediaOwnerId(db: ReturnType<typeof getDb>, mediaUrl: string): {
  ownerId: string | null;
  isReel: boolean;
} {
  const reelOwner = db
    .prepare("SELECT owner_id FROM reels WHERE media_url = ? LIMIT 1")
    .get(mediaUrl) as { owner_id: string } | undefined;
  if (reelOwner) return { ownerId: reelOwner.owner_id, isReel: true };

  const ownerRow = db
    .prepare(
      `SELECT id AS owner_id FROM users WHERE avatar_url = ?
       UNION ALL SELECT owner_id FROM postcards WHERE image_url = ?
       UNION ALL SELECT owner_id FROM highlights WHERE image_url = ?
       UNION ALL SELECT owner_id FROM vision_photos WHERE image_url = ?
       UNION ALL SELECT author_id AS owner_id FROM feed_posts WHERE image_url = ?
       UNION ALL SELECT owner_id FROM stories WHERE image_url = ?
       UNION ALL SELECT owner_id FROM tracks WHERE audio_url = ?
       UNION ALL SELECT owner_id FROM notes WHERE audio_url = ?
       LIMIT 1`
    )
    .get(
      mediaUrl,
      mediaUrl,
      mediaUrl,
      mediaUrl,
      mediaUrl,
      mediaUrl,
      mediaUrl,
      mediaUrl
    ) as
    | { owner_id: string }
    | undefined;

  return { ownerId: ownerRow?.owner_id ?? null, isReel: false };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ file: string }> }
) {
  const { file } = await context.params;
  const safeName = path.basename(file);
  if (!SAFE_FILE_RE.test(safeName)) {
    return new NextResponse("Not found", { status: 404 });
  }

  const session = await getSessionUser();
  const db = getDb();
  const mediaUrl = `/api/media/${safeName}`;
  const { ownerId, isReel } = resolveMediaOwnerId(db, mediaUrl);

  // Require login for non-embed media reads; always enforce private_profile visibility
  if (!session && !isReel) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  if (ownerId && !canViewUserContent(db, session?.id ?? "", ownerId)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const fullPath = path.join(UPLOAD_DIR, safeName);
  if (!fs.existsSync(fullPath)) {
    return new NextResponse("Not found", { status: 404 });
  }

  const stat = fs.statSync(fullPath);
  const fileSize = stat.size;
  const ext = path.extname(safeName).toLowerCase();
  const contentType = MIME[ext] ?? "application/octet-stream";

  const range = request.headers.get("range");
  if (range) {
    const match = range.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = parseInt(match[1], 10);
      const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
      if (start >= fileSize || start > end) {
        return new NextResponse("Range Not Satisfiable", { status: 416 });
      }
      const chunkLength = end - start + 1;
      const nodeStream = fs.createReadStream(fullPath, { start, end });
      const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
      return new NextResponse(webStream, {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${fileSize}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(chunkLength),
          "Content-Type": contentType,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  }

  const nodeStream = fs.createReadStream(fullPath);
  const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
  return new NextResponse(webStream, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(fileSize),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
