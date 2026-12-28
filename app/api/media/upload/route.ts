import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { UPLOAD_DIR } from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB

interface DetectedMedia {
  ext: string;
  kind: "image" | "video" | "audio";
}

/** Validates actual file magic-byte signatures rather than trusting spoofable client MIME headers. */
function detectMediaMagicBytes(header: Uint8Array): DetectedMedia | null {
  if (header.length < 12) return null;

  // JPEG: FF D8 FF
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return { ext: "jpg", kind: "image" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a
  ) {
    return { ext: "png", kind: "image" };
  }

  // RIFF container: WEBP or AVI
  if (
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46
  ) {
    const fourCC = String.fromCharCode(header[8], header[9], header[10], header[11]);
    if (fourCC === "WEBP") return { ext: "webp", kind: "image" };
    if (fourCC === "AVI ") return { ext: "avi", kind: "video" };
    if (fourCC === "WAVE") return { ext: "wav", kind: "audio" };
  }

  // MP3: "ID3" tag or MPEG audio frame sync (FF FB / FF F3 / FF F2 / FF FA)
  if (
    (header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33) ||
    (header[0] === 0xff && (header[1] & 0xe0) === 0xe0)
  ) {
    return { ext: "mp3", kind: "audio" };
  }

  // EBML container: WebM / Matroska (1A 45 DF A3)
  if (
    header[0] === 0x1a &&
    header[1] === 0x45 &&
    header[2] === 0xdf &&
    header[3] === 0xa3
  ) {
    const ascii = Buffer.from(header).toString("latin1").toLowerCase();
    return { ext: ascii.includes("webm") ? "webm" : "mkv", kind: "video" };
  }

  // Ogg container: "OggS"
  if (
    header[0] === 0x4f &&
    header[1] === 0x67 &&
    header[2] === 0x67 &&
    header[3] === 0x53
  ) {
    return { ext: "ogv", kind: "video" };
  }

  // ISO BMFF container ("ftyp" at bytes 4..7): MP4, MOV, M4V, HEIC
  if (
    header[4] === 0x66 &&
    header[5] === 0x74 &&
    header[6] === 0x79 &&
    header[7] === 0x70
  ) {
    const brand = String.fromCharCode(header[8], header[9], header[10], header[11]).toLowerCase();
    if (["heic", "heix", "hevc", "mif1", "msf1"].includes(brand)) {
      return { ext: "heic", kind: "image" };
    }
    if (brand === "qt  ") {
      return { ext: "mov", kind: "video" };
    }
    if (brand === "m4a ") {
      return { ext: "m4a", kind: "audio" };
    }
    if (brand.startsWith("m4v")) {
      return { ext: "m4v", kind: "video" };
    }
    return { ext: "mp4", kind: "video" };
  }

  return null;
}

export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Please sign in to upload media." },
      { status: 401 }
    );
  }

  const rl = checkRateLimit(request, "upload", 30, 5 * 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: `Too many uploads. Please wait ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  let destPath: string | null = null;

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ ok: false, message: "No valid file provided." }, { status: 400 });
    }

    if (file.size > MAX_VIDEO_BYTES) {
      return NextResponse.json(
        { ok: false, message: "File exceeds the 50 MB upload limit." },
        { status: 413 }
      );
    }

    const webStream = file.stream();
    const reader = webStream.getReader();

    // Buffer initial header bytes to verify true file signature
    let headerBuf = Buffer.alloc(0);
    const initialChunks: Buffer[] = [];
    while (headerBuf.length < 64) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      initialChunks.push(chunk);
      headerBuf = Buffer.concat([headerBuf, chunk]);
    }

    const detected = detectMediaMagicBytes(headerBuf);
    if (!detected) {
      await reader.cancel().catch(() => {});
      return NextResponse.json(
        {
          ok: false,
          message: "Unsupported or invalid media file. Choose a valid JPG, PNG, WebP, or video.",
        },
        { status: 400 }
      );
    }

    const maxBytes =
      detected.kind === "video"
        ? MAX_VIDEO_BYTES
        : detected.kind === "audio"
        ? MAX_AUDIO_BYTES
        : MAX_IMAGE_BYTES;
    if (file.size > maxBytes) {
      await reader.cancel().catch(() => {});
      return NextResponse.json(
        {
          ok: false,
          message:
            detected.kind === "video"
              ? "Videos must be 50 MB or smaller."
              : detected.kind === "audio"
              ? "Audio files must be 20 MB or smaller."
              : "Photos must be 10 MB or smaller.",
        },
        { status: 413 }
      );
    }

    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const filename = `${crypto.randomUUID()}.${detected.ext}`;
    destPath = path.join(UPLOAD_DIR, filename);

    const out = fs.createWriteStream(destPath);
    let written = 0;

    const writeChunk = (buf: Buffer) =>
      new Promise<void>((resolve, reject) => {
        if (!out.write(buf)) {
          out.once("drain", resolve);
          out.once("error", reject);
        } else {
          resolve();
        }
      });

    for (const c of initialChunks) {
      written += c.length;
      if (written > maxBytes) {
        out.destroy();
        await reader.cancel().catch(() => {});
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        return NextResponse.json({ ok: false, message: "File size limit exceeded." }, { status: 413 });
      }
      await writeChunk(c);
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      written += chunk.length;
      if (written > maxBytes) {
        out.destroy();
        await reader.cancel().catch(() => {});
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        return NextResponse.json({ ok: false, message: "File size limit exceeded." }, { status: 413 });
      }
      await writeChunk(chunk);
    }

    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.once("error", reject);
    });

    return NextResponse.json({
      ok: true,
      url: `/api/media/${filename}`,
      kind: detected.kind,
    });
  } catch {
    if (destPath && fs.existsSync(destPath)) {
      try {
        fs.unlinkSync(destPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    return NextResponse.json({ ok: false, message: "Upload failed." }, { status: 500 });
  }
}
