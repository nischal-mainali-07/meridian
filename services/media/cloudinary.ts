import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

function readLocalEnvMap(): Record<string, string> {
  const out: Record<string, string> = {};
  const envPath = path.join(process.cwd(), ".env.local");
  try {
    if (!fs.existsSync(envPath)) return out;
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key) out[key] = val;
    }
  } catch {
    // Ignore .env.local read errors
  }
  return out;
}

function getEnv(fileEnv: Record<string, string>, key: string): string {
  return process.env[key]?.trim() || fileEnv[key]?.trim() || "";
}

export function getCloudinaryConfig(): CloudinaryConfig | null {
  if (process.env.MERIDIAN_FORCE_LOCAL_MEDIA === "true") {
    return null;
  }
  const fileEnv = readLocalEnvMap();
  const cloudName = getEnv(fileEnv, "CLOUDINARY_CLOUD_NAME");
  const apiKey = getEnv(fileEnv, "CLOUDINARY_API_KEY");
  const apiSecret = getEnv(fileEnv, "CLOUDINARY_API_SECRET");
  if (cloudName && apiKey && apiSecret) {
    return { cloudName, apiKey, apiSecret };
  }

  const cloudinaryUrl = getEnv(fileEnv, "CLOUDINARY_URL");
  if (cloudinaryUrl.startsWith("cloudinary://")) {
    try {
      const parsed = new URL(cloudinaryUrl);
      if (parsed.username && parsed.password && parsed.hostname) {
        return {
          cloudName: parsed.hostname,
          apiKey: decodeURIComponent(parsed.username),
          apiSecret: decodeURIComponent(parsed.password),
        };
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function signCloudinaryParams(
  params: Record<string, string | number>,
  apiSecret: string
): string {
  const serialized = Object.keys(params)
    .sort()
    .filter((k) => params[k] !== undefined && params[k] !== "")
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto
    .createHash("sha1")
    .update(`${serialized}${apiSecret}`)
    .digest("hex");
}

export async function uploadBufferToCloudinary(
  cfg: CloudinaryConfig,
  buffer: Buffer,
  kind: "image" | "video",
  ext: string
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = "meridian";
  const signature = signCloudinaryParams({ folder, timestamp }, cfg.apiSecret);

  const form = new FormData();
  const mime =
    kind === "video"
      ? `video/${ext === "mov" ? "quicktime" : ext}`
      : `image/${ext === "jpg" ? "jpeg" : ext}`;
  form.append(
    "file",
    new Blob([new Uint8Array(buffer)], { type: mime }),
    `upload.${ext}`
  );
  form.append("api_key", cfg.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("folder", folder);
  form.append("signature", signature);

  try {
    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/${kind}/upload`,
      {
        method: "POST",
        body: form,
      }
    );
    const data = (await res.json()) as {
      secure_url?: string;
      is_audio?: boolean;
      public_id?: string;
      error?: { message?: string };
    };

    if (!res.ok || !data.secure_url) {
      return {
        ok: false,
        message: data.error?.message || `Cloud media upload failed (${res.status}).`,
      };
    }

    if (data.is_audio && data.public_id) {
      await destroyCloudinaryPublicId(cfg, data.public_id, "video");
      return {
        ok: false,
        message:
          "Desktop audio uploads are disabled for copyright protection. Please attach an official Spotify link instead.",
      };
    }

    return { ok: true, url: data.secure_url };
  } catch {
    return {
      ok: false,
      message: "Could not reach Cloudinary media storage. Please try again.",
    };
  }
}

export async function destroyCloudinaryPublicId(
  cfg: CloudinaryConfig,
  publicId: string,
  resourceType: "image" | "video"
): Promise<void> {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signCloudinaryParams(
    { public_id: publicId, timestamp },
    cfg.apiSecret
  );
  const form = new FormData();
  form.append("public_id", publicId);
  form.append("api_key", cfg.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("signature", signature);

  try {
    await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/${resourceType}/destroy`,
      {
        method: "POST",
        body: form,
      }
    );
  } catch {
    // Ignore cleanup errors
  }
}

export async function deleteCloudinaryMediaByUrl(mediaUrl: string): Promise<void> {
  const cfg = getCloudinaryConfig();
  if (!cfg || !mediaUrl.includes("res.cloudinary.com/")) return;

  try {
    const parsed = new URL(mediaUrl);
    if (parsed.hostname !== "res.cloudinary.com") return;
    const match = parsed.pathname.match(
      /^\/([^/]+)\/(image|video)\/upload\/(?:v\d+\/)?(.+)\.[a-zA-Z0-9]+$/
    );
    if (!match) return;
    const [, urlCloud, resourceType, publicId] = match;
    if (urlCloud !== cfg.cloudName) return;
    await destroyCloudinaryPublicId(
      cfg,
      publicId,
      resourceType === "video" ? "video" : "image"
    );
  } catch {
    // Ignore invalid URL
  }
}
