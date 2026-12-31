import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import { parseSpotifyUrl } from "@/services/spotify/spotify-helper";
import { sanitizeText } from "@/shared/utils/security";

/**
 * Key-less Spotify oEmbed metadata lookup so pasting a Spotify track or playlist
 * link automatically fills in the real song/playlist title without requiring API keys.
 */
export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const rl = checkRateLimit(request, "music_resolve", 30, 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Too many metadata lookups. Wait a moment." },
      { status: 429 }
    );
  }

  const { searchParams } = new URL(request.url);
  const rawUrl = (searchParams.get("url") ?? "").trim();
  const parsed = parseSpotifyUrl(rawUrl);
  if (!parsed) {
    return NextResponse.json(
      { ok: false, message: "Invalid Spotify track or playlist URL." },
      { status: 400 }
    );
  }

  const canonical = `https://open.spotify.com/${parsed.kind}/${parsed.id}`;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(canonical)}`,
      { signal: controller.signal, cache: "force-cache" }
    );
    clearTimeout(timeout);

    if (res.ok) {
      const data = (await res.json()) as { title?: string; author_name?: string };
      return NextResponse.json({
        ok: true,
        spotifyId: parsed.id,
        embedKind: parsed.kind,
        title: sanitizeText(data.title ?? "", 60),
        artist: sanitizeText(
          data.author_name ?? (parsed.kind === "playlist" ? "Spotify Playlist" : "Spotify"),
          40
        ),
      });
    }
  } catch {
    // Offline or blocked: return parsed ID cleanly so user can still add it manually
  }

  return NextResponse.json({
    ok: true,
    spotifyId: parsed.id,
    embedKind: parsed.kind,
    title: "",
    artist: parsed.kind === "playlist" ? "Spotify Playlist" : "",
  });
}
