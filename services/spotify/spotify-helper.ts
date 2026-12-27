/**
 * Extracts a safe Spotify track ID from a share URL or URI.
 * Note: Spotify API search & token exchange happen ONLY in /app/api/spotify/route.ts
 * so SPOTIFY_CLIENT_SECRET is never exposed to the browser.
 */
export function extractSpotifyTrackId(input: string): string | null {
  const trimmed = input.trim();
  const uriMatch = trimmed.match(/^spotify:track:([a-zA-Z0-9]{22})$/);
  if (uriMatch) return uriMatch[1];
  try {
    const url = new URL(trimmed);
    if (!url.hostname.endsWith("spotify.com")) return null;
    const match = url.pathname.match(/\/track\/([a-zA-Z0-9]{22})/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function buildSpotifyEmbedUrl(spotifyId: string): string | null {
  if (!/^[a-zA-Z0-9]{22}$/.test(spotifyId)) return null;
  return `https://open.spotify.com/embed/track/${spotifyId}?utm_source=generator&theme=0`;
}
