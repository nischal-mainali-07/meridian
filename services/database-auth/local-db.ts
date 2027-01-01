import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { createClient, type Client, type InStatement, type InValue } from "@libsql/client/web";
import { deleteCloudinaryMediaByUrl } from "@/services/media/cloudinary";
import {
  INITIAL_ALBUMS,
  INITIAL_HIGHLIGHTS,
  INITIAL_NOTE,
  INITIAL_PHOTOS,
  INITIAL_POSTCARDS,
  INITIAL_PROFILE,
  INITIAL_TRACKS,
} from "@/shared/utils/mockData";

export type SqlArg = string | number | bigint | boolean | Uint8Array | null | undefined;

export interface DbExecutor {
  get<T = Record<string, unknown>>(sql: string, ...args: SqlArg[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, ...args: SqlArg[]): Promise<T[]>;
  run(sql: string, ...args: SqlArg[]): Promise<{ rowsAffected: number }>;
  exec(sql: string): Promise<void>;
}

export interface AppDb extends DbExecutor {
  readonly isCloud: boolean;
  batch(stmts: Array<{ sql: string; args?: SqlArg[] } | string>): Promise<void>;
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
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
    // Ignore read errors
  }
  return out;
}

function getTursoConfig(): { url: string; authToken: string } | null {
  if (process.env.MERIDIAN_FORCE_LOCAL_DB === "true") {
    return null;
  }
  const fileEnv = readLocalEnvMap();
  const url =
    process.env.TURSO_DATABASE_URL?.trim() ||
    fileEnv.TURSO_DATABASE_URL?.trim() ||
    "";
  const authToken =
    process.env.TURSO_AUTH_TOKEN?.trim() ||
    fileEnv.TURSO_AUTH_TOKEN?.trim() ||
    "";
  if (url && authToken) {
    return { url, authToken };
  }
  return null;
}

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
      // Fallback to next candidate
    }
  }
  return path.join(os.tmpdir(), "meridian-data");
}

export const DATA_DIR = resolveWritableDataDir();
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const DB_PATH = path.join(DATA_DIR, "meridian.db");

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

function normalizeLibsqlArg(v: SqlArg): InValue {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  return v;
}

function normalizeNodeSqliteArg(v: SqlArg): SQLInputValue {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  return v;
}

function rowToPlainObject<T>(
  columns: string[],
  row: Record<string, unknown>
): T {
  const out: Record<string, unknown> = {};
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    out[col] = row[col] !== undefined ? row[col] : row[String(i)];
  }
  return out as T;
}

function createLibsqlAppDb(client: Client): AppDb {
  const makeExecutor = (
    target: Pick<Client, "execute" | "executeMultiple">
  ): DbExecutor => ({
    async get<T = Record<string, unknown>>(sql: string, ...args: SqlArg[]) {
      const rs = await target.execute({
        sql,
        args: args.map(normalizeLibsqlArg),
      });
      if (rs.rows.length === 0) return undefined;
      return rowToPlainObject<T>(
        rs.columns,
        rs.rows[0] as unknown as Record<string, unknown>
      );
    },
    async all<T = Record<string, unknown>>(sql: string, ...args: SqlArg[]) {
      const rs = await target.execute({
        sql,
        args: args.map(normalizeLibsqlArg),
      });
      return rs.rows.map((r) =>
        rowToPlainObject<T>(rs.columns, r as unknown as Record<string, unknown>)
      );
    },
    async run(sql: string, ...args: SqlArg[]) {
      const rs = await target.execute({
        sql,
        args: args.map(normalizeLibsqlArg),
      });
      return { rowsAffected: Number(rs.rowsAffected ?? 0) };
    },
    async exec(sql: string) {
      await target.executeMultiple(sql);
    },
  });

  const base = makeExecutor(client);

  return {
    ...base,
    isCloud: true,
    async batch(stmts) {
      if (stmts.length === 0) return;
      const formatted: InStatement[] = [
        "PRAGMA foreign_keys = ON",
        ...stmts.map((s) =>
          typeof s === "string"
            ? s
            : { sql: s.sql, args: (s.args ?? []).map(normalizeLibsqlArg) }
        ),
      ];
      await client.batch(formatted, "write");
    },
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const tx = await client.transaction("write");
      try {
        await tx.execute("PRAGMA foreign_keys = ON");
        const txExec = makeExecutor(tx);
        const result = await fn(txExec);
        await tx.commit();
        return result;
      } catch (err) {
        await tx.rollback().catch(() => {});
        throw err;
      } finally {
        tx.close();
      }
    },
  };
}

function createLocalSqliteAppDb(rawDb: DatabaseSync): AppDb {
  const execImpl: DbExecutor = {
    async get<T = Record<string, unknown>>(sql: string, ...args: SqlArg[]) {
      const row = rawDb
        .prepare(sql)
        .get(...args.map(normalizeNodeSqliteArg)) as T | undefined;
      return row ? ({ ...(row as Record<string, unknown>) } as T) : undefined;
    },
    async all<T = Record<string, unknown>>(sql: string, ...args: SqlArg[]) {
      const rows = rawDb
        .prepare(sql)
        .all(...args.map(normalizeNodeSqliteArg)) as Array<Record<string, unknown>>;
      return rows.map((r) => ({ ...r }) as T);
    },
    async run(sql: string, ...args: SqlArg[]) {
      const res = rawDb.prepare(sql).run(...args.map(normalizeNodeSqliteArg));
      return { rowsAffected: Number(res.changes ?? 0) };
    },
    async exec(sql: string) {
      rawDb.exec(sql);
    },
  };

  let txDepth = 0;

  return {
    ...execImpl,
    isCloud: false,
    async batch(stmts) {
      if (stmts.length === 0) return;
      const isOuter = txDepth === 0;
      if (isOuter) rawDb.exec("BEGIN IMMEDIATE;");
      txDepth++;
      try {
        for (const s of stmts) {
          if (typeof s === "string") {
            rawDb.exec(s);
          } else {
            rawDb
              .prepare(s.sql)
              .run(...(s.args ?? []).map(normalizeNodeSqliteArg));
          }
        }
        if (isOuter) rawDb.exec("COMMIT;");
      } catch (err) {
        if (isOuter) {
          try {
            rawDb.exec("ROLLBACK;");
          } catch {
            // Ignore secondary rollback failure
          }
        }
        throw err;
      } finally {
        txDepth--;
      }
    },
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const isOuter = txDepth === 0;
      if (isOuter) rawDb.exec("BEGIN IMMEDIATE;");
      txDepth++;
      try {
        const result = await fn(execImpl);
        if (isOuter) rawDb.exec("COMMIT;");
        return result;
      } catch (err) {
        if (isOuter) {
          try {
            rawDb.exec("ROLLBACK;");
          } catch {
            // Ignore secondary rollback failure
          }
        }
        throw err;
      } finally {
        txDepth--;
      }
    },
  };
}

/** Checks whether either user has blocked the other. */
export async function isBlockedBetween(
  db: DbExecutor,
  userA: string,
  userB: string
): Promise<boolean> {
  if (!userA || !userB || userA === userB) return false;
  const row = await db.get(
    `SELECT 1 AS hit FROM blocked_users
     WHERE (blocker_id = ? AND blocked_id = ?)
        OR (blocker_id = ? AND blocked_id = ?)
     LIMIT 1`,
    userA,
    userB,
    userB,
    userA
  );
  return Boolean(row);
}

/** Checks whether `viewerId` is allowed to view content owned by `ownerId`. */
export async function canViewUserContent(
  db: DbExecutor,
  viewerId: string,
  ownerId: string
): Promise<boolean> {
  if (!ownerId) return true;
  if (viewerId && viewerId === ownerId) return true;
  if (viewerId && (await isBlockedBetween(db, viewerId, ownerId))) return false;
  const setting = await db.get<{ private_profile: number }>(
    "SELECT private_profile FROM user_settings WHERE user_id = ?",
    ownerId
  );
  if (!setting || !setting.private_profile) return true;
  if (!viewerId) return false;
  const follows = await db.get(
    "SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?",
    viewerId,
    ownerId
  );
  return Boolean(follows);
}

/** Deletes an uploaded local `/api/media/<file>` OR Cloudinary asset once no database row references it. */
export async function cleanupOrphanedMediaFile(
  db: DbExecutor,
  mediaUrl?: string | null
): Promise<void> {
  if (!mediaUrl) return;
  const isLocalMedia = mediaUrl.startsWith("/api/media/");
  const isCloudinaryMedia = mediaUrl.includes("res.cloudinary.com/");
  if (!isLocalMedia && !isCloudinaryMedia) return;

  let canonicalUrl = mediaUrl;
  let localSafeName = "";
  if (isLocalMedia) {
    localSafeName = path.basename(mediaUrl.slice("/api/media/".length));
    if (!/^[a-zA-Z0-9._-]+$/.test(localSafeName)) return;
    canonicalUrl = `/api/media/${localSafeName}`;
  }

  const refs = await db.get<{ total: number }>(
    `SELECT (
      (SELECT COUNT(*) FROM users WHERE avatar_url = ?) +
      (SELECT COUNT(*) FROM postcards WHERE image_url = ?) +
      (SELECT COUNT(*) FROM highlights WHERE image_url = ?) +
      (SELECT COUNT(*) FROM vision_photos WHERE image_url = ?) +
      (SELECT COUNT(*) FROM feed_posts WHERE image_url = ?) +
      (SELECT COUNT(*) FROM stories WHERE image_url = ?) +
      (SELECT COUNT(*) FROM reels WHERE media_url = ?)
    ) AS total`,
    canonicalUrl,
    canonicalUrl,
    canonicalUrl,
    canonicalUrl,
    canonicalUrl,
    canonicalUrl,
    canonicalUrl
  );

  if (Number(refs?.total ?? 0) === 0) {
    if (isLocalMedia && localSafeName) {
      const filePath = path.join(UPLOAD_DIR, localSafeName);
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // Ignore deletion failure
      }
    } else if (isCloudinaryMedia) {
      await deleteCloudinaryMediaByUrl(canonicalUrl);
    }
  }
}

export async function createNotification(
  db: DbExecutor,
  recipientId: string,
  actorId: string,
  actorHandle: string,
  type: "likes" | "comments" | "follows" | "messages",
  text: string,
  link: string
): Promise<void> {
  if (!recipientId || recipientId === actorId) return;

  if (type === "messages") {
    const row = await db.get<{ dm_alerts: number }>(
      "SELECT dm_alerts FROM user_settings WHERE user_id = ?",
      recipientId
    );
    if (row && Number(row.dm_alerts) === 0) return;
  }

  if (type === "likes" || type === "follows") {
    const existing = await db.get<{ id: string }>(
      `SELECT id FROM notifications
       WHERE recipient_id = ?
         AND (actor_id = ? OR lower(actor_handle) = lower(?))
         AND type = ?
         AND text = ?
       LIMIT 1`,
      recipientId,
      actorId,
      actorHandle,
      type,
      text
    );
    if (existing) {
      await db.run(
        "UPDATE notifications SET actor_id = ?, actor_handle = ?, created_at = ?, is_read = 0, link = ? WHERE id = ?",
        actorId,
        actorHandle,
        Date.now(),
        link,
        existing.id
      );
      return;
    }
  }

  await db.run(
    `INSERT INTO notifications (id, recipient_id, actor_id, actor_handle, type, text, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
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

let dbPromise: Promise<AppDb> | null = null;
let activeDbKey = "";

export async function getDb(): Promise<AppDb> {
  const turso = getTursoConfig();
  const desiredKey = turso ? `turso:${turso.url}` : `local:${DB_PATH}`;

  if (dbPromise && activeDbKey === desiredKey) {
    return dbPromise;
  }

  activeDbKey = desiredKey;
  dbPromise = (async () => {
    let db: AppDb;
    if (turso) {
      const client = createClient({
        url: turso.url,
        authToken: turso.authToken,
        intMode: "number",
      });
      db = createLibsqlAppDb(client);
    } else {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      const raw = new DatabaseSync(DB_PATH);
      raw.exec("PRAGMA journal_mode = WAL;");
      raw.exec("PRAGMA synchronous = NORMAL;");
      raw.exec("PRAGMA busy_timeout = 5000;");
      raw.exec("PRAGMA foreign_keys = ON;");
      raw.exec("PRAGMA cache_size = -32000;");
      raw.exec("PRAGMA temp_store = MEMORY;");
      db = createLocalSqliteAppDb(raw);
    }

    await initializeSchemaAndSeeds(db);
    return db;
  })();

  try {
    return await dbPromise;
  } catch (err) {
    dbPromise = null;
    throw err;
  }
}

async function initializeSchemaAndSeeds(db: AppDb): Promise<void> {
  await db.exec(`
    DROP TABLE IF EXISTS otp_codes;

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
      email_verified INTEGER NOT NULL DEFAULT 1,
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
      embed_kind TEXT NOT NULL DEFAULT 'track',
      audio_url TEXT,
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
      embed_kind TEXT NOT NULL DEFAULT 'track',
      audio_url TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS highlights (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      label TEXT NOT NULL,
      image_url TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'image',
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
      parent_id TEXT,
      author_id TEXT NOT NULL DEFAULT '',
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
      actor_id TEXT NOT NULL DEFAULT '',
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
      allow_comments TEXT NOT NULL DEFAULT 'everyone',
      allow_messages TEXT NOT NULL DEFAULT 'everyone',
      show_activity INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stories (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      image_url TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'image',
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

  // Ensure newer columns on pre-existing local SQLite DBs
  if (!db.isCloud) {
    const ensureCol = async (table: string, col: string, ddl: string) => {
      const cols = await db.all<{ name: string }>(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) {
        await db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl};`);
      }
    };
    await ensureCol("users", "email_verified", "INTEGER NOT NULL DEFAULT 1");
    await ensureCol("notifications", "actor_id", "TEXT NOT NULL DEFAULT ''");
    await ensureCol("reel_saves", "created_at", "INTEGER NOT NULL DEFAULT 0");
    await ensureCol("stories", "media_kind", "TEXT NOT NULL DEFAULT 'image'");
    await ensureCol("highlights", "media_kind", "TEXT NOT NULL DEFAULT 'image'");
    await ensureCol("tracks", "embed_kind", "TEXT NOT NULL DEFAULT 'track'");
    await ensureCol("tracks", "audio_url", "TEXT");
    await ensureCol("notes", "embed_kind", "TEXT NOT NULL DEFAULT 'track'");
    await ensureCol("notes", "audio_url", "TEXT");
    await ensureCol("feed_comments", "parent_id", "TEXT");
    await ensureCol("feed_comments", "author_id", "TEXT NOT NULL DEFAULT ''");
    await ensureCol("user_settings", "allow_comments", "TEXT NOT NULL DEFAULT 'everyone'");
    await ensureCol("user_settings", "allow_messages", "TEXT NOT NULL DEFAULT 'everyone'");
    await ensureCol("user_settings", "show_activity", "INTEGER NOT NULL DEFAULT 1");
    await ensureCol("channels", "pinned_message", "TEXT NOT NULL DEFAULT ''");
    await ensureCol("channels", "request_status", "TEXT NOT NULL DEFAULT 'auto'");
    await ensureCol("channels", "requester_id", "TEXT NOT NULL DEFAULT ''");
    await ensureCol("channels", "peer_a_id", "TEXT NOT NULL DEFAULT ''");
    await ensureCol("channels", "peer_b_id", "TEXT NOT NULL DEFAULT ''");
  }

  await db.exec(`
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
    CREATE INDEX IF NOT EXISTS idx_feed_comments_parent ON feed_comments(parent_id);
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
    CREATE INDEX IF NOT EXISTS idx_post_saves_user ON post_saves(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reel_saves_user ON reel_saves(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_channels_peers ON channels(peer_a_id, peer_b_id);
  `);

  if (process.env.SEED_DEMO_DATA !== "false") {
    await seedInitialDemoDataOnce(db);
  }

  await reconcileFollowsAndNotifications(db);
}

async function seedInitialDemoDataOnce(db: AppDb): Promise<void> {
  const metaRow = await db.get<{ value: string }>(
    "SELECT value FROM app_meta WHERE key = 'all_demo_seeded'"
  );
  if (metaRow?.value === "1") return;

  const userCountRow = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM users");
  const existingUsers = Number(userCountRow?.c ?? 0);
  const now = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const stmts: Array<{ sql: string; args?: SqlArg[] }> = [];

  if (existingUsers === 0) {
    const ownerId = "user-julian";
    const demoPwHash = hashPassword("meridian123");

    stmts.push({
      sql: `INSERT OR IGNORE INTO users (id, email, password_hash, name, handle, role, bio, avatar_url, posts_count, followers_count, following_count, protected_mode, layout_mode, drift_theme, drift_enabled, email_verified, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'messy', 'water', 1, 1, ?)`,
      args: [
        ownerId,
        "julian@meridian.app",
        demoPwHash,
        INITIAL_PROFILE.name,
        INITIAL_PROFILE.handle,
        INITIAL_PROFILE.role,
        INITIAL_PROFILE.bio,
        INITIAL_PROFILE.avatarUrl,
        INITIAL_PROFILE.postsCount,
        INITIAL_PROFILE.followersCount,
        INITIAL_PROFILE.followingCount,
        now,
      ],
    });

    INITIAL_POSTCARDS.forEach((c, i) => {
      stmts.push({
        sql: `INSERT OR IGNORE INTO postcards (id, owner_id, title, location, image_url, accent_color, glow_color, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [c.id, ownerId, c.title, c.location, c.imageUrl, c.accentColor, c.glowColor, i],
      });
    });

    INITIAL_TRACKS.forEach((t, i) => {
      stmts.push({
        sql: `INSERT OR IGNORE INTO tracks (id, owner_id, title, artist, spotify_id, embed_kind, position) VALUES (?, ?, ?, ?, ?, 'track', ?)`,
        args: [t.id, ownerId, t.title, t.artist, t.spotifyId ?? null, i],
      });
    });

    stmts.push({
      sql: `INSERT OR IGNORE INTO notes (id, owner_id, text, track_title, track_artist, spotify_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        INITIAL_NOTE.id,
        ownerId,
        INITIAL_NOTE.text,
        INITIAL_NOTE.track?.title ?? null,
        INITIAL_NOTE.track?.artist ?? null,
        INITIAL_NOTE.track?.spotifyId ?? null,
        now,
        now + DAY_MS,
      ],
    });

    INITIAL_HIGHLIGHTS.forEach((h, i) => {
      stmts.push({
        sql: `INSERT OR IGNORE INTO highlights (id, owner_id, label, image_url, caption, position) VALUES (?, ?, ?, ?, ?, ?)`,
        args: [h.id, ownerId, h.label, h.imageUrl, h.caption, i],
      });
    });

    INITIAL_ALBUMS.forEach((a, i) => {
      stmts.push({
        sql: `INSERT OR IGNORE INTO albums (id, owner_id, name, position) VALUES (?, ?, ?, ?)`,
        args: [a.id, ownerId, a.name, i],
      });
    });

    INITIAL_PHOTOS.forEach((p, i) => {
      stmts.push({
        sql: `INSERT OR IGNORE INTO vision_photos (id, owner_id, album_id, title, location, image_url, bookmarked, tilt_deg, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          p.id,
          ownerId,
          p.albumId,
          p.title,
          p.location,
          p.imageUrl,
          p.bookmarked ? 1 : 0,
          p.tiltDeg,
          i,
        ],
      });
    });

    stmts.push({
      sql: `INSERT OR IGNORE INTO user_settings (user_id, two_factor_otp) VALUES (?, 0)`,
      args: [ownerId],
    });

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
      stmts.push({
        sql: `INSERT OR IGNORE INTO users (id, email, password_hash, name, handle, role, bio, avatar_url, protected_mode, layout_mode, drift_theme, drift_enabled, email_verified, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'messy', ?, 1, 1, ?)`,
        args: [u.id, u.email, demoPwHash, u.name, u.handle, u.role, u.bio, u.avatar, u.driftTheme, now],
      });
      stmts.push({
        sql: `INSERT OR IGNORE INTO postcards (id, owner_id, title, location, image_url, accent_color, glow_color, position) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
        args: [u.card.id, u.id, u.card.title, u.card.location, u.card.imageUrl, u.card.accentColor, u.card.glowColor],
      });
      stmts.push({
        sql: `INSERT OR IGNORE INTO postcards (id, owner_id, title, location, image_url, accent_color, glow_color, position) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        args: [u.card2.id, u.id, u.card2.title, u.card2.location, u.card2.imageUrl, u.card2.accentColor, u.card2.glowColor],
      });
      stmts.push({
        sql: `INSERT OR IGNORE INTO albums (id, owner_id, name, position) VALUES (?, ?, 'Featured', 0)`,
        args: [`alb-${u.id}-1`, u.id],
      });
      stmts.push({
        sql: `INSERT OR IGNORE INTO vision_photos (id, owner_id, album_id, title, location, image_url, bookmarked, tilt_deg, position)
              VALUES (?, ?, ?, ?, ?, ?, 1, -2.0, 0)`,
        args: [`vp-${u.id}-1`, u.id, `alb-${u.id}-1`, u.card.title, u.card.location, u.card.imageUrl],
      });
      stmts.push({
        sql: `INSERT OR IGNORE INTO highlights (id, owner_id, label, image_url, caption, position) VALUES (?, ?, ?, ?, ?, 0)`,
        args: [`hl-${u.id}-1`, u.id, u.card.location, u.card.imageUrl, u.bio],
      });
      stmts.push({
        sql: `INSERT OR IGNORE INTO notes (id, owner_id, text, track_title, track_artist, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [`nt-${u.id}`, u.id, u.note.text, u.note.track, u.note.artist, now, now + DAY_MS],
      });
      stmts.push({
        sql: `INSERT OR IGNORE INTO user_settings (user_id, two_factor_otp) VALUES (?, 0)`,
        args: [u.id],
      });
    }

    const seedPosts = [
      {
        id: "fp-1",
        authorId: "user-julian",
        authorName: "Julian Vance",
        handle: "@julian.vance",
        avatar: INITIAL_PROFILE.avatarUrl,
        album: "Architecture",
        location: "Marrakesh",
        img: "https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=900&q=80",
        caption: "Warm terracotta dusk right before the courtyard lights turned on.",
        accent: "#eb6a52",
        ts: now - 3600000,
      },
      {
        id: "fp-2",
        authorId: "user-elena",
        authorName: "Elena Rostova",
        handle: "@elena.frames",
        avatar:
          "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80",
        album: "Travel",
        location: "Crete",
        img: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80",
        caption: "Morning tide with zero wind. Paired this with my Cobalt postcard theme.",
        accent: "#5a9ef5",
        ts: now - 7200000,
      },
      {
        id: "fp-3",
        authorId: "user-sora",
        authorName: "Sora Takahashi",
        handle: "@sora.night",
        avatar:
          "https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=200&q=80",
        album: "Night",
        location: "Tokyo",
        img: "https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=900&q=80",
        caption: "Rain reflections on 35mm after midnight.",
        accent: "#9b7bf7",
        ts: now - 10800000,
      },
    ];

    for (const fp of seedPosts) {
      stmts.push({
        sql: `INSERT OR IGNORE INTO feed_posts (id, author_id, author_name, author_handle, author_avatar, album, location, image_url, caption, likes, accent_color, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        args: [fp.id, fp.authorId, fp.authorName, fp.handle, fp.avatar, fp.album, fp.location, fp.img, fp.caption, fp.accent, fp.ts],
      });
      stmts.push({
        sql: `INSERT OR IGNORE INTO reels (id, owner_id, author_handle, author_avatar, media_url, media_kind, caption, location, duration_sec, created_at)
              VALUES (?, ?, ?, ?, ?, 'image', ?, ?, 15, ?)`,
        args: [`rl-${fp.id}`, fp.authorId, fp.handle, fp.avatar, fp.img, fp.caption, fp.location, fp.ts],
      });
    }

    stmts.push({
      sql: `INSERT OR IGNORE INTO feed_comments (id, post_id, author_id, author_handle, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      args: ["c-1", "fp-1", "user-elena", "@elena.frames", "The shadows on that wall are unreal.", now - 1800000],
    });

    stmts.push({
      sql: `INSERT OR IGNORE INTO channels (id, kind, name, subtitle, members, pinned_message, request_status, requester_id, peer_a_id, peer_b_id)
            VALUES ('ch-1', 'community', 'Analog & Film Club', 'Color palettes, 35mm scans & mood boards', 3, 'Share your favorite postcard palette for this week.', 'accepted', 'user-julian', '', '')`,
    });
    stmts.push({
      sql: `INSERT OR IGNORE INTO channels (id, kind, name, subtitle, members, pinned_message, request_status, requester_id, peer_a_id, peer_b_id)
            VALUES ('ch-2', 'community', 'Architecture Archive', 'Brutalism, courtyards & quiet concrete', 3, 'Weekly theme: light through concrete stairs.', 'accepted', 'user-julian', '', '')`,
    });
    stmts.push({
      sql: `INSERT OR IGNORE INTO channels (id, kind, name, subtitle, members, pinned_message, request_status, requester_id, peer_a_id, peer_b_id)
            VALUES ('dm-1', 'dm', 'Elena Rostova', '@elena.frames', 2, '', 'accepted', '', 'user-julian', 'user-elena')`,
    });

    for (const chId of ["ch-1", "ch-2"]) {
      for (const uid of ["user-julian", "user-elena", "user-sora"]) {
        stmts.push({
          sql: "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)",
          args: [chId, uid, now],
        });
      }
    }
    stmts.push({
      sql: "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES ('dm-1', 'user-julian', ?)",
      args: [now],
    });
    stmts.push({
      sql: "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES ('dm-1', 'user-elena', ?)",
      args: [now],
    });

    stmts.push({
      sql: `INSERT OR IGNORE INTO messages (id, channel_id, sender_name, body, created_at) VALUES ('m-1', 'ch-1', '@elena.frames', 'Just uploaded my Crete Cobalt postcard theme — love how the backdrop washes the whole page now.', ?)`,
      args: [now - 4200000],
    });
    stmts.push({
      sql: `INSERT OR IGNORE INTO messages (id, channel_id, sender_name, body, created_at) VALUES ('m-2', 'ch-1', '@sora.night', 'The Snow drift mode fits winter Tokyo sets so nicely.', ?)`,
      args: [now - 3900000],
    });
    stmts.push({
      sql: `INSERT OR IGNORE INTO messages (id, channel_id, sender_name, body, created_at) VALUES ('m-3', 'ch-2', '@julian.vance', 'Share your best staircase shot for this week''s curated board.', ?)`,
      args: [now - 86400000],
    });
    stmts.push({
      sql: `INSERT OR IGNORE INTO messages (id, channel_id, sender_name, body, created_at) VALUES ('m-4', 'dm-1', '@elena.frames', 'Did you switch your vision board shield on? The watermark looks subtle and clean.', ?)`,
      args: [now - 900000],
    });

    stmts.push({
      sql: "INSERT OR IGNORE INTO stories (id, owner_id, image_url, caption, created_at, expires_at) VALUES ('st-julian-1', 'user-julian', 'https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=900&q=80', 'Sunset light in the Marrakesh courtyard.', ?, ?)",
      args: [now - 600000, now + DAY_MS],
    });
    stmts.push({
      sql: "INSERT OR IGNORE INTO stories (id, owner_id, image_url, caption, created_at, expires_at) VALUES ('st-elena-1', 'user-elena', 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80', 'Quiet blue hour along Crete before editing.', ?, ?)",
      args: [now - 600000, now + DAY_MS],
    });
    stmts.push({
      sql: "INSERT OR IGNORE INTO stories (id, owner_id, image_url, caption, created_at, expires_at) VALUES ('st-sora-1', 'user-sora', 'https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=900&q=80', 'Rainy neon reflection walk in Tokyo.', ?, ?)",
      args: [now - 600000, now + DAY_MS],
    });

    stmts.push({
      sql: "INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES ('user-julian', 'user-elena', ?)",
      args: [now - 86400000],
    });
    stmts.push({
      sql: "INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES ('user-elena', 'user-julian', ?)",
      args: [now - 43200000],
    });
    stmts.push({
      sql: "INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES ('user-sora', 'user-julian', ?)",
      args: [now - 21600000],
    });
  }

  stmts.push({
    sql: `UPDATE user_settings SET two_factor_otp = 0 WHERE user_id IN ('user-julian', 'user-elena', 'user-sora')`,
  });
  stmts.push({
    sql: "INSERT INTO app_meta (key, value) VALUES ('all_demo_seeded', '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
  });

  await db.batch(stmts);
}

async function reconcileFollowsAndNotifications(db: AppDb): Promise<void> {
  await db.batch([
    `UPDATE notifications
     SET actor_id = COALESCE(
       (SELECT u.id FROM users u WHERE lower(u.handle) = lower(notifications.actor_handle) LIMIT 1),
       ''
     )
     WHERE actor_id = ''`,
    `DELETE FROM notifications
     WHERE (actor_id != '' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = notifications.actor_id))
        OR (actor_id = '' AND NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.handle) = lower(notifications.actor_handle)))`,
    `DELETE FROM notifications
     WHERE type = 'follows'
       AND NOT EXISTS (
         SELECT 1 FROM follows f
         JOIN users u ON u.id = f.follower_id
         WHERE f.following_id = notifications.recipient_id
           AND (u.id = notifications.actor_id OR lower(u.handle) = lower(notifications.actor_handle))
       )`,
    `DELETE FROM notifications
     WHERE type IN ('follows', 'likes')
       AND rowid NOT IN (
         SELECT MAX(rowid)
         FROM notifications
         WHERE type IN ('follows', 'likes')
         GROUP BY recipient_id, lower(actor_handle), type, text
       )`,
    `UPDATE users
     SET followers_count = CAST((SELECT COUNT(*) FROM follows f WHERE f.following_id = users.id) AS TEXT),
         following_count = (SELECT COUNT(*) FROM follows f WHERE f.follower_id = users.id)`,
  ]);
}
