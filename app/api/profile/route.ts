import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import {
  canViewUserContent,
  cleanupOrphanedMediaFile,
  getDb,
  isBlockedBetween,
  runInTransaction,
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

function sanitizeMediaPath(value: string | undefined | null): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/api/media/")) {
    return /^\/api\/media\/[a-zA-Z0-9._-]+$/.test(trimmed) ? trimmed : "";
  }
  return sanitizeImageUrl(trimmed);
}

function ensureOwnedRowId(
  db: ReturnType<typeof getDb>,
  table: OwnedTable,
  rawId: string | undefined,
  uid: string,
  prefix: string,
  usedIds: Set<string>
): string {
  const cleaned = sanitizeText(rawId ?? "", 64);
  if (cleaned && !usedIds.has(cleaned)) {
    const conflict = db
      .prepare(`SELECT owner_id FROM ${table} WHERE id = ?`)
      .get(cleaned) as { owner_id: string } | undefined;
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
  const db = getDb();

  const user = requestedHandle
    ? (db
        .prepare("SELECT * FROM users WHERE lower(handle) = lower(?)")
        .get(requestedHandle) as Record<string, unknown> | undefined)
    : (db
        .prepare("SELECT * FROM users WHERE id = ?")
        .get(session.id) as Record<string, unknown> | undefined);

  if (!user) {
    return NextResponse.json({ ok: false, message: "Profile not found." }, { status: 404 });
  }

  const ownerId = String(user.id);
  const isAuthenticatedOwner = session.id === ownerId;

  if (!isAuthenticatedOwner && isBlockedBetween(db, session.id, ownerId)) {
    return NextResponse.json({ ok: false, message: "Profile unavailable." }, { status: 404 });
  }

  const realPostsCount = (
    db.prepare("SELECT COUNT(*) as c FROM feed_posts WHERE author_id = ?").get(ownerId) as { c: number }
  ).c;
  const realFollowersCount = (
    db.prepare("SELECT COUNT(*) as c FROM follows WHERE following_id = ?").get(ownerId) as { c: number }
  ).c;
  const realFollowingCount = (
    db.prepare("SELECT COUNT(*) as c FROM follows WHERE follower_id = ?").get(ownerId) as { c: number }
  ).c;
  const isFollowing = !isAuthenticatedOwner
    ? Boolean(
        db
          .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?")
          .get(session.id, ownerId)
      )
    : false;

  const settingsRow = db
    .prepare("SELECT private_profile, show_watermark FROM user_settings WHERE user_id = ?")
    .get(ownerId) as { private_profile: number; show_watermark: number } | undefined;
  const showWatermark = Boolean(settingsRow?.show_watermark ?? 1);
  const canView = canViewUserContent(db, session.id, ownerId);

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

  const postcards = db
    .prepare(
      "SELECT id, title, location, image_url AS imageUrl, accent_color AS accentColor, glow_color AS glowColor FROM postcards WHERE owner_id = ? ORDER BY position ASC"
    )
    .all(ownerId);
  const tracks = db
    .prepare(
      "SELECT id, title, artist, spotify_id AS spotifyId, COALESCE(embed_kind, 'track') AS embedKind FROM tracks WHERE owner_id = ? AND spotify_id IS NOT NULL ORDER BY position ASC"
    )
    .all(ownerId);
  const rawNote = db
    .prepare("SELECT * FROM notes WHERE owner_id = ? AND expires_at > ?")
    .get(ownerId, Date.now()) as Record<string, unknown> | undefined;
  const highlights = db
    .prepare(
      "SELECT id, label, image_url AS imageUrl, COALESCE(media_kind, 'image') AS mediaKind, caption FROM highlights WHERE owner_id = ? ORDER BY position ASC"
    )
    .all(ownerId);
  const albums = db
    .prepare("SELECT id, name FROM albums WHERE owner_id = ? ORDER BY position ASC")
    .all(ownerId);
  const photos = db
    .prepare(
      "SELECT id, title, location, album_id AS albumId, image_url AS imageUrl, bookmarked, tilt_deg AS tiltDeg FROM vision_photos WHERE owner_id = ? ORDER BY position ASC"
    )
    .all(ownerId)
    .map((p) => ({
      ...(p as Record<string, unknown>),
      bookmarked: Boolean((p as Record<string, unknown>).bookmarked),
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
          createdAt: rawNote.created_at,
          expiresAt: rawNote.expires_at,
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

    const db = getDb();
    const uid = session.id;

    const previousMediaUrls = new Set<string>();
    const prevUser = db
      .prepare("SELECT avatar_url FROM users WHERE id = ?")
      .get(uid) as { avatar_url: string } | undefined;
    if (prevUser?.avatar_url?.startsWith("/api/media/")) previousMediaUrls.add(prevUser.avatar_url);

    for (const tbl of ["postcards", "highlights", "vision_photos"] as const) {
      const rows = db
        .prepare(`SELECT image_url FROM ${tbl} WHERE owner_id = ?`)
        .all(uid) as Array<{ image_url: string }>;
      for (const r of rows) {
        if (r.image_url?.startsWith("/api/media/")) previousMediaUrls.add(r.image_url);
      }
    }

    runInTransaction(db, () => {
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

        db.prepare(
          `UPDATE users SET name = ?, role = ?, bio = ?, avatar_url = ?, protected_mode = ?, layout_mode = ?, drift_theme = ?, drift_enabled = ? WHERE id = ?`
        ).run(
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

        db.prepare(
          `INSERT INTO user_settings (user_id, anti_capture, drift_default)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             anti_capture = excluded.anti_capture,
             drift_default = excluded.drift_default`
        ).run(uid, nextProtected, nextDrift);

        db.prepare(
          "UPDATE feed_posts SET author_name = ?, author_avatar = ? WHERE author_id = ?"
        ).run(nextName, nextAvatar, uid);
        db.prepare("UPDATE reels SET author_avatar = ? WHERE owner_id = ?").run(
          nextAvatar,
          uid
        );
      }

      if (Array.isArray(body.postcards)) {
        const usedIds = new Set<string>();
        db.prepare("DELETE FROM postcards WHERE owner_id = ?").run(uid);
        const ins = db.prepare(
          "INSERT INTO postcards (id, owner_id, title, location, image_url, accent_color, glow_color, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        );
        body.postcards.slice(0, 12).forEach((c, i) => {
          const safeImg = sanitizeImageUrl(c.imageUrl);
          if (!safeImg) return;
          const safeColor = sanitizeHexColor(c.accentColor, "#eb6a52");
          const safeId = ensureOwnedRowId(db, "postcards", c.id, uid, "pc", usedIds);
          ins.run(
            safeId,
            uid,
            sanitizeText(c.title, 36),
            sanitizeText(c.location, 28).toUpperCase(),
            safeImg,
            safeColor,
            deriveDarkGlow(safeColor),
            i
          );
        });
      }

      if (Array.isArray(body.tracks)) {
        const usedIds = new Set<string>();
        db.prepare("DELETE FROM tracks WHERE owner_id = ?").run(uid);
        const ins = db.prepare(
          "INSERT INTO tracks (id, owner_id, title, artist, spotify_id, embed_kind, audio_url, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        );
        body.tracks.slice(0, 30).forEach((t, i) => {
          const safeTitle = sanitizeText(t.title, 60);
          const safeSpotify =
            t.spotifyId && /^[a-zA-Z0-9]{22}$/.test(t.spotifyId) ? t.spotifyId : null;
          if (!safeTitle || !safeSpotify) return;
          const safeId = ensureOwnedRowId(db, "tracks", t.id, uid, "tr", usedIds);
          const safeKind = ["track", "playlist", "album"].includes(t.embedKind ?? "")
            ? t.embedKind!
            : "track";
          ins.run(
            safeId,
            uid,
            safeTitle,
            sanitizeText(t.artist, 40) || "Spotify",
            safeSpotify,
            safeKind,
            null,
            i
          );
        });
      }

      if (body.note !== undefined) {
        db.prepare("DELETE FROM notes WHERE owner_id = ?").run(uid);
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
            const safeNoteId = ensureOwnedRowId(
              db,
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

            db.prepare(
              "INSERT INTO notes (id, owner_id, text, track_title, track_artist, spotify_id, embed_kind, audio_url, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)"
            ).run(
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
        db.prepare("DELETE FROM highlights WHERE owner_id = ?").run(uid);
        const ins = db.prepare(
          "INSERT INTO highlights (id, owner_id, label, image_url, media_kind, caption, position) VALUES (?, ?, ?, ?, ?, ?, ?)"
        );
        body.highlights.slice(0, 20).forEach((h, i) => {
          const safeMedia = sanitizeMediaPath(h.imageUrl);
          if (!safeMedia) return;
          const safeLabel = sanitizeText(h.label, 24);
          const safeId = ensureOwnedRowId(db, "highlights", h.id, uid, "hl", usedIds);
          const safeKind = h.mediaKind === "video" ? "video" : "image";
          ins.run(safeId, uid, safeLabel, safeMedia, safeKind, sanitizeText(h.caption, 80), i);
        });
      }

      const albumIdMap = new Map<string, string>();
      let defaultAlbumId = "";

      if (Array.isArray(body.albums)) {
        const usedIds = new Set<string>();
        db.prepare("DELETE FROM albums WHERE owner_id = ?").run(uid);
        const ins = db.prepare(
          "INSERT INTO albums (id, owner_id, name, position) VALUES (?, ?, ?, ?)"
        );
        body.albums.slice(0, 16).forEach((a, i) => {
          const safeName = sanitizeText(a.name, 28);
          if (!safeName) return;
          const safeId = ensureOwnedRowId(db, "albums", a.id, uid, "alb", usedIds);
          albumIdMap.set(a.id, safeId);
          if (!defaultAlbumId) defaultAlbumId = safeId;
          ins.run(safeId, uid, safeName, i);
        });
      } else {
        const existingAlbums = db
          .prepare("SELECT id FROM albums WHERE owner_id = ? ORDER BY position ASC")
          .all(uid) as Array<{ id: string }>;
        for (const a of existingAlbums) {
          albumIdMap.set(a.id, a.id);
          if (!defaultAlbumId) defaultAlbumId = a.id;
        }
      }

      if (!defaultAlbumId) {
        defaultAlbumId = `alb-${crypto.randomUUID()}`;
        db.prepare("INSERT INTO albums (id, owner_id, name, position) VALUES (?, ?, 'Highlights', 0)").run(
          defaultAlbumId,
          uid
        );
      }

      if (Array.isArray(body.photos)) {
        const usedIds = new Set<string>();
        db.prepare("DELETE FROM vision_photos WHERE owner_id = ?").run(uid);
        const ins = db.prepare(
          "INSERT INTO vision_photos (id, owner_id, album_id, title, location, image_url, bookmarked, tilt_deg, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        );
        body.photos.slice(0, MAX_VISION_PHOTOS).forEach((p, i) => {
          const safeImg = sanitizeImageUrl(p.imageUrl);
          if (!safeImg) return;
          const safeId = ensureOwnedRowId(db, "vision_photos", p.id, uid, "ph", usedIds);
          const resolvedAlbumId = albumIdMap.get(p.albumId) ?? defaultAlbumId;
          ins.run(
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
        });
      }
    });

    for (const oldUrl of previousMediaUrls) {
      cleanupOrphanedMediaFile(db, oldUrl);
    }

    return NextResponse.json({ ok: true, saved: true });
  } catch {
    return NextResponse.json(
      { ok: false, message: "Could not save profile changes." },
      { status: 500 }
    );
  }
}
