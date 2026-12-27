"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Database, LogOut, Music, Palette, Shield } from "lucide-react";
import { AppShell } from "@/shared/components/AppShell";
import { useMoodTheme } from "@/shared/context/ThemeContext";
import { MAX_VISION_PHOTOS } from "@/shared/utils/security";

interface UserSettings {
  privateProfile: boolean;
  twoFactorOtp: boolean;
  antiCapture: boolean;
  showWatermark: boolean;
  emailAlerts: boolean;
  dmAlerts: boolean;
  driftDefault: string;
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-white/10 py-4 last:border-b-0">
      <div>
        <p className="text-sm font-medium text-white">{label}</p>
        <p className="mt-0.5 text-xs text-neutral-400">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={onChange}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${
          checked ? "bg-[var(--accent)]" : "bg-white/15"
        }`}
      >
        <span
          className={`block h-4 w-4 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-6" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

export default function SettingsPage() {
  const router = useRouter();
  const { resetMoodTheme } = useMoodTheme();
  const [settings, setSettings] = useState<UserSettings>({
    privateProfile: false,
    twoFactorOtp: true,
    antiCapture: true,
    showWatermark: true,
    emailAlerts: true,
    dmAlerts: true,
    driftDefault: "water",
  });
  const [signedIn, setSignedIn] = useState(false);
  const [photoCount, setPhotoCount] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => {
        if (r.status === 401) {
          router.push("/login");
          return null;
        }
        return r.json();
      })
      .then(
        (
          d: {
            ok: boolean;
            signedIn?: boolean;
            photoCount?: number;
            settings?: UserSettings;
          } | null
        ) => {
          if (d?.ok) {
            setSignedIn(Boolean(d.signedIn));
            setPhotoCount(d.photoCount ?? 0);
            if (d.settings) setSettings(d.settings);
          }
        }
      )
      .catch(() => {});

    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [router]);

  const flash = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2000);
  };

  const updateSetting = async (next: UserSettings) => {
    setSettings(next);
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    });
    if (res.ok) flash("Saved to database");
    else flash("Sign in via /login to save permanently");
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    resetMoodTheme();
    router.push("/login");
    router.refresh();
  };

  return (
    <AppShell
      title="Settings"
      subtitle="Persisted directly in SQLite per account — owner-only writes enforced by your HttpOnly session cookie."
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="glass-panel rounded-2xl p-6">
          <div className="mb-2 flex items-center gap-2">
            <Shield className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="font-serif text-2xl text-white">Privacy &amp; Security</h2>
          </div>
          <ToggleRow
            label="Private Profile"
            description="Only approved followers can view postcards and Vision Board."
            checked={settings.privateProfile}
            onChange={() => updateSetting({ ...settings, privateProfile: !settings.privateProfile })}
          />
          <ToggleRow
            label="Require OTP 2FA"
            description="Single-use 6-digit codes stored hashed with 5-minute TTL."
            checked={settings.twoFactorOtp}
            onChange={() => updateSetting({ ...settings, twoFactorOtp: !settings.twoFactorOtp })}
          />
          <ToggleRow
            label="Anti-Copy & Print Shield"
            description="Block right-click, copy/save shortcuts, printing, and blur on tab switch."
            checked={settings.antiCapture}
            onChange={() => updateSetting({ ...settings, antiCapture: !settings.antiCapture })}
          />
          <ToggleRow
            label="Visitor Watermark Overlay"
            description="Overlay your @handle diagonally on Vision Board images in Visitor Mode."
            checked={settings.showWatermark}
            onChange={() => updateSetting({ ...settings, showWatermark: !settings.showWatermark })}
          />
        </section>

        <div className="space-y-6">
          <section className="glass-panel rounded-2xl p-6">
            <div className="mb-3 flex items-center gap-2">
              <Palette className="h-5 w-5 text-[var(--accent)]" />
              <h2 className="font-serif text-2xl text-white">Appearance &amp; Drift</h2>
            </div>
            <label className="block text-xs text-neutral-400">
              Default Archival Table drift theme
              <select
                value={settings.driftDefault}
                onChange={(e) => updateSetting({ ...settings, driftDefault: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#14161d] px-3 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
              >
                <option value="calm">Calm (Still)</option>
                <option value="water">Water Ripples</option>
                <option value="desert">Desert Haze</option>
                <option value="snow">Snowfall</option>
              </select>
            </label>
          </section>

          <section className="glass-panel rounded-2xl p-6">
            <div className="mb-2 flex items-center gap-2">
              <Bell className="h-5 w-5 text-[var(--accent)]" />
              <h2 className="font-serif text-2xl text-white">Notifications</h2>
            </div>
            <ToggleRow
              label="Email Security Alerts"
              description="Notify me on new logins, OTP resets, and privacy rule changes."
              checked={settings.emailAlerts}
              onChange={() => updateSetting({ ...settings, emailAlerts: !settings.emailAlerts })}
            />
            <ToggleRow
              label="Direct Message Alerts"
              description="Instant desktop badge when someone sends a DM."
              checked={settings.dmAlerts}
              onChange={() => updateSetting({ ...settings, dmAlerts: !settings.dmAlerts })}
            />
          </section>
        </div>

        <section className="glass-panel rounded-2xl p-6">
          <div className="mb-3 flex items-center gap-2">
            <Music className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="font-serif text-2xl text-white">Spotify Track Embeds</h2>
          </div>
          <p className="text-xs leading-relaxed text-neutral-300">
            Attach Spotify track links directly to your profile music bar and 24-hour notes with validated track IDs and zero API keys required.
          </p>
        </section>

        <section className="glass-panel rounded-2xl p-6">
          <div className="mb-3 flex items-center gap-2">
            <Database className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="font-serif text-2xl text-white">Session &amp; Storage Quota</h2>
          </div>
          <p className="font-mono text-xs text-neutral-300">
            Vision Board frames in SQLite:{" "}
            <strong className="text-[var(--accent)]">
              {photoCount} / {MAX_VISION_PHOTOS}
            </strong>
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${Math.min(100, (photoCount / MAX_VISION_PHOTOS) * 100)}%`,
                backgroundColor: "var(--accent)",
              }}
            />
          </div>
          {signedIn && (
            <button
              type="button"
              onClick={handleLogout}
              className="mt-5 flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-medium text-white transition hover:bg-white/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          )}
        </section>
      </div>

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/15 bg-[#121318]/95 px-4 py-2 font-mono text-xs text-white shadow-xl">
          {toast}
        </div>
      )}
    </AppShell>
  );
}
