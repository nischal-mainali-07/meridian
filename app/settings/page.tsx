"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Ban,
  Bell,
  Database,
  KeyRound,
  LogOut,
  Palette,
  Shield,
  Trash2,
  UserCog,
} from "lucide-react";
import { AppShell } from "@/shared/components/AppShell";
import { useMoodTheme } from "@/shared/context/ThemeContext";
import { useMusicPlayer } from "@/shared/context/MusicContext";
import { MAX_VISION_PHOTOS } from "@/shared/utils/security";

interface UserSettings {
  privateProfile: boolean;
  twoFactorOtp: boolean;
  antiCapture: boolean;
  showWatermark: boolean;
  emailAlerts: boolean;
  dmAlerts: boolean;
  driftDefault: string;
  allowComments: string;
  allowMessages: string;
  showActivity: boolean;
}

interface AccountInfo {
  id: string;
  name: string;
  handle: string;
  email: string;
  role: string;
}

interface BlockedUser {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string;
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
  const { stopMusic } = useMusicPlayer();

  const [settings, setSettings] = useState<UserSettings>({
    privateProfile: false,
    twoFactorOtp: true,
    antiCapture: true,
    showWatermark: true,
    emailAlerts: true,
    dmAlerts: true,
    driftDefault: "water",
    allowComments: "everyone",
    allowMessages: "everyone",
    showActivity: true,
  });

  // Account identity fields
  const [accName, setAccName] = useState("");
  const [accHandle, setAccHandle] = useState("");
  const [accEmail, setAccEmail] = useState("");

  // Password change fields
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Blocked accounts
  const [blockedUsers, setBlockedUsers] = useState<BlockedUser[]>([]);
  const [blockInput, setBlockInput] = useState("");

  // Delete account confirmation
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");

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
            account?: AccountInfo | null;
            blockedUsers?: BlockedUser[];
            settings?: UserSettings;
          } | null
        ) => {
          if (d?.ok) {
            setSignedIn(Boolean(d.signedIn));
            setPhotoCount(d.photoCount ?? 0);
            if (d.settings) setSettings(d.settings);
            if (d.account) {
              setAccName(d.account.name);
              setAccHandle(d.account.handle.replace(/^@/, ""));
              setAccEmail(d.account.email);
            }
            setBlockedUsers(d.blockedUsers ?? []);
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
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2500);
  };

  const updateSetting = async (next: UserSettings) => {
    setSettings(next);
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    });
    if (res.ok) flash("Settings saved");
    else flash("Sign in via /login to save permanently");
  };

  const handleSaveAccount = async (e: FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "updateAccount",
        name: accName,
        handle: accHandle,
        email: accEmail,
      }),
    });
    const d = (await res.json()) as { ok: boolean; message?: string };
    flash(d.message ?? (d.ok ? "Account updated" : "Could not update account"));
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      flash("New passwords do not match.");
      return;
    }
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "changePassword",
        currentPassword,
        newPassword,
      }),
    });
    const d = (await res.json()) as { ok: boolean; message?: string };
    if (d.ok) {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      flash(d.message ?? "Password updated!");
    } else {
      flash(d.message ?? "Could not change password.");
    }
  };

  const handleBlockUser = async (e: FormEvent) => {
    e.preventDefault();
    if (!blockInput.trim()) return;
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "block", handle: blockInput }),
    });
    const d = (await res.json()) as {
      ok: boolean;
      blockedUser?: BlockedUser;
      message?: string;
    };
    if (d.ok && d.blockedUser) {
      setBlockedUsers((prev) =>
        prev.some((u) => u.id === d.blockedUser!.id)
          ? prev
          : [d.blockedUser!, ...prev]
      );
      setBlockInput("");
      flash(`Blocked ${d.blockedUser.handle}`);
    } else {
      flash(d.message ?? "Could not block user.");
    }
  };

  const handleUnblockUser = async (targetUserId: string, handle: string) => {
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "unblock", targetUserId }),
    });
    if (res.ok) {
      setBlockedUsers((prev) => prev.filter((u) => u.id !== targetUserId));
      flash(`Unblocked ${handle}`);
    }
  };

  const handleDeleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "deleteAccount",
        password: deletePassword,
      }),
    });
    const d = (await res.json()) as { ok: boolean; message?: string };
    if (d.ok) {
      stopMusic();
      resetMoodTheme();
      router.push("/login");
      router.refresh();
    } else {
      flash(d.message ?? "Incorrect password.");
    }
  };

  const handleLogout = async () => {
    stopMusic();
    await fetch("/api/auth/logout", { method: "POST" });
    resetMoodTheme();
    router.push("/login");
    router.refresh();
  };

  return (
    <AppShell
      title="Settings & Privacy"
      subtitle="Manage your account details, password, interaction permissions, blocked users, and privacy shield."
    >
      <div className="grid gap-6 lg:grid-cols-2">
        {/* 1. ACCOUNT DETAILS (NAME, @HANDLE, EMAIL) */}
        <section className="glass-panel rounded-2xl p-6">
          <div className="mb-4 flex items-center gap-2">
            <UserCog className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="font-serif text-2xl text-white">Account Details</h2>
          </div>
          <form onSubmit={handleSaveAccount} className="space-y-3.5">
            <label className="block text-xs text-neutral-400">
              Display name
              <input
                required
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Username
              <div className="relative mt-1">
                <span className="pointer-events-none absolute left-3.5 top-2.5 text-sm text-neutral-400">
                  @
                </span>
                <input
                  required
                  maxLength={24}
                  value={accHandle}
                  onChange={(e) =>
                    setAccHandle(e.target.value.replace(/\s+/g, "").toLowerCase())
                  }
                  className="w-full rounded-xl border border-white/10 bg-black/45 py-2.5 pl-8 pr-3.5 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </div>
            </label>
            <label className="block text-xs text-neutral-400">
              Email address
              <input
                required
                type="email"
                value={accEmail}
                onChange={(e) => setAccEmail(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <button
              type="submit"
              className="w-full rounded-full py-2.5 text-xs font-semibold text-[#0b0c10] transition hover:brightness-110"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Save Account Info
            </button>
          </form>
        </section>

        {/* 2. PASSWORD & 2-STEP LOGIN SECURITY */}
        <section className="glass-panel rounded-2xl p-6">
          <div className="mb-4 flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="font-serif text-2xl text-white">Password &amp; Login Security</h2>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-3 border-b border-white/10 pb-5">
            <input
              required
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                required
                type="password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min 6)"
                className="rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
              <input
                required
                type="password"
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className="rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-full border border-white/20 bg-white/10 py-2.5 text-xs font-semibold text-white transition hover:bg-white/15"
            >
              Update Password
            </button>
          </form>

          <ToggleRow
            label="Require 2-Step Verification Code on Sign In"
            description="Ask for a 6-digit verification code after entering your password."
            checked={settings.twoFactorOtp}
            onChange={() =>
              updateSetting({ ...settings, twoFactorOtp: !settings.twoFactorOtp })
            }
          />
        </section>

        {/* 3. PRIVACY & INTERACTIONS */}
        <section className="glass-panel rounded-2xl p-6">
          <div className="mb-2 flex items-center gap-2">
            <Shield className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="font-serif text-2xl text-white">Privacy &amp; Interactions</h2>
          </div>

          <ToggleRow
            label="Private Profile"
            description="Only followers can view your postcards, stories, posts, reels, and Vision Board."
            checked={settings.privateProfile}
            onChange={() =>
              updateSetting({ ...settings, privateProfile: !settings.privateProfile })
            }
          />

          <div className="grid gap-3 border-b border-white/10 py-4 sm:grid-cols-2">
            <label className="block text-xs text-neutral-400">
              Who can comment on your posts
              <select
                value={settings.allowComments}
                onChange={(e) =>
                  updateSetting({ ...settings, allowComments: e.target.value })
                }
                className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#14161d] px-3 py-2 text-xs text-white outline-none focus:border-[var(--accent)]"
              >
                <option value="everyone">Everyone</option>
                <option value="followers">Followers Only</option>
                <option value="none">No One (Turn Off Comments)</option>
              </select>
            </label>

            <label className="block text-xs text-neutral-400">
              Who can message you
              <select
                value={settings.allowMessages}
                onChange={(e) =>
                  updateSetting({ ...settings, allowMessages: e.target.value })
                }
                className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#14161d] px-3 py-2 text-xs text-white outline-none focus:border-[var(--accent)]"
              >
                <option value="everyone">Everyone (Requests)</option>
                <option value="followers">Followers Only</option>
                <option value="mutuals">Mutual Followers Only</option>
              </select>
            </label>
          </div>

          <ToggleRow
            label="Show Activity Status"
            description="Allow people you follow and message to see when you are active."
            checked={settings.showActivity}
            onChange={() =>
              updateSetting({ ...settings, showActivity: !settings.showActivity })
            }
          />
          <ToggleRow
            label="Anti-Copy & Print Shield"
            description="Block right-click, copy/save shortcuts, printing, and blur on tab switch."
            checked={settings.antiCapture}
            onChange={() =>
              updateSetting({ ...settings, antiCapture: !settings.antiCapture })
            }
          />
          <ToggleRow
            label="Visitor Watermark Overlay"
            description="Overlay your @handle diagonally on Vision Board images in Visitor Mode."
            checked={settings.showWatermark}
            onChange={() =>
              updateSetting({ ...settings, showWatermark: !settings.showWatermark })
            }
          />
        </section>

        {/* 4. BLOCKED ACCOUNTS + APPEARANCE & NOTIFICATIONS */}
        <div className="space-y-6">
          <section className="glass-panel rounded-2xl p-6">
            <div className="mb-3 flex items-center gap-2">
              <Ban className="h-5 w-5 text-[var(--accent)]" />
              <h2 className="font-serif text-2xl text-white">
                Blocked Accounts ({blockedUsers.length})
              </h2>
            </div>
            <p className="mb-3 text-xs text-neutral-400">
              Blocked users cannot view your profile, posts, stories, or send you messages.
            </p>
            <form onSubmit={handleBlockUser} className="flex items-center gap-2">
              <input
                value={blockInput}
                onChange={(e) => setBlockInput(e.target.value)}
                placeholder="Enter @username to block..."
                className="flex-1 rounded-xl border border-white/10 bg-black/45 px-3.5 py-2 text-xs text-white outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                className="rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15"
              >
                Block
              </button>
            </form>

            {blockedUsers.length > 0 && (
              <ul className="mt-3 max-h-40 space-y-2 overflow-y-auto">
                {blockedUsers.map((u) => (
                  <li
                    key={u.id}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs"
                  >
                    <span className="flex items-center gap-2.5">
                      <img
                        src={u.avatarUrl}
                        alt={u.handle}
                        className="h-7 w-7 rounded-full object-cover"
                      />
                      <span>
                        <strong className="text-white">{u.handle}</strong>{" "}
                        <span className="text-neutral-400">({u.name})</span>
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleUnblockUser(u.id, u.handle)}
                      className="rounded-full border border-white/15 px-2.5 py-1 text-[11px] text-neutral-300 hover:text-white"
                    >
                      Unblock
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="glass-panel rounded-2xl p-6">
            <div className="mb-3 flex items-center gap-2">
              <Palette className="h-5 w-5 text-[var(--accent)]" />
              <h2 className="font-serif text-2xl text-white">Appearance &amp; Notifications</h2>
            </div>
            <label className="block border-b border-white/10 pb-4 text-xs text-neutral-400">
              Default Archival Table drift theme
              <select
                value={settings.driftDefault}
                onChange={(e) =>
                  updateSetting({ ...settings, driftDefault: e.target.value })
                }
                className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#14161d] px-3 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
              >
                <option value="calm">Calm (Still)</option>
                <option value="water">Water Ripples</option>
                <option value="desert">Desert Haze</option>
                <option value="snow">Snowfall</option>
              </select>
            </label>

            <div className="mt-2 flex items-center gap-2 pt-2">
              <Bell className="h-4 w-4 text-[var(--accent)]" />
              <span className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                Alert Preferences
              </span>
            </div>
            <ToggleRow
              label="Email Security Alerts"
              description="Notify me on new logins, password resets, and privacy rule changes."
              checked={settings.emailAlerts}
              onChange={() =>
                updateSetting({ ...settings, emailAlerts: !settings.emailAlerts })
              }
            />
            <ToggleRow
              label="Direct Message Alerts"
              description="In-app notification badge when someone sends you a DM."
              checked={settings.dmAlerts}
              onChange={() =>
                updateSetting({ ...settings, dmAlerts: !settings.dmAlerts })
              }
            />
          </section>
        </div>

        {/* 5. SESSION, STORAGE QUOTA & DELETE ACCOUNT */}
        <section className="glass-panel rounded-2xl p-6 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="min-w-[240px] flex-1">
              <div className="mb-2 flex items-center gap-2">
                <Database className="h-5 w-5 text-[var(--accent)]" />
                <h2 className="font-serif text-2xl text-white">
                  Session, Quota &amp; Account Lifecycle
                </h2>
              </div>
              <p className="font-mono text-xs text-neutral-300">
                Vision Board frames in SQLite:{" "}
                <strong className="text-[var(--accent)]">
                  {photoCount} / {MAX_VISION_PHOTOS}
                </strong>
              </p>
              <div className="mt-2 h-2 max-w-md overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, (photoCount / MAX_VISION_PHOTOS) * 100)}%`,
                    backgroundColor: "var(--accent)",
                  }}
                />
              </div>
            </div>

            {signedIn && (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-5 py-2.5 text-xs font-medium text-white transition hover:bg-white/20"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteOpen((v) => !v)}
                  className="flex items-center gap-2 rounded-full border border-red-400/40 bg-red-500/12 px-5 py-2.5 text-xs font-medium text-red-200 transition hover:bg-red-500/25"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Account
                </button>
              </div>
            )}
          </div>

          {deleteOpen && (
            <form
              onSubmit={handleDeleteAccount}
              className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-400/35 bg-red-500/10 p-4"
            >
              <p className="text-xs text-red-100">
                <strong>Permanent action:</strong> enter your password to permanently delete your account, posts, messages, and uploaded media.
              </p>
              <div className="flex items-center gap-2">
                <input
                  required
                  type="password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Confirm password"
                  className="rounded-xl border border-red-400/35 bg-black/55 px-3 py-2 text-xs text-white outline-none"
                />
                <button
                  type="submit"
                  className="rounded-full bg-red-500 px-4 py-2 text-xs font-semibold text-white hover:bg-red-400"
                >
                  Permanently Delete
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteOpen(false);
                    setDeletePassword("");
                  }}
                  className="rounded-full border border-white/15 px-3 py-2 text-xs text-neutral-300 hover:text-white"
                >
                  Cancel
                </button>
              </div>
            </form>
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
