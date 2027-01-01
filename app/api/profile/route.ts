import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import {
  canViewUserContent,
  cleanupOrphanedMediaFile,
  getDb,
  isBlockedBetween,
  type DbExecutor,
} from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import {
  MAX_VISION_PHOTOS,
  NOTE_DURATION_MS,
  deriveDarkGlow,
  sanitizeHexColor,
  sanitizeImageUrl,
  sanitizeText,
} from "@/shared/utils/security";

type OwnedTable =
  | "postcards"
  | "tracks"
  | "notes"
  | "highlights"
  | "albums"
  | "vision_photos";

function isManagedMediaUrl(url: string | undefined | null): url is string {
  return Boolean(
    url && (url.startsWith("/api/media/") || url.includes("res.cloudinary.com/"))
  );
}

function sanitizeMediaPath(value: string | undefined | null): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/api/media/")) {
    return /^\/api\/media\/[a-zA-Z0-9._-]+$/.test(trimmed) ? trimmed : "";
  }
  return sanitizeImageUrl(trimmed);
}

async function ensureOwnedRowId(
  db: DbExecutor,
  table: OwnedTable,
  rawId: string | undefined,
  uid: string,
  prefix: string,
  usedIds: Set<string>
): Promise<string> {
  const cleaned = sanitizeText(rawId ?? "", 64);
  if (cleaned && !usedIds.has(cleaned)) {
    const conflict = await db.get<{ owner_id: string }>(
      `SELECT owner_id FROM ${table} WHERE id = ?`,
      cleaned
    );
    if (!conflict || conflict.owner_id === uid) {
      usedIds.add(cleaned);
      return cleaned;
    }
  }
  const fresh = `${prefix}-${crypto.randomUUID()}`;
  usedIds.add(fresh);
  return fresh;
}

export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Sign in required." },
      { status: 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const requestedHandle = searchParams.get("handle")?.trim();
  const db = await getDb();

  const user = requestedHandle
    ? await db.get<Record<string, unknown>>(
        "SELECT * FROM users WHERE lower(handle) = lower(?)",
        requestedHandle
      )
    : await db.get<Record<string, unknown>>(
        "SELECT * FROM users WHERE id = ?",
        session.id
      );

  if (!user) {
    return NextResponse.json({ ok: false, message: "Profile not found." }, { status: 404 });
  }

  const ownerId = String(user.id);
  const isAuthenticatedOwner = session.id === ownerId;

  if (!isAuthenticatedOwner && (await isBlockedBetween(db, session.id, ownerId))) {
    return NextResponse.json({ ok: false, message: "Profile unavailable." }, { status: 404 });
  }

  const [
    postsCountRow,
    followersCountRow,
    followingCountRow,
    followRow,
    settingsRow,
    canView,
  ] = await Promise.all([
    db.get<{ c: number }>(
      "SELECT COUNT(*) AS c FROM feed_posts WHERE author_id = ?",
      ownerId
    ),
    db.get<{ c: number }>(
      "SELECT COUNT(*) AS c FROM follows WHERE following_id = ?",
      ownerId
    ),
    db.get<{ c: number }>(
      "SELECT COUNT(*) AS c FROM follows WHERE follower_id = ?",
      ownerId
    ),
    !isAuthenticatedOwner
      ? db.get(
          "SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?",
          session.id,
          ownerId
        )
      : Promise.resolve(undefined),
    db.get<{ private_profile: number; show_watermark: number }>(
      "SELECT private_profile, show_watermark FROM user_settings WHERE user_id = ?",
      ownerId
    ),
    canViewUserContent(db, session.id, ownerId),
  ]);

  const realPostsCount = Number(postsCountRow?.c ?? 0);
  const realFollowersCount = Number(followersCountRow?.c ?? 0);
  const realFollowingCount = Number(followingCountRow?.c ?? 0);
  const isFollowing = !isAuthenticatedOwner ? Boolean(followRow) : false;
  const showWatermark = Boolean(settingsRow?.show_watermark ?? 1);

  if (!canView) {
    return NextResponse.json({
      ok: true,
      isAuthenticatedOwner: false,
      isFollowing: false,
      isPrivateLocked: true,
      showWatermark,
      ownerId,
      profile: {
        name: user.name,
        handle: user.handle,
        role: user.role,
        bio: user.bio,
        avatarUrl: user.avatar_url,
        postsCount: realPostsCount,
        followersCount: String(realFollowersCount),
        followingCount: realFollowingCount,
        protectedMode: true,
      },
      layoutMode: user.layout_mode,
      driftTheme: user.drift_theme,
      driftEnabled: Boolean(user.drift_enabled),
      postcards: [],
      tracks: [],
      note: null,
      highlights: [],
      albums: [],
      photos: [],
    });
  }

  const [postcards, tracks, rawNote, highlights, albums, rawPhotos] =
    await Promise.all([
      db.all(
        "SELECT id, title, location, image_url AS imageUrl, accent_color AS accentColor, glow_color AS glowColor FROM postcards WHERE owner_id = ? ORDER BY position ASC",
        ownerId
      ),
      db.all(
        "SELECT id, title, artist, spotify_id AS spotifyId, COALESCE(embed_kind, 'track') AS embedKind FROM tracks WHERE owner_id = ? AND spotify_id IS NOT NULL ORDER BY position ASC",
        ownerId
      ),
      db.get<Record<string, unknown>>(
        "SELECT * FROM notes WHERE owner_id = ? AND expires_at > ?",
        ownerId,
        Date.now()
      ),
      db.all(
        "SELECT id, label, image_url AS imageUrl, COALESCE(media_kind, 'image') AS mediaKind, caption FROM highlights WHERE owner_id = ? ORDER BY position ASC",
        ownerId
      ),
      db.all(
        "SELECT id, name FROM albums WHERE owner_id = ? ORDER BY position ASC",
        ownerId
      ),
      db.all<Record<string, unknown>>(
        "SELECT id, title, location, album_id AS albumId, image_url AS imageUrl, bookmarked, tilt_deg AS tiltDeg FROM vision_photos WHERE owner_id = ? ORDER BY position ASC",
        ownerId
      ),
    ]);

  const photos = rawPhotos.map((p) => ({
    ...p,
    bookmarked: Boolean(p.bookmarked),
  }));

  return NextResponse.json({
    ok: true,
    isAuthenticatedOwner,
    isFollowing,
    isPrivateLocked: false,
    showWatermark,
    ownerId,
    profile: {
      name: user.name,
      handle: user.handle,
      role: user.role,
      bio: user.bio,
      avatarUrl: user.avatar_url,
      postsCount: realPostsCount,
      followersCount: String(realFollowersCount),
      followingCount: realFollowingCount,
      protectedMode: Boolean(user.protected_mode),
    },
    layoutMode: user.layout_mode,
    driftTheme: user.drift_theme,
    driftEnabled: Boolean(user.drift_enabled),
    postcards,
    tracks,
    note: rawNote
      ? {
          id: rawNote.id,
          text: rawNote.text,
          createdAt: Number(rawNote.created_at),
          expiresAt: Number(rawNote.expires_at),
          track: rawNote.track_title
            ? {
                id: "note-track",
                title: rawNote.track_title,
                artist: rawNote.track_artist ?? "",
                spotifyId: rawNote.spotify_id ?? undefined,
                embedKind:
                  rawNote.embed_kind === "playlist" || rawNote.embed_kind === "album"
                    ? rawNote.embed_kind
                    : "track",
              }
            : undefined,
        }
      : null,
    highlights,
    albums,
    photos,
  });
}

export async function PUT(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Sign in to save changes to your profile." },
      { status: 401 }
    );
  }
  const rl = checkRateLimit(request, "profile_put", 40, 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Saving too fast. Wait a moment." },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      ownerId?: string;
      profile?: {
        name: string;
        role: string;
        bio: string;
        avatarUrl: string;
        protectedMode: boolean;
      };
      layoutMode?: "fixed" | "messy";
      driftTheme?: "calm" | "water" | "desert" | "snow";
      driftEnabled?: boolean;
      postcards?: Array<{
        id: string;
        title: string;
        location: string;
        imageUrl: string;
        accentColor: string;
      }>;
      tracks?: Array<{
        id: string;
        title: string;
        artist: string;
        spotifyId?: string;
        embedKind?: string;
        audioUrl?: string;
      }>;
      note?: {
        id: string;
        text: string;
        createdAt: number;
        expiresAt: number;
        track?: {
          title: string;
          artist: string;
          spotifyId?: string;
          embedKind?: string;
          audioUrl?: string;
        };
      } | null;
      highlights?: Array<{
        id: string;
        label: string;
        imageUrl: string;
        mediaKind?: string;
        caption: string;
      }>;
      albums?: Array<{ id: string; name: string }>;
      photos?: Array<{
        id: string;
        title: string;
        location: string;
        albumId: string;
        imageUrl: string;
        bookmarked: boolean;
        tiltDeg: number;
      }>;
    };

    if (body.ownerId && body.ownerId !== session.id) {
      return NextResponse.json(
        { ok: false, message: "Forbidden: only the profile owner can modify this profile." },
        { status: 403 }
      );
    }

    if (Array.isArray(body.photos) && body.photos.length > MAX_VISION_PHOTOS) {
      return NextResponse.json(
        { ok: false, message: `Vision Board limit is ${MAX_VISION_PHOTOS} photos.` },
        { status: 400 }
      );
    }

    const db = await getDb();
    const uid = session.id;

    const previousMediaUrls = new Set<string>();
    const [prevUser, prevCards, prevHighlights, prevPhotos] = await Promise.all([
      db.get<{ avatar_url: string }>("SELECT avatar_url FROM users WHERE id = ?", uid),
      db.all<{ image_url: string }>("SELECT image_url FROM postcards WHERE owner_id = ?", uid),
      db.all<{ image_url: string }>("SELECT image_url FROM highlights WHERE owner_id = ?", uid),
      db.all<{ image_url: string }>("SELECT image_url FROM vision_photos WHERE owner_id = ?", uid),
    ]);
    if (isManagedMediaUrl(prevUser?.avatar_url)) previousMediaUrls.add(prevUser.avatar_url);
    for (const r of [...prevCards, ...prevHighlights, ...prevPhotos]) {
      if (isManagedMediaUrl(r.image_url)) previousMediaUrls.add(r.image_url);
    }

    await db.transaction(async (tx) => {
      if (body.profile) {
        const nextName = sanitizeText(body.profile.name, 40) || session.name;
        const nextRole = sanitizeText(body.profile.role, 28).toUpperCase() || "CREATOR";
        const nextBio = sanitizeText(body.profile.bio, 220);
        const nextAvatar = sanitizeImageUrl(body.profile.avatarUrl, session.avatarUrl);
        const nextProtected = body.profile.protectedMode ? 1 : 0;
        const nextLayout = body.layoutMode === "fixed" ? "fixed" : "messy";
        const nextDrift = ["calm", "water", "desert", "snow"].includes(body.driftTheme ?? "")
          ? body.driftTheme!
          : "water";
        const nextDriftEnabled = body.driftEnabled === false ? 0 : 1;

        await tx.run(
          `UPDATE users SET name = ?, role = ?, bio = ?, avatar_url = ?, protected_mode = ?, layout_mode = ?, drift_theme = ?, drift_enabled = ? WHERE id = ?`,
          nextName,
          nextRole,
          nextBio,
          nextAvatar,
          nextProtected,
          nextLayout,
          nextDrift,
          nextDriftEnabled,
          uid
        );

        await tx.run(
          `INSERT INTO user_settings (user_id, anti_capture, drift_default)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             anti_capture = excluded.anti_capture,
             drift_default = excluded.drift_default`,
          uid,
          nextProtected,
          nextDrift
        );

        await tx.run(
          "UPDATE feed_posts SET author_name = ?, author_avatar = ? WHERE author_id = ?",
          nextName,
          nextAvatar,
          uid
        );
        await tx.run(
          "UPDATE reels SET author_avatar = ? WHERE owner_id = ?",
          nextAvatar,
          uid
        );
      }

      if (Array.isArray(body.postcards)) {
        const usedIds = new Set<string>();
        await tx.run("DELETE FROM postcards WHERE owner_id = ?", uid);
        const cards = body.postcards.slice(0, 12);
        for (let i = 0; i < cards.length; i++) {
          const c = cards[i];
          const safeImg = sanitizeImageUrl(c.imageUrl);
          if (!safeImg) continue;
          const safeColor = sanitizeHexColor(c.accentColor, "#eb6a52");
          const safeId = await ensureOwnedRowId(tx, "postcards", c.id, uid, "pc", usedIds);
          await tx.run(
            "INSERT INTO postcards (id, owner_id, title, location, image_url, accent_color, glow_color, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            safeId,
            uid,
            sanitizeText(c.title, 36),
            sanitizeText(c.location, 28).toUpperCase(),
            safeImg,
            safeColor,
            deriveDarkGlow(safeColor),
            i
          );
        }
      }

      if (Array.isArray(body.tracks)) {
        const usedIds = new Set<string>();
        await tx.run("DELETE FROM tracks WHERE owner_id = ?", uid);
        const tracks = body.tracks.slice(0, 30);
        for (let i = 0; i < tracks.length; i++) {
          const t = tracks[i];
          const safeTitle = sanitizeText(t.title, 60);
          const safeSpotify =
            t.spotifyId && /^[a-zA-Z0-9]{22}$/.test(t.spotifyId) ? t.spotifyId : null;
          if (!safeTitle || !safeSpotify) continue;
          const safeId = await ensureOwnedRowId(tx, "tracks", t.id, uid, "tr", usedIds);
          const safeKind = ["track", "playlist", "album"].includes(t.embedKind ?? "")
            ? t.embedKind!
            : "track";
          await tx.run(
            "INSERT INTO tracks (id, owner_id, title, artist, spotify_id, embed_kind, audio_url, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            safeId,
            uid,
            safeTitle,
            sanitizeText(t.artist, 40) || "Spotify",
            safeSpotify,
            safeKind,
            null,
            i
          );
        }
      }

      if (body.note !== undefined) {
        await tx.run("DELETE FROM notes WHERE owner_id = ?", uid);
        if (body.note) {
          const safeText = sanitizeText(body.note.text, 80);
          if (safeText) {
            const now = Date.now();
            const createdAt = Math.min(
              now,
              Math.max(now - NOTE_DURATION_MS, Number(body.note.createdAt) || now)
            );
            const maxExpiry = createdAt + NOTE_DURATION_MS;
            const expiresAt = Math.min(
              maxExpiry,
              Math.max(now + 60_000, Number(body.note.expiresAt) || maxExpiry)
            );
            const safeNoteId = await ensureOwnedRowId(
              tx,
              "notes",
              body.note.id,
              uid,
              "note",
              new Set<string>()
            );
            const safeSpotify =
              body.note.track?.spotifyId && /^[a-zA-Z0-9]{22}$/.test(body.note.track.spotifyId)
                ? body.note.track.spotifyId
                : null;
            const safeKind = ["track", "playlist", "album"].includes(
              body.note.track?.embedKind ?? ""
            )
              ? body.note.track!.embedKind!
              : "track";

            await tx.run(
              "INSERT INTO notes (id, owner_id, text, track_title, track_artist, spotify_id, embed_kind, audio_url, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
              safeNoteId,
              uid,
              safeText,
              safeSpotify && body.note.track?.title
                ? sanitizeText(body.note.track.title, 60)
                : null,
              safeSpotify && body.note.track?.artist
                ? sanitizeText(body.note.track.artist, 40)
                : null,
              safeSpotify,
              safeKind,
              createdAt,
              expiresAt
            );
          }
        }
      }

      if (Array.isArray(body.highlights)) {
        const usedIds = new Set<string>();
        await tx.run("DELETE FROM highlights WHERE owner_id = ?", uid);
        const hls = body.highlights.slice(0, 20);
        for (let i = 0; i < hls.length; i++) {
          const h = hls[i];
          const safeMedia = sanitizeMediaPath(h.imageUrl);
          if (!safeMedia) continue;
          const safeLabel = sanitizeText(h.label, 24);
          const safeId = await ensureOwnedRowId(tx, "highlights", h.id, uid, "hl", usedIds);
          const safeKind = h.mediaKind === "video" ? "video" : "image";
          await tx.run(
            "INSERT INTO highlights (id, owner_id, label, image_url, media_kind, caption, position) VALUES (?, ?, ?, ?, ?, ?, ?)",
            safeId,
            uid,
            safeLabel,
            safeMedia,
            safeKind,
            sanitizeText(h.caption, 80),
            i
          );
        }
      }

      const albumIdMap = new Map<string, string>();
      let defaultAlbumId = "";

      if (Array.isArray(body.albums)) {
        const usedIds = new Set<string>();
        await tx.run("DELETE FROM albums WHERE owner_id = ?", uid);
        const albs = body.albums.slice(0, 16);
        for (let i = 0; i < albs.length; i++) {
          const a = albs[i];
          const safeName = sanitizeText(a.name, 28);
          if (!safeName) continue;
          const safeId = await ensureOwnedRowId(tx, "albums", a.id, uid, "alb", usedIds);
          albumIdMap.set(a.id, safeId);
          if (!defaultAlbumId) defaultAlbumId = safeId;
          await tx.run(
            "INSERT INTO albums (id, owner_id, name, position) VALUES (?, ?, ?, ?)",
            safeId,
            uid,
            safeName,
            i
          );
        }
      } else {
        const existingAlbums = await tx.all<{ id: string }>(
          "SELECT id FROM albums WHERE owner_id = ? ORDER BY position ASC",
          uid
        );
        for (const a of existingAlbums) {
          albumIdMap.set(a.id, a.id);
          if (!defaultAlbumId) defaultAlbumId = a.id;
        }
      }

      if (!defaultAlbumId) {
        defaultAlbumId = `alb-${crypto.randomUUID()}`;
        await tx.run(
          "INSERT INTO albums (id, owner_id, name, position) VALUES (?, ?, 'Highlights', 0)",
          defaultAlbumId,
          uid
        );
      }

      if (Array.isArray(body.photos)) {
        const usedIds = new Set<string>();
        await tx.run("DELETE FROM vision_photos WHERE owner_id = ?", uid);
        const photos = body.photos.slice(0, MAX_VISION_PHOTOS);
        for (let i = 0; i < photos.length; i++) {
          const p = photos[i];
          const safeImg = sanitizeImageUrl(p.imageUrl);
          if (!safeImg) continue;
          const safeId = await ensureOwnedRowId(tx, "vision_photos", p.id, uid, "ph", usedIds);
          const resolvedAlbumId = albumIdMap.get(p.albumId) ?? defaultAlbumId;
          await tx.run(
            "INSERT INTO vision_photos (id, owner_id, album_id, title, location, image_url, bookmarked, tilt_deg, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            safeId,
            uid,
            resolvedAlbumId,
            sanitizeText(p.title, 40),
            sanitizeText(p.location, 28),
            safeImg,
            p.bookmarked ? 1 : 0,
            Number(p.tiltDeg) || 0,
            i
          );
        }
      }
    });

    await Promise.all(
      Array.from(previousMediaUrls).map((oldUrl) => cleanupOrphanedMediaFile(db, oldUrl))
    );

    return NextResponse.json({ ok: true, saved: true });
  } catch {
    return NextResponse.json(
      { ok: false, message: "Could not save profile changes." },
      { status: 500 }
    );
  }
}
