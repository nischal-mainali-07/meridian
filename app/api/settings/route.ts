import { NextResponse } from "next/server";
import {
  attachSessionCookie,
  createSessionToken,
  destroySession,
  getSessionUser,
  isCrossOriginWrite,
  SESSION_COOKIE,
} from "@/services/database-auth/auth";
import {
  cleanupOrphanedMediaFile,
  getDb,
  hashPasswordAsync,
  verifyPasswordAsync,
} from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import { sanitizeText } from "@/shared/utils/security";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{1,22}[a-z0-9])?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function isManagedMediaUrl(url: string | undefined | null): url is string {
  return Boolean(
    url && (url.startsWith("/api/media/") || url.includes("res.cloudinary.com/"))
  );
}

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, signedIn: false, photoCount: 0, settings: null },
      { status: 401 }
    );
  }

  const db = await getDb();
  const uid = session.id;

  const [row, userRow, photos, blockedUsers] = await Promise.all([
    db.get<Record<string, unknown>>(
      "SELECT * FROM user_settings WHERE user_id = ?",
      uid
    ),
    db.get<{
      id: string;
      name: string;
      handle: string;
      email: string;
      role: string;
      protected_mode: number;
      drift_theme: string;
    }>(
      "SELECT id, name, handle, email, role, protected_mode, drift_theme FROM users WHERE id = ?",
      uid
    ),
    db.get<{ c: number }>(
      "SELECT COUNT(*) AS c FROM vision_photos WHERE owner_id = ?",
      uid
    ),
    db.all(
      `SELECT u.id, u.name, u.handle, u.avatar_url AS avatarUrl
       FROM blocked_users bu
       JOIN users u ON u.id = bu.blocked_id
       WHERE bu.blocker_id = ?
       ORDER BY bu.created_at DESC`,
      uid
    ),
  ]);

  return NextResponse.json({
    ok: true,
    signedIn: true,
    photoCount: Number(photos?.c ?? 0),
    account: userRow
      ? {
          id: userRow.id,
          name: userRow.name,
          handle: userRow.handle,
          email: userRow.email,
          role: userRow.role,
        }
      : null,
    blockedUsers,
    settings: {
      privateProfile: Boolean(row?.private_profile ?? 0),
      twoFactorOtp: Boolean(row?.two_factor_otp ?? 1),
      antiCapture: Boolean(row?.anti_capture ?? userRow?.protected_mode ?? 1),
      showWatermark: Boolean(row?.show_watermark ?? 1),
      emailAlerts: Boolean(row?.email_alerts ?? 1),
      dmAlerts: Boolean(row?.dm_alerts ?? 1),
      driftDefault: String(row?.drift_default ?? userRow?.drift_theme ?? "water"),
      allowComments: ["everyone", "followers", "none"].includes(
        String(row?.allow_comments ?? "")
      )
        ? String(row?.allow_comments)
        : "everyone",
      allowMessages: ["everyone", "followers", "mutuals"].includes(
        String(row?.allow_messages ?? "")
      )
        ? String(row?.allow_messages)
        : "everyone",
      showActivity: Boolean(row?.show_activity ?? 1),
    },
  });
}

export async function PUT(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Sign in to update account settings." },
      { status: 401 }
    );
  }
  const rl = checkRateLimit(request, "settings_put", 30, 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }
  try {
    const b = (await request.json()) as {
      privateProfile: boolean;
      twoFactorOtp: boolean;
      antiCapture: boolean;
      showWatermark: boolean;
      emailAlerts: boolean;
      dmAlerts: boolean;
      driftDefault: string;
      allowComments?: string;
      allowMessages?: string;
      showActivity?: boolean;
    };
    const safeDrift = ["calm", "water", "desert", "snow"].includes(b.driftDefault)
      ? b.driftDefault
      : "water";
    const safeComments = ["everyone", "followers", "none"].includes(b.allowComments ?? "")
      ? b.allowComments!
      : "everyone";
    const safeMessages = ["everyone", "followers", "mutuals"].includes(b.allowMessages ?? "")
      ? b.allowMessages!
      : "everyone";
    const db = await getDb();

    await db.batch([
      {
        sql: `INSERT INTO user_settings (
                user_id, private_profile, two_factor_otp, anti_capture, show_watermark,
                email_alerts, dm_alerts, drift_default, allow_comments, allow_messages, show_activity
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(user_id) DO UPDATE SET
                private_profile = excluded.private_profile,
                two_factor_otp = excluded.two_factor_otp,
                anti_capture = excluded.anti_capture,
                show_watermark = excluded.show_watermark,
                email_alerts = excluded.email_alerts,
                dm_alerts = excluded.dm_alerts,
                drift_default = excluded.drift_default,
                allow_comments = excluded.allow_comments,
                allow_messages = excluded.allow_messages,
                show_activity = excluded.show_activity`,
        args: [
          session.id,
          b.privateProfile ? 1 : 0,
          b.twoFactorOtp ? 1 : 0,
          b.antiCapture ? 1 : 0,
          b.showWatermark ? 1 : 0,
          b.emailAlerts ? 1 : 0,
          b.dmAlerts ? 1 : 0,
          safeDrift,
          safeComments,
          safeMessages,
          b.showActivity === false ? 0 : 1,
        ],
      },
      {
        sql: "UPDATE users SET protected_mode = ?, drift_theme = ? WHERE id = ?",
        args: [b.antiCapture ? 1 : 0, safeDrift, session.id],
      },
    ]);

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  const rl = checkRateLimit(request, "settings_post", 12, 5 * 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: `Too many security actions. Please wait ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      action?:
        | "updateAccount"
        | "changePassword"
        | "block"
        | "unblock"
        | "deleteAccount";
      name?: string;
      handle?: string;
      email?: string;
      currentPassword?: string;
      newPassword?: string;
      targetUserId?: string;
      password?: string;
    };

    const db = await getDb();
    const uid = session.id;

    if (body.action === "updateAccount") {
      const name = sanitizeText(body.name ?? "", 40);
      const email = (body.email ?? "").trim().toLowerCase();
      const cleanedHandle = (body.handle ?? "")
        .trim()
        .replace(/^@+/, "")
        .toLowerCase();

      if (!name) {
        return NextResponse.json(
          { ok: false, message: "Display name cannot be empty." },
          { status: 400 }
        );
      }
      if (!EMAIL_RE.test(email) || email.length > 120) {
        return NextResponse.json(
          { ok: false, message: "Enter a valid email address." },
          { status: 400 }
        );
      }
      if (
        cleanedHandle.length < 3 ||
        cleanedHandle.length > 24 ||
        !USERNAME_RE.test(cleanedHandle)
      ) {
        return NextResponse.json(
          {
            ok: false,
            message:
              "Username must be 3–24 characters (letters, numbers, ., _, -).",
          },
          { status: 400 }
        );
      }

      const nextHandle = `@${cleanedHandle}`;

      const [emailConflict, handleConflict] = await Promise.all([
        db.get(
          "SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?",
          email,
          uid
        ),
        db.get(
          "SELECT id FROM users WHERE lower(handle) = lower(?) AND id != ?",
          nextHandle,
          uid
        ),
      ]);
      if (emailConflict) {
        return NextResponse.json(
          { ok: false, message: "Another account already uses this email." },
          { status: 409 }
        );
      }
      if (handleConflict) {
        return NextResponse.json(
          { ok: false, message: `${nextHandle} is already taken.` },
          { status: 409 }
        );
      }

      const oldHandle = session.handle;
      const stmts: Array<{ sql: string; args: Array<string | number> }> = [
        {
          sql: "UPDATE users SET name = ?, email = ?, handle = ? WHERE id = ?",
          args: [name, email, nextHandle, uid],
        },
        {
          sql: "UPDATE feed_posts SET author_name = ?, author_handle = ? WHERE author_id = ?",
          args: [name, nextHandle, uid],
        },
        {
          sql: "UPDATE reels SET author_handle = ? WHERE owner_id = ?",
          args: [nextHandle, uid],
        },
      ];

      if (oldHandle.toLowerCase() !== nextHandle.toLowerCase()) {
        stmts.push(
          {
            sql: "UPDATE feed_comments SET author_handle = ? WHERE lower(author_handle) = lower(?)",
            args: [nextHandle, oldHandle],
          },
          {
            sql: "UPDATE reel_comments SET author_handle = ? WHERE lower(author_handle) = lower(?)",
            args: [nextHandle, oldHandle],
          },
          {
            sql: "UPDATE messages SET sender_name = ? WHERE lower(sender_name) = lower(?)",
            args: [nextHandle, oldHandle],
          },
          {
            sql: "UPDATE notifications SET actor_handle = ? WHERE actor_id = ? OR lower(actor_handle) = lower(?)",
            args: [nextHandle, uid, oldHandle],
          },
          {
            sql: "UPDATE channels SET name = ?, subtitle = ? WHERE kind = 'dm' AND lower(subtitle) = lower(?)",
            args: [name, nextHandle, oldHandle],
          }
        );
      }

      await db.batch(stmts);

      return NextResponse.json({
        ok: true,
        account: { id: uid, name, email, handle: nextHandle, role: session.role },
        message: "Account details updated.",
      });
    }

    if (body.action === "changePassword") {
      const currentPassword = body.currentPassword ?? "";
      const newPassword = body.newPassword ?? "";
      if (!currentPassword || newPassword.length < 6 || newPassword.length > 128) {
        return NextResponse.json(
          { ok: false, message: "New password must be 6–128 characters." },
          { status: 400 }
        );
      }

      const userRow = await db.get<{ password_hash: string }>(
        "SELECT password_hash FROM users WHERE id = ?",
        uid
      );
      if (!userRow || !(await verifyPasswordAsync(currentPassword, userRow.password_hash))) {
        return NextResponse.json(
          { ok: false, message: "Current password is incorrect." },
          { status: 401 }
        );
      }

      const nextHash = await hashPasswordAsync(newPassword);
      await db.batch([
        {
          sql: "UPDATE users SET password_hash = ? WHERE id = ?",
          args: [nextHash, uid],
        },
        {
          sql: "DELETE FROM sessions WHERE user_id = ?",
          args: [uid],
        },
      ]);

      const freshToken = await createSessionToken(uid);
      const res = NextResponse.json({
        ok: true,
        message: "Password updated across all devices.",
      });
      attachSessionCookie(res, freshToken, request);
      return res;
    }

    if (body.action === "block") {
      const raw = (body.handle ?? "").trim();
      const normalized = raw.startsWith("@") ? raw : `@${raw}`;
      const target = await db.get<{
        id: string;
        name: string;
        handle: string;
        avatarUrl: string;
      }>(
        "SELECT id, name, handle, avatar_url AS avatarUrl FROM users WHERE lower(handle) = lower(?)",
        normalized
      );
      if (!target) {
        return NextResponse.json(
          { ok: false, message: `No user found with handle ${normalized}.` },
          { status: 404 }
        );
      }
      if (target.id === uid) {
        return NextResponse.json(
          { ok: false, message: "You cannot block your own account." },
          { status: 400 }
        );
      }

      await db.batch([
        {
          sql: "INSERT OR IGNORE INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)",
          args: [uid, target.id, Date.now()],
        },
        {
          sql: "DELETE FROM follows WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)",
          args: [uid, target.id, target.id, uid],
        },
        {
          sql: `DELETE FROM notifications
                WHERE (recipient_id = ? AND (actor_id = ? OR lower(actor_handle) = lower(?)))
                   OR (recipient_id = ? AND (actor_id = ? OR lower(actor_handle) = lower(?)))`,
          args: [uid, target.id, target.handle, target.id, uid, session.handle],
        },
      ]);

      return NextResponse.json({ ok: true, blockedUser: target });
    }

    if (body.action === "unblock" && body.targetUserId) {
      await db.run(
        "DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?",
        uid,
        body.targetUserId
      );
      return NextResponse.json({ ok: true });
    }

    if (body.action === "deleteAccount") {
      const pw = body.password ?? "";
      const userRow = await db.get<{ password_hash: string; avatar_url: string }>(
        "SELECT password_hash, avatar_url FROM users WHERE id = ?",
        uid
      );

      if (!userRow || !(await verifyPasswordAsync(pw, userRow.password_hash))) {
        return NextResponse.json(
          { ok: false, message: "Incorrect password. Account was not deleted." },
          { status: 401 }
        );
      }

      const mediaToClean = new Set<string>();
      if (isManagedMediaUrl(userRow.avatar_url)) mediaToClean.add(userRow.avatar_url);

      const mediaLists = await Promise.all([
        db.all<{ u: string | null }>("SELECT image_url AS u FROM postcards WHERE owner_id = ?", uid),
        db.all<{ u: string | null }>("SELECT image_url AS u FROM highlights WHERE owner_id = ?", uid),
        db.all<{ u: string | null }>("SELECT image_url AS u FROM vision_photos WHERE owner_id = ?", uid),
        db.all<{ u: string | null }>("SELECT image_url AS u FROM feed_posts WHERE author_id = ?", uid),
        db.all<{ u: string | null }>("SELECT image_url AS u FROM stories WHERE owner_id = ?", uid),
        db.all<{ u: string | null }>("SELECT media_url AS u FROM reels WHERE owner_id = ?", uid),
      ]);
      for (const rows of mediaLists) {
        for (const r of rows) {
          if (isManagedMediaUrl(r.u)) mediaToClean.add(r.u);
        }
      }

      await destroySession();

      await db.batch([
        {
          sql: "DELETE FROM notifications WHERE actor_id = ? OR lower(actor_handle) = lower(?)",
          args: [uid, session.handle],
        },
        {
          sql: "DELETE FROM feed_comments WHERE lower(author_handle) = lower(?)",
          args: [session.handle],
        },
        {
          sql: "DELETE FROM reel_comments WHERE lower(author_handle) = lower(?)",
          args: [session.handle],
        },
        {
          sql: "DELETE FROM feed_posts WHERE author_id = ?",
          args: [uid],
        },
        {
          sql: "DELETE FROM channel_members WHERE user_id = ?",
          args: [uid],
        },
        {
          sql: "DELETE FROM channels WHERE kind = 'dm' AND (peer_a_id = ? OR peer_b_id = ?)",
          args: [uid, uid],
        },
        {
          sql: "DELETE FROM users WHERE id = ?",
          args: [uid],
        },
      ]);

      await Promise.all(
        Array.from(mediaToClean).map((url) => cleanupOrphanedMediaFile(db, url))
      );

      const res = NextResponse.json({ ok: true, deleted: true });
      res.cookies.delete(SESSION_COOKIE);
      return res;
    }

    return NextResponse.json({ ok: false, message: "Invalid action." }, { status: 400 });
  } catch {
    return NextResponse.json({ ok: false, message: "Action failed." }, { status: 500 });
  }
}
