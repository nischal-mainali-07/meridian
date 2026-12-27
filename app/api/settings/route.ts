import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";
import { getDb, runInTransaction } from "@/services/database-auth/local-db";

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      {
        ok: false,
        signedIn: false,
        photoCount: 0,
        settings: null,
      },
      { status: 401 }
    );
  }

  const db = getDb();
  const uid = session.id;
  const row = db
    .prepare("SELECT * FROM user_settings WHERE user_id = ?")
    .get(uid) as Record<string, unknown> | undefined;
  const userRow = db
    .prepare("SELECT protected_mode, drift_theme FROM users WHERE id = ?")
    .get(uid) as { protected_mode: number; drift_theme: string } | undefined;
  const photos = db
    .prepare("SELECT COUNT(*) AS c FROM vision_photos WHERE owner_id = ?")
    .get(uid) as { c: number };

  return NextResponse.json({
    ok: true,
    signedIn: true,
    photoCount: photos.c,
    settings: row
      ? {
          privateProfile: Boolean(row.private_profile),
          twoFactorOtp: Boolean(row.two_factor_otp),
          antiCapture: Boolean(row.anti_capture),
          showWatermark: Boolean(row.show_watermark),
          emailAlerts: Boolean(row.email_alerts),
          dmAlerts: Boolean(row.dm_alerts),
          driftDefault: String(row.drift_default ?? userRow?.drift_theme ?? "water"),
        }
      : {
          privateProfile: false,
          twoFactorOtp: true,
          antiCapture: Boolean(userRow?.protected_mode ?? 1),
          showWatermark: true,
          emailAlerts: true,
          dmAlerts: true,
          driftDefault: String(userRow?.drift_theme ?? "water"),
        },
  });
}

export async function PUT(request: Request) {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Sign in to update account settings." },
      { status: 401 }
    );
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
    };
    const safeDrift = ["calm", "water", "desert", "snow"].includes(b.driftDefault)
      ? b.driftDefault
      : "water";
    const db = getDb();

    runInTransaction(db, () => {
      db.prepare(
        `INSERT INTO user_settings (user_id, private_profile, two_factor_otp, anti_capture, show_watermark, email_alerts, dm_alerts, drift_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           private_profile = excluded.private_profile,
           two_factor_otp = excluded.two_factor_otp,
           anti_capture = excluded.anti_capture,
           show_watermark = excluded.show_watermark,
           email_alerts = excluded.email_alerts,
           dm_alerts = excluded.dm_alerts,
           drift_default = excluded.drift_default`
      ).run(
        session.id,
        b.privateProfile ? 1 : 0,
        b.twoFactorOtp ? 1 : 0,
        b.antiCapture ? 1 : 0,
        b.showWatermark ? 1 : 0,
        b.emailAlerts ? 1 : 0,
        b.dmAlerts ? 1 : 0,
        safeDrift
      );

      db.prepare("UPDATE users SET protected_mode = ?, drift_theme = ? WHERE id = ?").run(
        b.antiCapture ? 1 : 0,
        safeDrift,
        session.id
      );
    });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
