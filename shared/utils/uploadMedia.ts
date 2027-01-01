export const MAX_IMAGE_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_VIDEO_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MB
const CLOUDINARY_CHUNK_THRESHOLD_BYTES = 80 * 1024 * 1024; // 80 MB
const CLOUDINARY_CHUNK_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB (>= 5 MB Cloudinary minimum)

export type UploadedMediaResult =
  | { ok: true; url: string; kind: "image" | "video" }
  | { ok: false; message: string };

interface UploadConfigResponse {
  ok?: boolean;
  mode?: "cloudinary" | "local";
  cloudName?: string;
  apiKey?: string;
  timestamp?: number;
  folder?: string;
  resourceType?: "image" | "video";
  signature?: string;
  message?: string;
}

/** Rejects audio containers by magic bytes before a single byte leaves the browser. */
function isAudioMagicHeader(header: Uint8Array): boolean {
  if (header.length < 12) return false;
  // MP3 ("ID3" or MPEG frame sync) or FLAC ("fLaC")
  if (
    (header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33) ||
    (header[0] === 0xff && (header[1] & 0xe0) === 0xe0) ||
    (header[0] === 0x66 &&
      header[1] === 0x4c &&
      header[2] === 0x61 &&
      header[3] === 0x43)
  ) {
    return true;
  }
  // RIFF WAVE
  if (
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46 &&
    String.fromCharCode(header[8], header[9], header[10], header[11]) === "WAVE"
  ) {
    return true;
  }
  // Ogg Vorbis / Opus without Theora video
  if (
    header[0] === 0x4f &&
    header[1] === 0x67 &&
    header[2] === 0x67 &&
    header[3] === 0x53
  ) {
    let ascii = "";
    for (let i = 0; i < header.length; i++) ascii += String.fromCharCode(header[i]);
    if ((ascii.includes("vorbis") || ascii.includes("OpusHead")) && !ascii.includes("theora")) {
      return true;
    }
  }
  // ISO BMFF M4A / M4B
  if (String.fromCharCode(header[4], header[5], header[6], header[7]) === "ftyp") {
    const brand = String.fromCharCode(header[8], header[9], header[10], header[11]).toLowerCase();
    if (brand === "m4a " || brand === "m4b ") return true;
  }
  return false;
}

function uploadDirectToLocalServer(
  file: File,
  onProgress?: (percent: number) => void
): Promise<UploadedMediaResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/media/upload", true);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = Math.min(99, Math.max(1, Math.round((ev.loaded / ev.total) * 100)));
          onProgress(pct);
        }
      };
    }

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || "{}") as {
          ok?: boolean;
          url?: string;
          kind?: "image" | "video";
          message?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.ok && parsed.url && parsed.kind) {
          onProgress?.(100);
          resolve({ ok: true, url: parsed.url, kind: parsed.kind });
        } else {
          resolve({
            ok: false,
            message: parsed.message || `Upload failed (${xhr.status}).`,
          });
        }
      } catch {
        resolve({ ok: false, message: "Upload failed. Please try another file." });
      }
    };

    xhr.onerror = () => {
      resolve({
        ok: false,
        message: "Network error while uploading media. Check your connection and try again.",
      });
    };

    xhr.send(file);
  });
}

async function uploadDirectToCloudinary(
  file: File,
  cfg: Required<
    Pick<
      UploadConfigResponse,
      "cloudName" | "apiKey" | "timestamp" | "folder" | "resourceType" | "signature"
    >
  >,
  onProgress?: (percent: number) => void
): Promise<UploadedMediaResult> {
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    cfg.cloudName
  )}/${cfg.resourceType}/upload`;

  const sendSlice = (
    blob: Blob,
    rangeHeader: string | null,
    uniqueId: string | null,
    baseBytes: number
  ): Promise<{
    ok: boolean;
    status: number;
    secureUrl?: string;
    isAudio?: boolean;
    errorMessage?: string;
  }> =>
    new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", endpoint, true);
      if (uniqueId) xhr.setRequestHeader("X-Unique-Upload-Id", uniqueId);
      if (rangeHeader) xhr.setRequestHeader("Content-Range", rangeHeader);

      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && file.size > 0) {
            const pct = Math.min(
              99,
              Math.max(1, Math.round(((baseBytes + ev.loaded) / file.size) * 100))
            );
            onProgress(pct);
          }
        };
      }

      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || "{}") as {
            secure_url?: string;
            is_audio?: boolean;
            error?: { message?: string };
          };
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve({
              ok: true,
              status: xhr.status,
              secureUrl: parsed.secure_url,
              isAudio: Boolean(parsed.is_audio),
            });
          } else {
            resolve({
              ok: false,
              status: xhr.status,
              errorMessage: parsed.error?.message || `Cloud upload failed (${xhr.status}).`,
            });
          }
        } catch {
          resolve({
            ok: false,
            status: xhr.status,
            errorMessage: "Cloud upload failed. Please try another file.",
          });
        }
      };

      xhr.onerror = () => {
        resolve({
          ok: false,
          status: 0,
          errorMessage: "Network error while uploading to cloud media storage.",
        });
      };

      const form = new FormData();
      form.append("file", blob, file.name || "upload");
      form.append("api_key", cfg.apiKey);
      form.append("timestamp", String(cfg.timestamp));
      form.append("folder", cfg.folder);
      form.append("signature", cfg.signature);
      xhr.send(form);
    });

  // Single-request path for photos and videos up to 80 MB
  if (file.size <= CLOUDINARY_CHUNK_THRESHOLD_BYTES) {
    const res = await sendSlice(file, null, null, 0);
    if (!res.ok || !res.secureUrl) {
      return { ok: false, message: res.errorMessage || "Upload failed." };
    }
    if (res.isAudio) {
      await fetch("/api/media/upload", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: res.secureUrl }),
      }).catch(() => {});
      return {
        ok: false,
        message:
          "Desktop audio uploads are disabled for copyright reasons. Use a Spotify link instead.",
      };
    }
    onProgress?.(100);
    return { ok: true, url: res.secureUrl, kind: cfg.resourceType };
  }

  // Chunked 20 MB upload path for large HD videos (80 MB – 200 MB)
  const uniqueUploadId = `mrd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  let offset = 0;
  let finalUrl = "";
  let finalIsAudio = false;

  while (offset < file.size) {
    const end = Math.min(offset + CLOUDINARY_CHUNK_SIZE_BYTES, file.size) - 1;
    const chunk = file.slice(offset, end + 1);
    const contentRange = `bytes ${offset}-${end}/${file.size}`;
    const res = await sendSlice(chunk, contentRange, uniqueUploadId, offset);
    if (!res.ok) {
      return { ok: false, message: res.errorMessage || "Large video upload failed." };
    }
    if (res.secureUrl) {
      finalUrl = res.secureUrl;
      finalIsAudio = Boolean(res.isAudio);
    }
    offset = end + 1;
  }

  if (!finalUrl) {
    return { ok: false, message: "Video upload did not return a media URL." };
  }

  if (finalIsAudio) {
    await fetch("/api/media/upload", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: finalUrl }),
    }).catch(() => {});
    return {
      ok: false,
      message:
        "Desktop audio uploads are disabled for copyright reasons. Use a Spotify link instead.",
    };
  }

  onProgress?.(100);
  return { ok: true, url: finalUrl, kind: cfg.resourceType };
}

/**
 * Streams a photo or video directly to permanent Cloudinary CDN storage (when configured)
 * or `/api/media/upload`, supporting videos up to 200 MB and live 0..100% progress.
 */
export async function uploadClientMedia(
  file: File,
  options: {
    allowedKinds: Array<"image" | "video">;
    onProgress?: (percent: number) => void;
  }
): Promise<UploadedMediaResult> {
  if (!file || file.size === 0) {
    return { ok: false, message: "Please select a non-empty file." };
  }

  if (file.type.startsWith("audio/") || /\.(mp3|wav|m4a|flac|aac|ogg)$/i.test(file.name)) {
    return {
      ok: false,
      message:
        "Desktop audio uploads are disabled for copyright reasons. Use a Spotify link instead.",
    };
  }

  try {
    const headerBuf = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    if (isAudioMagicHeader(headerBuf)) {
      return {
        ok: false,
        message:
          "Desktop audio uploads are disabled for copyright reasons. Use a Spotify link instead.",
      };
    }
  } catch {
    // Continue to server check if slice fails
  }

  const looksLikeVideo =
    file.type.startsWith("video/") ||
    /\.(mp4|mov|webm|m4v|mkv|avi|ogv)$/i.test(file.name);
  const looksLikeImage =
    file.type.startsWith("image/") ||
    /\.(jpg|jpeg|png|webp|heic)$/i.test(file.name);

  if (looksLikeVideo && !options.allowedKinds.includes("video")) {
    return {
      ok: false,
      message: "Please choose a photo (JPG, PNG, or WebP) for this section.",
    };
  }
  if (looksLikeImage && !options.allowedKinds.includes("image")) {
    return {
      ok: false,
      message: "Please choose a video file for this section.",
    };
  }

  const maxBytes = looksLikeVideo ? MAX_VIDEO_UPLOAD_BYTES : MAX_IMAGE_UPLOAD_BYTES;
  if (file.size > maxBytes) {
    return {
      ok: false,
      message: looksLikeVideo
        ? "Videos must be 200 MB or smaller."
        : "Photos must be 15 MB or smaller.",
    };
  }

  const targetKind: "image" | "video" = looksLikeVideo ? "video" : "image";

  try {
    const signRes = await fetch(`/api/media/upload?kind=${targetKind}`, {
      method: "GET",
      cache: "no-store",
    });
    if (signRes.status === 401) {
      return { ok: false, message: "Please sign in to upload media." };
    }
    if (signRes.ok) {
      const cfg = (await signRes.json()) as UploadConfigResponse;
      if (
        cfg.ok &&
        cfg.mode === "cloudinary" &&
        cfg.cloudName &&
        cfg.apiKey &&
        cfg.timestamp &&
        cfg.folder &&
        cfg.resourceType &&
        cfg.signature
      ) {
        return await uploadDirectToCloudinary(
          file,
          {
            cloudName: cfg.cloudName,
            apiKey: cfg.apiKey,
            timestamp: cfg.timestamp,
            folder: cfg.folder,
            resourceType: cfg.resourceType,
            signature: cfg.signature,
          },
          options.onProgress
        );
      }
    }
  } catch {
    // Fall back to server upload endpoint
  }

  return await uploadDirectToLocalServer(file, options.onProgress);
}
