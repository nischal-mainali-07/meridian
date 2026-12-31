import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  INITIAL_ALBUMS,
  INITIAL_HIGHLIGHTS,
  INITIAL_NOTE,
  INITIAL_PHOTOS,
  INITIAL_POSTCARDS,
  INITIAL_PROFILE,
  INITIAL_TRACKS,
} from "@/shared/utils/mockData";

function resolveWritableDataDir(): string {
  const candidates = [
    process.env.MERIDIAN_DATA_DIR?.trim(),
    path.join(process.cwd(), "data"),
    path.join(os.tmpdir(), "meridian-data"),
  ].filter((c): c is string => Boolean(c));

  for (const dir of candidates) {
    try {
      fs.mkdirSync(path.join(dir, "uploads"), { recursive: true });
      const probe = path.join(dir, ".write-probe");
      fs.writeFileSync(probe, "ok");
      fs.unlinkSync(probe);
      return dir;
    } catch {
      // Try next writable directory (e.g. /tmp fallback on read-only serverless hosts)
    }
  }
  return path.join(os.tmpdir(), "meridian-data");
}

export const DATA_DIR = resolveWritableDataDir();
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const DB_PATH = path.join(DATA_DIR, "meridian.db");

let dbInstance: DatabaseSync | null = null;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPasswordAsync(
  password: string,
  stored: string
): Promise<boolean> {
  const [salt, keyHex] = stored.split(":");
  if (!salt || !keyHex) return false;
  const storedBuf = Buffer.from(keyHex, "hex");
  if (storedBuf.length !== 64) return false;
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return (
    derived.length === storedBuf.length &&
    crypto.timingSafeEqual(derived, storedBuf)
  );
}

/** Runs `fn` atomically inside a SQLite transaction, rolling back on error. */
export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE;");
  try {
    const result = fn();
    db.exec("COMMIT;");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // Ignore secondary rollback error
    }
    throw err;
  }
}

/** Checks whether either user has blocked the other. */
export function isBlockedBetween(
  db: DatabaseSync,
  userA: string,
  userB: string
): boolean {
  if (!userA || !userB || userA === userB) return false;
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM blocked_users
         WHERE (blocker_id = ? AND blocked_id = ?)
            OR (blocker_id = ? AND blocked_id = ?)
         LIMIT 1`
      )
      .get(userA, userB, userB, userA)
  );
}

/** Checks whether `viewerId` is allowed to view content owned by `ownerId`. */
export function canViewUserContent(
  db: DatabaseSync,
  viewerId: string,
  ownerId: string
): boolean {
  if (!ownerId) return true;
  if (viewerId && viewerId === ownerId) return true;
  if (viewerId && isBlockedBetween(db, viewerId, ownerId)) return false;
  const setting = db
    .prepare("SELECT private_profile FROM user_settings WHERE user_id = ?")
    .get(ownerId) as { private_profile: number } | undefined;
  if (!setting || !setting.private_profile) return true;
  if (!viewerId) return false;
  return Boolean(
    db
      .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?")
      .get(viewerId, ownerId)
  );
}

/** Deletes an uploaded `/api/media/<file>` from disk once no database row references it. */
export function cleanupOrphanedMediaFile(db: DatabaseSync, mediaUrl?: string | null) {
  if (!mediaUrl || !mediaUrl.startsWith("/api/media/")) return;
  const safeName = path.basename(mediaUrl.slice("/api/media/".length));
  if (!/^[a-zA-Z0-9._-]+$/.test(safeName)) return;
  const canonicalUrl = `/api/media/${safeName}`;

  const refs = db
    .prepare(
      `SELECT (
        (SELECT COUNT(*) FROM users WHERE avatar_url = ?) +
        (SELECT COUNT(*) FROM postcards WHERE image_url = ?) +
        (SELECT COUNT(*) FROM highlights WHERE image_url = ?) +
        (SELECT COUNT(*) FROM vision_photos WHERE image_url = ?) +
        (SELECT COUNT(*) FROM feed_posts WHERE image_url = ?) +
        (SELECT COUNT(*) FROM stories WHERE image_url = ?) +
        (SELECT COUNT(*) FROM reels WHERE media_url = ?)
      ) AS total`
    )
    .get(
      canonicalUrl,
      canonicalUrl,
      canonicalUrl,
      canonicalUrl,
      canonicalUrl,
      canonicalUrl,
      canonicalUrl
    ) as { total: number };

  if (refs.total === 0) {
    const filePath = path.join(UPLOAD_DIR, safeName);
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Ignore file deletion failures
    }
  }
}

export function createNotification(
  db: DatabaseSync,
  recipientId: string,
  actorId: string,
  actorHandle: string,
  type: "likes" | "comments" | "follows" | "messages",
  text: string,
  link: string
) {
  if (!recipientId || recipientId === actorId) return;

  if (type === "messages") {
    const row = db
      .prepare("SELECT dm_alerts FROM user_settings WHERE user_id = ?")
      .get(recipientId) as { dm_alerts: number } | undefined;
    if (row && row.dm_alerts === 0) return;
  }

  // Deduplicate repeated toggle notifications (e.g. rapid Like/Unlike or Follow/Unfollow)
  if (type === "likes" || type === "follows") {
    const existing = db
      .prepare(
        `SELECT id FROM notifications
         WHERE recipient_id = ?
           AND (actor_id = ? OR lower(actor_handle) = lower(?))
           AND type = ?
           AND text = ?
         LIMIT 1`
      )
      .get(recipientId, actorId, actorHandle, type, text) as { id: string } | undefined;
    if (existing) {
      db.prepare(
        "UPDATE notifications SET actor_id = ?, actor_handle = ?, created_at = ?, is_read = 0, link = ? WHERE id = ?"
      ).run(actorId, actorHandle, Date.now(), link, existing.id);
      return;
    }
  }

  db.prepare(
    `INSERT INTO notifications (id, recipient_id, actor_id, actor_handle, type, text, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    `ntf-${crypto.randomUUID()}`,
    recipientId,
    actorId,
    actorHandle,
    type,
    text,
    link,
    Date.now()
  );
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA cache_size = -32000;");
  db.exec("PRAGMA temp_store = MEMORY;");

  // Remove orphaned legacy OTP table if present
  db.exec("DROP TABLE IF EXISTS otp_codes;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      handle TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL DEFAULT 'CREATOR',
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      posts_count INTEGER NOT NULL DEFAULT 0,
      followers_count TEXT NOT NULL DEFAULT '0',
      following_count INTEGER NOT NULL DEFAULT 0,
      protected_mode INTEGER NOT NULL DEFAULT 1,
      layout_mode TEXT NOT NULL DEFAULT 'messy',
      drift_theme TEXT NOT NULL DEFAULT 'water',
      drift_enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS follows (
      follower_id TEXT NOT NULL,
      following_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (follower_id, following_id),
      FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS postcards (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL,
      accent_color TEXT NOT NULL,
      glow_color TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      spotify_id TEXT,
      position INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      owner_id TEXT UNIQUE NOT NULL,
      text TEXT NOT NULL,
      track_title TEXT,
      track_artist TEXT,
      spotify_id TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS highlights (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      label TEXT NOT NULL,
      image_url TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS albums (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS vision_photos (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      album_id TEXT NOT NULL,
      title TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL,
      bookmarked INTEGER NOT NULL DEFAULT 0,
      tilt_deg REAL NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS feed_posts (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_handle TEXT NOT NULL,
      author_avatar TEXT NOT NULL,
      album TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL,
      caption TEXT NOT NULL,
      likes INTEGER NOT NULL DEFAULT 0,
      accent_color TEXT NOT NULL DEFAULT '#eb6a52',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS post_likes (
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES feed_posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS post_saves (
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES feed_posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS feed_comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      author_handle TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (post_id) REFERENCES feed_posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      members INTEGER NOT NULL DEFAULT 2,
      pinned_message TEXT NOT NULL DEFAULT '',
      request_status TEXT NOT NULL DEFAULT 'auto',
      requester_id TEXT NOT NULL DEFAULT '',
      peer_a_id TEXT NOT NULL DEFAULT '',
      peer_b_id TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS channel_members (
      channel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (channel_id, user_id),
      FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      recipient_id TEXT NOT NULL,
      actor_handle TEXT NOT NULL,
      type TEXT NOT NULL,
      text TEXT NOT NULL,
      link TEXT NOT NULL DEFAULT '/home',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS search_history (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      query TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY,
      private_profile INTEGER NOT NULL DEFAULT 0,
      two_factor_otp INTEGER NOT NULL DEFAULT 1,
      anti_capture INTEGER NOT NULL DEFAULT 1,
      show_watermark INTEGER NOT NULL DEFAULT 1,
      email_alerts INTEGER NOT NULL DEFAULT 1,
      dm_alerts INTEGER NOT NULL DEFAULT 1,
      drift_default TEXT NOT NULL DEFAULT 'water',
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stories (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      image_url TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reels (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      author_handle TEXT NOT NULL,
      author_avatar TEXT NOT NULL,
      media_url TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'video',
      caption TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      duration_sec INTEGER NOT NULL DEFAULT 15,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reel_likes (
      reel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      PRIMARY KEY (reel_id, user_id),
      FOREIGN KEY (reel_id) REFERENCES reels(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reel_saves (
      reel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (reel_id, user_id),
      FOREIGN KEY (reel_id) REFERENCES reels(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reel_reposts (
      reel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      PRIMARY KEY (reel_id, user_id),
      FOREIGN KEY (reel_id) REFERENCES reels(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reel_comments (
      id TEXT PRIMARY KEY,
      reel_id TEXT NOT NULL,
      author_handle TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (reel_id) REFERENCES reels(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reel_reports (
      id TEXT PRIMARY KEY,
      reel_id TEXT NOT NULL,
      reporter_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (reel_id) REFERENCES reels(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS auth_verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS feed_comment_likes (
      comment_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (comment_id, user_id),
      FOREIGN KEY (comment_id) REFERENCES feed_comments(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blocked_users (
      blocker_id TEXT NOT NULL,
      blocked_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  const ensureCol = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl};`);
    }
  };

  ensureCol("users", "email_verified", "INTEGER NOT NULL DEFAULT 1");
  ensureCol("notifications", "actor_id", "TEXT NOT NULL DEFAULT ''");
  ensureCol("reel_saves", "created_at", "INTEGER NOT NULL DEFAULT 0");
  ensureCol("stories", "media_kind", "TEXT NOT NULL DEFAULT 'image'");
  ensureCol("highlights", "media_kind", "TEXT NOT NULL DEFAULT 'image'");
  ensureCol("tracks", "embed_kind", "TEXT NOT NULL DEFAULT 'track'");
  ensureCol("tracks", "audio_url", "TEXT");
  ensureCol("notes", "embed_kind", "TEXT NOT NULL DEFAULT 'track'");
  ensureCol("notes", "audio_url", "TEXT");
  ensureCol("feed_comments", "parent_id", "TEXT");
  ensureCol("feed_comments", "author_id", "TEXT NOT NULL DEFAULT ''");
  ensureCol("user_settings", "allow_comments", "TEXT NOT NULL DEFAULT 'everyone'");
  ensureCol("user_settings", "allow_messages", "TEXT NOT NULL DEFAULT 'everyone'");
  ensureCol("user_settings", "show_activity", "INTEGER NOT NULL DEFAULT 1");

  // Safe column migrations for pre-existing channels tables
  const channelCols = db.prepare("PRAGMA table_info(channels)").all() as Array<{ name: string }>;
  const colNames = new Set(channelCols.map((c) => c.name));
  if (!colNames.has("pinned_message")) {
    db.exec("ALTER TABLE channels ADD COLUMN pinned_message TEXT NOT NULL DEFAULT '';");
  }
  if (!colNames.has("request_status")) {
    db.exec("ALTER TABLE channels ADD COLUMN request_status TEXT NOT NULL DEFAULT 'auto';");
  }
  if (!colNames.has("requester_id")) {
    db.exec("ALTER TABLE channels ADD COLUMN requester_id TEXT NOT NULL DEFAULT '';");
  }
  if (!colNames.has("peer_a_id")) {
    db.exec("ALTER TABLE channels ADD COLUMN peer_a_id TEXT NOT NULL DEFAULT '';");
  }
  if (!colNames.has("peer_b_id")) {
    db.exec("ALTER TABLE channels ADD COLUMN peer_b_id TEXT NOT NULL DEFAULT '';");
  }

  // Indexes for fast relational queries
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id);
    CREATE INDEX IF NOT EXISTS idx_postcards_owner ON postcards(owner_id, position);
    CREATE INDEX IF NOT EXISTS idx_tracks_owner ON tracks(owner_id, position);
    CREATE INDEX IF NOT EXISTS idx_highlights_owner ON highlights(owner_id, position);
    CREATE INDEX IF NOT EXISTS idx_albums_owner ON albums(owner_id, position);
    CREATE INDEX IF NOT EXISTS idx_vision_photos_owner ON vision_photos(owner_id, position);
    CREATE INDEX IF NOT EXISTS idx_feed_posts_created ON feed_posts(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_feed_posts_author ON feed_posts(author_id);
    CREATE INDEX IF NOT EXISTS idx_feed_comments_post ON feed_comments(post_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_channel_members_user ON channel_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_search_history_user ON search_history(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_stories_expires ON stories(expires_at, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reels_created ON reels(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reel_comments_reel ON reel_comments(reel_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_auth_verif_user ON auth_verifications(user_id, purpose);
    CREATE INDEX IF NOT EXISTS idx_blocked_blocker ON blocked_users(blocker_id);
    CREATE INDEX IF NOT EXISTS idx_blocked_target ON blocked_users(blocked_id);
    CREATE INDEX IF NOT EXISTS idx_users_lower_email ON users(lower(email));
    CREATE INDEX IF NOT EXISTS idx_users_lower_handle ON users(lower(handle));
    CREATE INDEX IF NOT EXISTS idx_feed_comments_parent ON feed_comments(parent_id);
    CREATE INDEX IF NOT EXISTS idx_post_saves_user ON post_saves(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reel_saves_user ON reel_saves(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_channels_peers ON channels(peer_a_id, peer_b_id);
  `);

  if (process.env.SEED_DEMO_DATA !== "false") {
    seedInitialDemoDataOnce(db);
  }

  reconcileFollowsAndNotifications(db);

  dbInstance = db;
  return db;
}

function reconcileFollowsAndNotifications(db: DatabaseSync) {
  // Backfill actor_id on older notifications where possible
  db.exec(`
    UPDATE notifications
    SET actor_id = COALESCE(
      (SELECT u.id FROM users u WHERE lower(u.handle) = lower(notifications.actor_handle) LIMIT 1),
      ''
    )
    WHERE actor_id = '';
  `);

  // Remove ghost notifications from deleted accounts
  db.exec(`
    DELETE FROM notifications
    WHERE (actor_id != '' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = notifications.actor_id))
       OR (actor_id = '' AND NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.handle) = lower(notifications.actor_handle)));
  `);

  // Remove stale "started following you" notifications when that user no longer follows the recipient
  db.exec(`
    DELETE FROM notifications
    WHERE type = 'follows'
      AND NOT EXISTS (
        SELECT 1 FROM follows f
        JOIN users u ON u.id = f.follower_id
        WHERE f.following_id = notifications.recipient_id
          AND (u.id = notifications.actor_id OR lower(u.handle) = lower(notifications.actor_handle))
      );
  `);

  // Collapse any historical duplicate follow/like notifications to the most recent row
  db.exec(`
    DELETE FROM notifications
    WHERE type IN ('follows', 'likes')
      AND rowid NOT IN (
        SELECT MAX(rowid)
        FROM notifications
        WHERE type IN ('follows', 'likes')
        GROUP BY recipient_id, lower(actor_handle), type, text
      );
  `);

  // Sync cached followers_count & following_count columns on users with real follows rows
  db.exec(`
    UPDATE users
    SET followers_count = CAST((SELECT COUNT(*) FROM follows f WHERE f.following_id = users.id) AS TEXT),
        following_count = (SELECT COUNT(*) FROM follows f WHERE f.follower_id = users.id);
  `);
}

function getMetaFlag(db: DatabaseSync, key: string): boolean {
  const row = db.prepare("SELECT value FROM app_meta WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value === "1";
}

function setMetaFlag(db: DatabaseSync, key: string) {
  db.prepare(
    "INSERT INTO app_meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
  ).run(key);
}

function seedInitialDemoDataOnce(db: DatabaseSync) {
  const existingUsers = (db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number }).c;
  const now = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;

  if (existingUsers === 0) {
    const ownerId = "user-julian";

    db.prepare(
      `INSERT INTO users (id, email, password_hash, name, handle, role, bio, avatar_url, posts_count, followers_count, following_count, protected_mode, layout_mode, drift_theme, drift_enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'messy', 'water', 1, ?)`
    ).run(
      ownerId,
      "julian@meridian.app",
      hashPassword("meridian123"),
      INITIAL_PROFILE.name,
      INITIAL_PROFILE.handle,
      INITIAL_PROFILE.role,
      INITIAL_PROFILE.bio,
      INITIAL_PROFILE.avatarUrl,
      INITIAL_PROFILE.postsCount,
      INITIAL_PROFILE.followersCount,
      INITIAL_PROFILE.followingCount,
      now
    );

    const insCard = db.prepare(
      `INSERT INTO postcards (id, owner_id, title, location, image_url, accent_color, glow_color, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    INITIAL_POSTCARDS.forEach((c, i) =>
      insCard.run(c.id, ownerId, c.title, c.location, c.imageUrl, c.accentColor, c.glowColor, i)
    );

    const insTrack = db.prepare(
      `INSERT INTO tracks (id, owner_id, title, artist, spotify_id, position) VALUES (?, ?, ?, ?, ?, ?)`
    );
    INITIAL_TRACKS.forEach((t, i) =>
      insTrack.run(t.id, ownerId, t.title, t.artist, t.spotifyId ?? null, i)
    );

    db.prepare(
      `INSERT INTO notes (id, owner_id, text, track_title, track_artist, spotify_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      INITIAL_NOTE.id,
      ownerId,
      INITIAL_NOTE.text,
      INITIAL_NOTE.track?.title ?? null,
      INITIAL_NOTE.track?.artist ?? null,
      INITIAL_NOTE.track?.spotifyId ?? null,
      now,
      now + DAY_MS
    );

    const insHl = db.prepare(
      `INSERT INTO highlights (id, owner_id, label, image_url, caption, position) VALUES (?, ?, ?, ?, ?, ?)`
    );
    INITIAL_HIGHLIGHTS.forEach((h, i) =>
      insHl.run(h.id, ownerId, h.label, h.imageUrl, h.caption, i)
    );

    const insAlbum = db.prepare(
      `INSERT INTO albums (id, owner_id, name, position) VALUES (?, ?, ?, ?)`
    );
    INITIAL_ALBUMS.forEach((a, i) => insAlbum.run(a.id, ownerId, a.name, i));

    const insPhoto = db.prepare(
      `INSERT INTO vision_photos (id, owner_id, album_id, title, location, image_url, bookmarked, tilt_deg, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    INITIAL_PHOTOS.forEach((p, i) =>
      insPhoto.run(
        p.id,
        ownerId,
        p.albumId,
        p.title,
        p.location,
        p.imageUrl,
        p.bookmarked ? 1 : 0,
        p.tiltDeg,
        i
      )
    );

    db.prepare(
      `INSERT OR IGNORE INTO user_settings (user_id, two_factor_otp) VALUES (?, 0)`
    ).run(ownerId);

    const insFeed = db.prepare(
      `INSERT INTO feed_posts (id, author_id, author_name, author_handle, author_avatar, album, location, image_url, caption, likes, accent_color, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insFeed.run(
      "fp-1",
      ownerId,
      "Julian Vance",
      "@julian.vance",
      INITIAL_PROFILE.avatarUrl,
      "Architecture",
      "Marrakesh",
      "https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=900&q=80",
      "Warm terracotta dusk right before the courtyard lights turned on.",
      0,
      "#eb6a52",
      now - 3600000
    );
    insFeed.run(
      "fp-2",
      "user-elena",
      "Elena Rostova",
      "@elena.frames",
      "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80",
      "Travel",
      "Crete",
      "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80",
      "Morning tide with zero wind. Paired this with my Cobalt postcard theme.",
      0,
      "#5a9ef5",
      now - 7200000
    );
    insFeed.run(
      "fp-3",
      "user-sora",
      "Sora Takahashi",
      "@sora.night",
      "https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=200&q=80",
      "Night",
      "Tokyo",
      "https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=900&q=80",
      "Rain reflections on 35mm after midnight.",
      0,
      "#9b7bf7",
      now - 10800000
    );

    db.prepare(
      `INSERT INTO feed_comments (id, post_id, author_handle, body, created_at) VALUES (?, ?, ?, ?, ?)`
    ).run("c-1", "fp-1", "@elena.frames", "The shadows on that wall are unreal.", now - 1800000);

    const insCh = db.prepare(
      `INSERT INTO channels (id, kind, name, subtitle, members, pinned_message, request_status, requester_id, peer_a_id, peer_b_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insCh.run(
      "ch-1",
      "community",
      "Analog & Film Club",
      "Color palettes, 35mm scans & mood boards",
      3,
      "Share your favorite postcard palette for this week.",
      "accepted",
      "user-julian",
      "",
      ""
    );
    insCh.run(
      "ch-2",
      "community",
      "Architecture Archive",
      "Brutalism, courtyards & quiet concrete",
      3,
      "Weekly theme: light through concrete stairs.",
      "accepted",
      "user-julian",
      "",
      ""
    );
    insCh.run(
      "dm-1",
      "dm",
      "Elena Rostova",
      "@elena.frames",
      2,
      "",
      "accepted",
      "",
      "user-julian",
      "user-elena"
    );

    const insMsg = db.prepare(
      `INSERT INTO messages (id, channel_id, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?)`
    );
    insMsg.run("m-1", "ch-1", "@elena.frames", "Just uploaded my Crete Cobalt postcard theme — love how the backdrop washes the whole page now.", now - 4200000);
    insMsg.run("m-2", "ch-1", "@sora.night", "The Snow drift mode fits winter Tokyo sets so nicely.", now - 3900000);
    insMsg.run("m-3", "ch-2", "@julian.vance", "Share your best staircase shot for this week's curated board.", now - 86400000);
    insMsg.run("m-4", "dm-1", "@elena.frames", "Did you switch your vision board shield on? The watermark looks subtle and clean.", now - 900000);
  }

  if (!getMetaFlag(db, "community_seeded")) {
    ensureCommunityUsers(db);
    setMetaFlag(db, "community_seeded");
  }

  // Ensure default channel memberships & dm-1 peer IDs once
  if (!getMetaFlag(db, "channels_backfilled")) {
    const insMember = db.prepare(
      "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)"
    );
    for (const chId of ["ch-1", "ch-2"]) {
      const chExists = db.prepare("SELECT id FROM channels WHERE id = ?").get(chId);
      if (!chExists) continue;
      for (const uid of ["user-julian", "user-elena", "user-sora"]) {
        const uExists = db.prepare("SELECT id FROM users WHERE id = ?").get(uid);
        if (uExists) insMember.run(chId, uid, now);
      }
    }
    const dm1 = db
      .prepare("SELECT id, peer_a_id, peer_b_id FROM channels WHERE id = 'dm-1'")
      .get() as { id: string; peer_a_id: string; peer_b_id: string } | undefined;
    if (dm1) {
      if (!dm1.peer_a_id || !dm1.peer_b_id) {
        db.prepare(
          "UPDATE channels SET peer_a_id = 'user-julian', peer_b_id = 'user-elena', request_status = 'accepted' WHERE id = 'dm-1'"
        ).run();
      }
      if (db.prepare("SELECT id FROM users WHERE id = 'user-julian'").get()) {
        insMember.run("dm-1", "user-julian", now);
      }
      if (db.prepare("SELECT id FROM users WHERE id = 'user-elena'").get()) {
        insMember.run("dm-1", "user-elena", now);
      }
    }
    setMetaFlag(db, "channels_backfilled");
  }

  // Seed initial stories ONCE (never re-runs after expiration)
  if (!getMetaFlag(db, "stories_seeded")) {
    const storyCount = (db.prepare("SELECT COUNT(*) as c FROM stories").get() as { c: number }).c;
    if (storyCount === 0) {
      const seedStories = [
        {
          id: "st-julian-1",
          ownerId: "user-julian",
          imageUrl:
            "https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=900&q=80",
          caption: "Sunset light in the Marrakesh courtyard.",
        },
        {
          id: "st-elena-1",
          ownerId: "user-elena",
          imageUrl:
            "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80",
          caption: "Quiet blue hour along Crete before editing.",
        },
        {
          id: "st-sora-1",
          ownerId: "user-sora",
          imageUrl:
            "https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=900&q=80",
          caption: "Rainy neon reflection walk in Tokyo.",
        },
      ];
      const ins = db.prepare(
        "INSERT OR IGNORE INTO stories (id, owner_id, image_url, caption, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)"
      );
      for (const s of seedStories) {
        if (db.prepare("SELECT id FROM users WHERE id = ?").get(s.ownerId)) {
          ins.run(s.id, s.ownerId, s.imageUrl, s.caption, now - 600000, now + DAY_MS);
        }
      }
    }
    setMetaFlag(db, "stories_seeded");
  }

  // Seed initial reels ONCE (never resurrects deleted reels)
  if (!getMetaFlag(db, "reels_seeded")) {
    const reelCount = (db.prepare("SELECT COUNT(*) as c FROM reels").get() as { c: number }).c;
    if (reelCount === 0) {
      const posts = db
        .prepare(
          "SELECT id, author_id, author_handle, author_avatar, image_url, caption, location, created_at FROM feed_posts ORDER BY created_at DESC"
        )
        .all() as Array<{
        id: string;
        author_id: string;
        author_handle: string;
        author_avatar: string;
        image_url: string;
        caption: string;
        location: string;
        created_at: number;
      }>;
      const ins = db.prepare(
        `INSERT OR IGNORE INTO reels (id, owner_id, author_handle, author_avatar, media_url, media_kind, caption, location, duration_sec, created_at)
         VALUES (?, ?, ?, ?, ?, 'image', ?, ?, 15, ?)`
      );
      for (const p of posts) {
        if (db.prepare("SELECT id FROM users WHERE id = ?").get(p.author_id)) {
          ins.run(
            `rl-${p.id}`,
            p.author_id,
            p.author_handle,
            p.author_avatar,
            p.image_url,
            p.caption,
            p.location,
            p.created_at
          );
        }
      }
    }
    setMetaFlag(db, "reels_seeded");
  }
}

function ensureCommunityUsers(db: DatabaseSync) {
  const now = Date.now();
  const community = [
    {
      id: "user-elena",
      email: "elena@meridian.app",
      name: "Elena Rostova",
      handle: "@elena.frames",
      role: "PHOTOGRAPHER",
      bio: "Coastal blues, quiet architecture, and medium-format seascapes from the Mediterranean.",
      avatar:
        "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80",
      card: {
        id: "pc-elena-1",
        title: "Cobalt Shore",
        location: "CRETE",
        imageUrl:
          "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80",
        accentColor: "#5a9ef5",
        glowColor: "#1d4473",
      },
      card2: {
        id: "pc-elena-2",
        title: "Olive Courtyard",
        location: "MALLORCA",
        imageUrl:
          "https://images.unsplash.com/photo-1523217582562-09d0def993a6?auto=format&fit=crop&w=900&q=80",
        accentColor: "#8da36a",
        glowColor: "#3d4a28",
      },
      note: { text: "Developing Crete negatives today", track: "Apocalypse", artist: "CAS" },
      driftTheme: "water",
    },
    {
      id: "user-sora",
      email: "sora@meridian.app",
      name: "Sora Takahashi",
      handle: "@sora.night",
      role: "VISUAL ARTIST",
      bio: "Midnight rain reflections, neon alleys, and synth soundtracks from Tokyo.",
      avatar:
        "https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=400&q=80",
      card: {
        id: "pc-sora-1",
        title: "Twilight Violet",
        location: "TOKYO",
        imageUrl:
          "https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=900&q=80",
        accentColor: "#9b7bf7",
        glowColor: "#402c78",
      },
      card2: {
        id: "pc-sora-2",
        title: "Emerald Glass",
        location: "KYOTO",
        imageUrl:
          "https://images.unsplash.com/photo-1466692476868-aef1dfb1e735?auto=format&fit=crop&w=900&q=80",
        accentColor: "#38b27f",
        glowColor: "#17523b",
      },
      note: { text: "Late night Shibuya walk", track: "Avril 14th", artist: "Aphex Twin" },
      driftTheme: "snow",
    },
  ];

  for (const u of community) {
    const exists = db.prepare("SELECT id FROM users WHERE id = ?").get(u.id);
    if (exists) continue;
    db.prepare(
      `INSERT INTO users (id, email, password_hash, name, handle, role, bio, avatar_url, protected_mode, layout_mode, drift_theme, drift_enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'messy', ?, 1, ?)`
    ).run(u.id, u.email, hashPassword("meridian123"), u.name, u.handle, u.role, u.bio, u.avatar, u.driftTheme, now);

    db.prepare(
      `INSERT OR IGNORE INTO postcards (id, owner_id, title, location, image_url, accent_color, glow_color, position) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
    ).run(u.card.id, u.id, u.card.title, u.card.location, u.card.imageUrl, u.card.accentColor, u.card.glowColor);
    db.prepare(
      `INSERT OR IGNORE INTO postcards (id, owner_id, title, location, image_url, accent_color, glow_color, position) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(u.card2.id, u.id, u.card2.title, u.card2.location, u.card2.imageUrl, u.card2.accentColor, u.card2.glowColor);

    db.prepare(`INSERT OR IGNORE INTO albums (id, owner_id, name, position) VALUES (?, ?, 'Featured', 0)`).run(
      `alb-${u.id}-1`,
      u.id
    );
    db.prepare(
      `INSERT OR IGNORE INTO vision_photos (id, owner_id, album_id, title, location, image_url, bookmarked, tilt_deg, position)
       VALUES (?, ?, ?, ?, ?, ?, 1, -2.0, 0)`
    ).run(`vp-${u.id}-1`, u.id, `alb-${u.id}-1`, u.card.title, u.card.location, u.card.imageUrl);
    db.prepare(
      `INSERT OR IGNORE INTO highlights (id, owner_id, label, image_url, caption, position)
       VALUES (?, ?, ?, ?, ?, 0)`
    ).run(`hl-${u.id}-1`, u.id, u.card.location, u.card.imageUrl, u.bio);
    db.prepare(
      `INSERT OR IGNORE INTO notes (id, owner_id, text, track_title, track_artist, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(`nt-${u.id}`, u.id, u.note.text, u.note.track, u.note.artist, now, now + 24 * 60 * 60 * 1000);
    db.prepare(
      `INSERT OR IGNORE INTO user_settings (user_id, two_factor_otp) VALUES (?, 0)`
    ).run(u.id);
  }

  // Fictional @meridian.app demo accounts cannot receive external SMTP mail
  db.prepare(
    `UPDATE user_settings SET two_factor_otp = 0
     WHERE user_id IN ('user-julian', 'user-elena', 'user-sora')`
  ).run();

  const followCount = (db.prepare("SELECT COUNT(*) as c FROM follows").get() as { c: number }).c;
  if (followCount === 0) {
    db.prepare("INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(
      "user-julian",
      "user-elena",
      now - 86400000
    );
    db.prepare("INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(
      "user-elena",
      "user-julian",
      now - 43200000
    );
    db.prepare("INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(
      "user-sora",
      "user-julian",
      now - 21600000
    );
  }

  const notifCount = (db.prepare("SELECT COUNT(*) as c FROM notifications").get() as { c: number }).c;
  if (notifCount === 0) {
    createNotification(db, "user-julian", "user-elena", "@elena.frames", "comments", "commented: The shadows on that wall are unreal.", "/home#post-fp-1");
    createNotification(db, "user-julian", "user-sora", "@sora.night", "follows", "started following you.", "/profile?handle=%40sora.night");
  }
}
