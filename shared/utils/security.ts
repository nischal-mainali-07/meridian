export const MAX_VISION_PHOTOS = 30;
export const NOTE_DURATION_MS = 24 * 60 * 60 * 1000;
const MAX_DATA_URL_LENGTH = 350_000;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Strictly validates CSS hex color values before binding to CSS variables. */
export function sanitizeHexColor(value: string, fallback: string): string {
  return HEX_COLOR_RE.test(value.trim()) ? value.trim() : fallback;
}

/** Allows only safe web URLs, server media paths, or bounded local image data URLs. */
export function sanitizeImageUrl(value: string, fallback = ""): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith("/api/media/")) {
    return /^\/api\/media\/[a-zA-Z0-9._-]+$/.test(trimmed) ? trimmed : fallback;
  }
  if (trimmed.startsWith("data:image/")) {
    if (trimmed.length > MAX_DATA_URL_LENGTH) return fallback;
    if (/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
      return trimmed;
    }
    if (trimmed.startsWith("data:image/svg+xml;utf8,")) {
      try {
        const decoded = decodeURIComponent(
          trimmed.slice("data:image/svg+xml;utf8,".length)
        );
        const hasUnsafeSvg =
          /<\s*(script|foreignObject|iframe|embed|object|use|a)\b/i.test(decoded) ||
          /\bon[a-z]+\s*=/i.test(decoded) ||
          /\b(href|xlink:href)\s*=/i.test(decoded) ||
          /javascript:/i.test(decoded);
        return !hasUnsafeSvg && decoded.startsWith("<svg ") ? trimmed : fallback;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol === "https:") {
      return url.toString();
    }
    if (
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    ) {
      return url.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/** Plain-text trimmer that strips angle brackets to prevent accidental markup. */
export function sanitizeText(value: string, maxLength: number): string {
  return value.replace(/[<>]/g, "").trim().slice(0, maxLength);
}

/** Escapes SQL LIKE wildcards (%, _, \) for literal substring searches. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Generates a clean SVG monogram avatar data URL for newly registered users. */
export function generateAvatarDataUrl(name: string, bgHex = "#eb6a52"): string {
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("")
      .replace(/[^A-Z0-9]/g, "") || "M";
  const safeBg = sanitizeHexColor(bgHex, "#eb6a52");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${safeBg}"/><stop offset="100%" stop-color="#14161d"/></linearGradient></defs><rect width="160" height="160" fill="url(#g)"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="Georgia,serif" font-size="56" font-weight="600">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** Returns true only while a 24-hour note has not expired. */
export function isNoteActive(expiresAt: number, now = Date.now()): boolean {
  return expiresAt > now;
}

/** Human-readable countdown for active 24h notes. */
export function formatTimeLeft(expiresAt: number, now = Date.now()): string {
  const remaining = Math.max(0, expiresAt - now);
  const hours = Math.floor(remaining / (1000 * 60 * 60));
  const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

/** Derives a rich full-page mood backdrop tint from any user-chosen hex color. */
export function deriveDarkGlow(hex: string): string {
  const safe = sanitizeHexColor(hex, "#eb6a52").slice(1);
  const r = Math.round(parseInt(safe.slice(0, 2), 16) * 0.44);
  const g = Math.round(parseInt(safe.slice(2, 4), 16) * 0.44);
  const b = Math.round(parseInt(safe.slice(4, 6), 16) * 0.44);
  return `#${r.toString(16).padStart(2, "0")}${g
    .toString(16)
    .padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/** Derives a deeper ambient base tint so the entire screen shifts cleanly with the theme. */
export function deriveDeepBase(hex: string): string {
  const safe = sanitizeHexColor(hex, "#eb6a52").slice(1);
  const r = Math.max(10, Math.round(parseInt(safe.slice(0, 2), 16) * 0.16));
  const g = Math.max(10, Math.round(parseInt(safe.slice(2, 4), 16) * 0.16));
  const b = Math.max(12, Math.round(parseInt(safe.slice(4, 6), 16) * 0.16));
  return `#${r.toString(16).padStart(2, "0")}${g
    .toString(16)
    .padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}
