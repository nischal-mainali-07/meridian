export type SpotifyEntityKind = "track" | "playlist" | "album";

export interface ParsedSpotifyRef {
  id: string;
  kind: SpotifyEntityKind;
}

/**
 * Extracts a validated Spotify track, playlist, or album ID from a share URL or URI.
 * Supports regional paths such as /intl-en/track/<id>.
 */
export function parseSpotifyUrl(input: string): ParsedSpotifyRef | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const uriMatch = trimmed.match(/^spotify:(track|playlist|album):([a-zA-Z0-9]{22})$/);
  if (uriMatch) {
    return {
      kind: uriMatch[1] as SpotifyEntityKind,
      id: uriMatch[2],
    };
  }

  try {
    const url = new URL(trimmed);
    if (!url.hostname.endsWith("spotify.com")) return null;
    const match = url.pathname.match(
      /\/(?:intl-[a-zA-Z-]+\/)?(track|playlist|album)\/([a-zA-Z0-9]{22})/
    );
    if (!match) return null;
    return {
      kind: match[1] as SpotifyEntityKind,
      id: match[2],
    };
  } catch {
    return null;
  }
}

export function extractSpotifyTrackId(input: string): string | null {
  return parseSpotifyUrl(input)?.id ?? null;
}

export function buildSpotifyEmbedUrl(
  spotifyId: string,
  kind: SpotifyEntityKind | string = "track"
): string | null {
  if (!/^[a-zA-Z0-9]{22}$/.test(spotifyId)) return null;
  const safeKind: SpotifyEntityKind =
    kind === "playlist" || kind === "album" ? kind : "track";
  return `https://open.spotify.com/embed/${safeKind}/${spotifyId}?utm_source=generator&theme=0`;
}
