export const MAX_IMAGE_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_VIDEO_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MB

export type UploadedMediaResult =
  | { ok: true; url: string; kind: "image" | "video" }
  | { ok: false; message: string };

/**
 * Streams a photo or video directly from disk to `/api/media/upload` without multipart
 * memory buffering, supporting videos up to 200 MB and reporting live 0..100% progress.
 */
export function uploadClientMedia(
  file: File,
  options: {
    allowedKinds: Array<"image" | "video">;
    onProgress?: (percent: number) => void;
  }
): Promise<UploadedMediaResult> {
  if (!file || file.size === 0) {
    return Promise.resolve({ ok: false, message: "Please select a non-empty file." });
  }

  if (file.type.startsWith("audio/") || /\.(mp3|wav|m4a|flac|aac|ogg)$/i.test(file.name)) {
    return Promise.resolve({
      ok: false,
      message:
        "Desktop audio uploads are disabled for copyright reasons. Use a Spotify link instead.",
    });
  }

  const looksLikeVideo =
    file.type.startsWith("video/") ||
    /\.(mp4|mov|webm|m4v|mkv|avi|ogv)$/i.test(file.name);
  const looksLikeImage =
    file.type.startsWith("image/") ||
    /\.(jpg|jpeg|png|webp|heic)$/i.test(file.name);

  if (looksLikeVideo && !options.allowedKinds.includes("video")) {
    return Promise.resolve({
      ok: false,
      message: "Please choose a photo (JPG, PNG, or WebP) for this section.",
    });
  }
  if (looksLikeImage && !options.allowedKinds.includes("image")) {
    return Promise.resolve({
      ok: false,
      message: "Please choose a video file for this section.",
    });
  }

  const maxBytes = looksLikeVideo ? MAX_VIDEO_UPLOAD_BYTES : MAX_IMAGE_UPLOAD_BYTES;
  if (file.size > maxBytes) {
    return Promise.resolve({
      ok: false,
      message: looksLikeVideo
        ? "Videos must be 200 MB or smaller."
        : "Photos must be 15 MB or smaller.",
    });
  }

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/media/upload", true);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

    if (xhr.upload && options.onProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = Math.min(99, Math.max(1, Math.round((ev.loaded / ev.total) * 100)));
          options.onProgress?.(pct);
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
          options.onProgress?.(100);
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
