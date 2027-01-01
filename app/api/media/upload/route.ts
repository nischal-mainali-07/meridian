import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import {
  cleanupOrphanedMediaFile,
  getDb,
  UPLOAD_DIR,
} from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import {
  getCloudinaryConfig,
  signCloudinaryParams,
  uploadBufferToCloudinary,
} from "@/services/media/cloudinary";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_VIDEO_BYTES = 200 * 1024 * 1024; // 200 MB

type MagicByteResult =
  | { allowed: true; ext: string; kind: "image" | "video" }
  | { allowed: false; reason: "audio_copyright" | "unsupported" };

/** Validates actual file magic-byte signatures rather than trusting spoofable client MIME headers. */
function detectMediaMagicBytes(header: Uint8Array): MagicByteResult {
  if (header.length < 12) return { allowed: false, reason: "unsupported" };

  // Explicitly reject audio containers (MP3, FLAC, WAV, M4A, Ogg Audio) for copyright compliance
  if (
    // MP3: "ID3" or MPEG audio frame sync
    (header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33) ||
    (header[0] === 0xff && (header[1] & 0xe0) === 0xe0) ||
    // FLAC: "fLaC"
    (header[0] === 0x66 &&
      header[1] === 0x4c &&
      header[2] === 0x61 &&
      header[3] === 0x43)
  ) {
    return { allowed: false, reason: "audio_copyright" };
  }

  // JPEG: FF D8 FF
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return { allowed: true, ext: "jpg", kind: "image" };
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
    return { allowed: true, ext: "png", kind: "image" };
  }

  // RIFF container: WEBP, AVI, or WAVE (reject WAVE audio)
  if (
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46
  ) {
    const fourCC = String.fromCharCode(header[8], header[9], header[10], header[11]);
    if (fourCC === "WAVE") return { allowed: false, reason: "audio_copyright" };
    if (fourCC === "WEBP") return { allowed: true, ext: "webp", kind: "image" };
    if (fourCC === "AVI ") return { allowed: true, ext: "avi", kind: "video" };
  }

  // EBML container: WebM / Matroska (1A 45 DF A3)
  if (
    header[0] === 0x1a &&
    header[1] === 0x45 &&
    header[2] === 0xdf &&
    header[3] === 0xa3
  ) {
    const ascii = Buffer.from(header).toString("latin1").toLowerCase();
    return {
      allowed: true,
      ext: ascii.includes("webm") ? "webm" : "mkv",
      kind: "video",
    };
  }

  // Ogg container: "OggS" (allow Theora video; reject Vorbis/Opus audio-only)
  if (
    header[0] === 0x4f &&
    header[1] === 0x67 &&
    header[2] === 0x67 &&
    header[3] === 0x53
  ) {
    const ascii = Buffer.from(header).toString("latin1");
    if (
      (ascii.includes("vorbis") || ascii.includes("OpusHead")) &&
      !ascii.includes("theora")
    ) {
      return { allowed: false, reason: "audio_copyright" };
    }
    return { allowed: true, ext: "ogv", kind: "video" };
  }

  // ISO BMFF / QuickTime atom at bytes 4..7
  const atom = String.fromCharCode(header[4], header[5], header[6], header[7]);
  if (atom === "ftyp") {
    const brand = String.fromCharCode(header[8], header[9], header[10], header[11]).toLowerCase();
    if (brand === "m4a " || brand === "m4b ") {
      return { allowed: false, reason: "audio_copyright" };
    }
    if (["heic", "heix", "hevc", "mif1", "msf1"].includes(brand)) {
      return { allowed: true, ext: "heic", kind: "image" };
    }
    if (brand === "qt  ") {
      return { allowed: true, ext: "mov", kind: "video" };
    }
    if (brand.startsWith("m4v")) {
      return { allowed: true, ext: "m4v", kind: "video" };
    }
    return { allowed: true, ext: "mp4", kind: "video" };
  }

  // Classic QuickTime .mov files without leading ftyp box
  if (["moov", "mdat", "wide", "free", "skip", "pnot"].includes(atom)) {
    return { allowed: true, ext: "mov", kind: "video" };
  }

  return { allowed: false, reason: "unsupported" };
}

async function handleVerifiedUploadStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  declaredSize?: number
): Promise<NextResponse> {
  if (declaredSize !== undefined && declaredSize > MAX_VIDEO_BYTES) {
    await reader.cancel().catch(() => {});
    return NextResponse.json(
      { ok: false, message: "File exceeds the 200 MB upload limit." },
      { status: 413 }
    );
  }

  let headerBuf = Buffer.alloc(0);
  const initialChunks: Buffer[] = [];
  while (headerBuf.length < 64) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    const chunk = Buffer.from(value);
    initialChunks.push(chunk);
    headerBuf = Buffer.concat([headerBuf, chunk]);
  }

  if (headerBuf.length === 0) {
    await reader.cancel().catch(() => {});
    return NextResponse.json(
      { ok: false, message: "No valid file provided." },
      { status: 400 }
    );
  }

  const detected = detectMediaMagicBytes(headerBuf);
  if (!detected.allowed) {
    await reader.cancel().catch(() => {});
    if (detected.reason === "audio_copyright") {
      return NextResponse.json(
        {
          ok: false,
          message:
            "Desktop audio uploads are disabled for copyright protection. Please attach an official Spotify link instead.",
        },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        message:
          "Unsupported or invalid media file. Choose a valid JPG, PNG, WebP photo or MP4, MOV, WebM video.",
      },
      { status: 400 }
    );
  }

  const maxBytes = detected.kind === "video" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (declaredSize !== undefined && declaredSize > maxBytes) {
    await reader.cancel().catch(() => {});
    return NextResponse.json(
      {
        ok: false,
        message:
          detected.kind === "video"
            ? "Videos must be 200 MB or smaller."
            : "Photos must be 15 MB or smaller.",
      },
      { status: 413 }
    );
  }

  const cloudCfg = getCloudinaryConfig();
  if (cloudCfg) {
    const parts: Buffer[] = [];
    let total = 0;

    for (const c of initialChunks) {
      total += c.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return NextResponse.json(
          {
            ok: false,
            message:
              detected.kind === "video"
                ? "Videos must be 200 MB or smaller."
                : "Photos must be 15 MB or smaller.",
          },
          { status: 413 }
        );
      }
      parts.push(c);
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return NextResponse.json(
          {
            ok: false,
            message:
              detected.kind === "video"
                ? "Videos must be 200 MB or smaller."
                : "Photos must be 15 MB or smaller.",
          },
          { status: 413 }
        );
      }
      parts.push(chunk);
    }

    const fullBuffer = Buffer.concat(parts);
    const uploaded = await uploadBufferToCloudinary(
      cloudCfg,
      fullBuffer,
      detected.kind,
      detected.ext
    );
    if (!uploaded.ok) {
      return NextResponse.json(
        { ok: false, message: uploaded.message },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      url: uploaded.url,
      kind: detected.kind,
      bytes: fullBuffer.length,
    });
  }

  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const filename = `${crypto.randomUUID()}.${detected.ext}`;
  const destPath = path.join(UPLOAD_DIR, filename);
  const out = fs.createWriteStream(destPath);
  let written = 0;

  const cleanupPartial = async () => {
    out.destroy();
    await reader.cancel().catch(() => {});
    try {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    } catch {
      // Ignore unlink error
    }
  };

  const writeChunk = (buf: Buffer) =>
    new Promise<void>((resolve, reject) => {
      if (!out.write(buf)) {
        const onDrain = () => {
          out.off("error", onErr);
          resolve();
        };
        const onErr = (err: Error) => {
          out.off("drain", onDrain);
          reject(err);
        };
        out.once("drain", onDrain);
        out.once("error", onErr);
      } else {
        resolve();
      }
    });

  try {
    for (const c of initialChunks) {
      written += c.length;
      if (written > maxBytes) {
        await cleanupPartial();
        return NextResponse.json(
          {
            ok: false,
            message:
              detected.kind === "video"
                ? "Videos must be 200 MB or smaller."
                : "Photos must be 15 MB or smaller.",
          },
          { status: 413 }
        );
      }
      await writeChunk(c);
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const chunk = Buffer.from(value);
      written += chunk.length;
      if (written > maxBytes) {
        await cleanupPartial();
        return NextResponse.json(
          {
            ok: false,
            message:
              detected.kind === "video"
                ? "Videos must be 200 MB or smaller."
                : "Photos must be 15 MB or smaller.",
          },
          { status: 413 }
        );
      }
      await writeChunk(chunk);
    }

    await new Promise<void>((resolve, reject) => {
      out.once("error", reject);
      out.end(() => resolve());
    });

    return NextResponse.json({
      ok: true,
      url: `/api/media/${filename}`,
      kind: detected.kind,
      bytes: written,
    });
  } catch {
    await cleanupPartial();
    return NextResponse.json(
      { ok: false, message: "Upload stream interrupted. Please try again." },
      { status: 500 }
    );
  }
}

/** Issues short-lived signed parameters for direct browser-to-Cloudinary streaming uploads. */
export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Please sign in to upload media." },
      { status: 401 }
    );
  }

  const rl = checkRateLimit(request, "upload_sign", 80, 5 * 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: `Too many uploads. Please wait ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  const cfg = getCloudinaryConfig();
  if (!cfg) {
    return NextResponse.json({ ok: true, mode: "local" });
  }

  const { searchParams } = new URL(request.url);
  const resourceType = searchParams.get("kind") === "video" ? "video" : "image";
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = "meridian";
  const signature = signCloudinaryParams({ folder, timestamp }, cfg.apiSecret);

  return NextResponse.json({
    ok: true,
    mode: "cloudinary",
    cloudName: cfg.cloudName,
    apiKey: cfg.apiKey,
    timestamp,
    folder,
    resourceType,
    signature,
  });
}

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false, message: "Forbidden origin." }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Please sign in to upload media." },
      { status: 401 }
    );
  }

  const rl = checkRateLimit(request, "upload", 40, 5 * 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: `Too many uploads. Please wait ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  try {
    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();

    // Fast path: Direct raw binary streaming up to 200 MB
    if (!contentType.startsWith("multipart/form-data")) {
      if (!request.body) {
        return NextResponse.json(
          { ok: false, message: "No media stream received." },
          { status: 400 }
        );
      }
      const rawLen = request.headers.get("content-length");
      const declaredSize =
        rawLen && /^\d+$/.test(rawLen) ? Number(rawLen) : undefined;
      return await handleVerifiedUploadStream(
        request.body.getReader(),
        declaredSize
      );
    }

    // Fallback path: Standard multipart/form-data upload
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { ok: false, message: "No valid file provided." },
        { status: 400 }
      );
    }

    return await handleVerifiedUploadStream(file.stream().getReader(), file.size);
  } catch {
    return NextResponse.json(
      { ok: false, message: "Upload failed. Ensure the file is under 200 MB." },
      { status: 500 }
    );
  }
}

/** Cleans up an unreferenced uploaded asset if rejected client-side (e.g. audio-only detection). */
export async function DELETE(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const body = (await request.json()) as { url?: string };
    if (body.url && body.url.includes("res.cloudinary.com/")) {
      const db = await getDb();
      await cleanupOrphanedMediaFile(db, body.url);
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
}
