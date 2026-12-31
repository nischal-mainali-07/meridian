"use client";

import { useEffect, useState, type ChangeEvent, type DragEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bookmark,
  Clapperboard,
  Heart,
  Home,
  ImagePlus,
  LogOut,
  Menu,
  MessageCircle,
  Search,
  Send,
  Settings,
  SquarePlus,
  Upload,
  User,
  X,
} from "lucide-react";
import { useMoodTheme } from "@/shared/context/ThemeContext";
import { useMusicPlayer } from "@/shared/context/MusicContext";
import { Modal } from "@/shared/components/Modal";
import { uploadClientMedia } from "@/shared/utils/uploadMedia";

interface AppShellProps {
  title?: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  fullBleed?: boolean;
  children: React.ReactNode;
}

interface NotifItem {
  id: string;
  actorId?: string;
  avatarUrl?: string;
  isFollowingActor?: boolean;
  group: string;
  type: string;
  user: string;
  text: string;
  link: string;
  isRead: boolean;
  time: string;
}

interface MeUser {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string;
}

export function AppShell({
  title,
  subtitle,
  headerRight,
  fullBleed = false,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, resetMoodTheme } = useMoodTheme();
  const { stopMusic } = useMusicPlayer();

  const [me, setMe] = useState<MeUser | null>(null);
  const [notifs, setNotifs] = useState<NotifItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState<
    "all" | "follows" | "comments" | "likes" | "messages"
  >("all");
  const [moreOpen, setMoreOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createImg, setCreateImg] = useState("");
  const [createCaption, setCreateCaption] = useState("");
  const [createLocation, setCreateLocation] = useState("");
  const [createAlbum, setCreateAlbum] = useState("Highlights");
  const [userAlbums, setUserAlbums] = useState<string[]>(["Highlights"]);
  const [createNotice, setCreateNotice] = useState<string | null>(null);
  const [createUploading, setCreateUploading] = useState(false);
  const [createProgress, setCreateProgress] = useState(0);

  const isMessages = pathname === "/messaging-community";

  const loadNotifications = () => {
    fetch("/api/notifications")
      .then((r) => r.json())
      .then((d: { ok: boolean; notifications?: NotifItem[]; unread?: number }) => {
        if (d.ok) {
          setNotifs(d.notifications ?? []);
          setUnreadCount(d.unread ?? 0);
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d: { user?: MeUser | null }) => {
        if (!d.user) {
          fetch("/api/auth/logout", { method: "POST" })
            .finally(() => router.push("/login"));
          return;
        }
        setMe(d.user);
      })
      .catch(() => {});

    fetch("/api/profile")
      .then((r) => r.json())
      .then((d: { ok: boolean; albums?: Array<{ name: string }> }) => {
        if (d.ok && Array.isArray(d.albums) && d.albums.length > 0) {
          const names = d.albums.map((a) => a.name);
          setUserAlbums(names);
          setCreateAlbum((cur) => (names.includes(cur) ? cur : names[0]));
        }
      })
      .catch(() => {});

    loadNotifications();
  }, [pathname, router]);

  useEffect(() => {
    const onFollowChanged = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ targetUserId?: string; following?: boolean; removedFollower?: boolean }>
      ).detail;
      if (!detail?.targetUserId) return;
      if (detail.removedFollower) {
        setNotifs((prev) =>
          prev.filter((n) => !(n.type === "follows" && n.actorId === detail.targetUserId))
        );
        return;
      }
      if (typeof detail.following === "boolean") {
        setNotifs((prev) =>
          prev.map((n) =>
            n.actorId === detail.targetUserId
              ? { ...n, isFollowingActor: detail.following }
              : n
          )
        );
      }
    };
    window.addEventListener("meridian:follow-changed", onFollowChanged);
    return () => window.removeEventListener("meridian:follow-changed", onFollowChanged);
  }, []);

  const handleToggleFollowBack = async (actorId: string) => {
    const res = await fetch("/api/follows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId: actorId }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      targetUserId?: string;
      following?: boolean;
      followers?: number;
      targetFollowing?: number;
      myFollowers?: number;
      myFollowing?: number;
    };
    if (data.ok) {
      setNotifs((prev) =>
        prev.map((n) =>
          n.actorId === actorId ? { ...n, isFollowingActor: Boolean(data.following) } : n
        )
      );
      window.dispatchEvent(new CustomEvent("meridian:follow-changed", { detail: data }));
    }
  };

  const filteredNotifs =
    notifFilter === "all"
      ? notifs
      : notifs.filter((n) => n.type === notifFilter);

  const navItems = [
    { href: "/home", label: "Home", icon: Home },
    { href: "/feed", label: "Reels", icon: Clapperboard },
    { href: "/messaging-community", label: "Messages", icon: Send },
    { href: "/explore", label: "Search", icon: Search },
  ];

  const handleOpenNotifs = () => {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next) {
      loadNotifications();
      if (unreadCount > 0) {
        fetch("/api/notifications", { method: "POST" })
          .then(() => setUnreadCount(0))
          .catch(() => {});
      }
    }
  };

  const handleLogout = async () => {
    stopMusic();
    await fetch("/api/auth/logout", { method: "POST" });
    resetMoodTheme();
    setMoreOpen(false);
    router.push("/login");
    router.refresh();
  };

  const processCreateFile = async (file: File) => {
    setCreateNotice(null);
    setCreateUploading(true);
    setCreateProgress(1);
    const res = await uploadClientMedia(file, {
      allowedKinds: ["image"],
      onProgress: (pct) => setCreateProgress(pct),
    });
    if (res.ok) {
      setCreateImg(res.url);
    } else {
      setCreateNotice(res.message);
    }
    setCreateUploading(false);
    setCreateProgress(0);
  };

  const handleCreateFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await processCreateFile(file);
  };

  const handleCreateDrop = async (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    if (createUploading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) await processCreateFile(file);
  };

  const handlePublishPost = async () => {
    if (!createImg) {
      setCreateNotice("Upload a photo first.");
      return;
    }
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create",
        imageUrl: createImg,
        caption: createCaption,
        album: createAlbum,
        location: createLocation,
      }),
    });
    if (res.ok) {
      setCreateOpen(false);
      setCreateImg("");
      setCreateCaption("");
      setCreateLocation("");
      setCreateNotice(null);
      if (pathname !== "/home") {
        router.push("/home");
      } else {
        window.dispatchEvent(new CustomEvent("meridian:post-created"));
      }
    } else {
      setCreateNotice("Sign in via /login to publish posts.");
    }
  };

  return (
    <div
      style={
        {
          "--accent": theme.accentColor,
          "--bg-glow": theme.glowColor,
          "--bg-deep": theme.deepBase,
        } as React.CSSProperties
      }
      className="relative min-h-screen text-white"
    >
      <div aria-hidden="true" className="mood-backdrop" />

      {/* FIXED LEFT SIDEBAR (72px rail -> 232px on hover unless Notifications drawer is open) */}
      <aside
        aria-label="Primary navigation"
        className={`glass-nav fixed inset-y-0 left-0 z-40 flex w-[72px] flex-col justify-between overflow-hidden border-r border-white/10 px-3 py-5 transition-[width] duration-200 ${
          notifOpen ? "" : "group/rail hover:w-[232px]"
        }`}
      >
        <div className="space-y-6">
          <Link href="/home" className="flex h-10 items-center gap-3.5 px-2.5 text-white">
            <span
              className="h-3 w-3 shrink-0 rounded-full"
              style={{
                backgroundColor: "var(--accent)",
                boxShadow: "0 0 12px var(--accent)",
              }}
            />
            <span className="whitespace-nowrap font-serif text-2xl tracking-wide opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100">
              Meridian
            </span>
          </Link>

          <nav className="space-y-1">
            {navItems.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setNotifOpen(false)}
                  className={`flex h-11 items-center gap-4 rounded-xl px-3 text-sm transition ${
                    active
                      ? "bg-white/12 font-semibold text-white"
                      : "text-neutral-300 hover:bg-white/8 hover:text-white"
                  }`}
                >
                  <Icon className={`h-5 w-5 shrink-0 ${active ? "text-[var(--accent)]" : ""}`} />
                  <span className="whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100">
                    {label}
                  </span>
                </Link>
              );
            })}

            <button
              type="button"
              onClick={handleOpenNotifs}
              className={`flex h-11 w-full items-center gap-4 rounded-xl px-3 text-sm transition ${
                notifOpen
                  ? "bg-white/12 font-semibold text-white"
                  : "text-neutral-300 hover:bg-white/8 hover:text-white"
              }`}
            >
              <span className="relative shrink-0">
                <Heart className="h-5 w-5" />
                {unreadCount > 0 && (
                  <span
                    className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-0.5 text-[8px] font-bold text-[#0b0c10]"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    {unreadCount}
                  </span>
                )}
              </span>
              <span className="whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100">
                Notifications
              </span>
            </button>

            <Link
              href="/profile"
              onClick={() => setNotifOpen(false)}
              className={`flex h-11 items-center gap-4 rounded-xl px-3 text-sm transition ${
                pathname === "/profile" || pathname === "/"
                  ? "bg-white/12 font-semibold text-white"
                  : "text-neutral-300 hover:bg-white/8 hover:text-white"
              }`}
            >
              {me?.avatarUrl ? (
                <img
                  src={me.avatarUrl}
                  alt={me.name}
                  className="h-6 w-6 shrink-0 rounded-full object-cover ring-1 ring-white/25"
                />
              ) : (
                <User
                  className={`h-5 w-5 shrink-0 ${
                    pathname === "/profile" || pathname === "/" ? "text-[var(--accent)]" : ""
                  }`}
                />
              )}
              <span className="truncate whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100">
                {me ? me.name : "Profile"}
              </span>
            </Link>

            <div className="pt-3">
              <p className="mb-1 hidden px-3 font-mono text-[9px] uppercase tracking-[0.18em] text-neutral-500 group-hover/rail:block">
                Create new
              </p>
              <button
                type="button"
                onClick={() => {
                  setCreateNotice(null);
                  setCreateOpen(true);
                }}
                className="flex h-11 w-full items-center gap-4 rounded-xl px-3 text-sm text-neutral-300 transition hover:bg-white/8 hover:text-white"
              >
                <SquarePlus className="h-5 w-5 shrink-0 text-[var(--accent)]" />
                <span className="whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100">
                  Post
                </span>
              </button>
            </div>
          </nav>
        </div>

        <div className="relative">
          {moreOpen && (
            <div className="glass-panel absolute bottom-14 left-0 w-52 rounded-2xl p-2 shadow-2xl">
              <Link
                href="/profile?tab=saved"
                onClick={() => setMoreOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-neutral-200 hover:bg-white/10"
              >
                <Bookmark className="h-4 w-4 text-[var(--accent)]" />
                Saved
              </Link>
              <Link
                href="/settings"
                onClick={() => setMoreOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-neutral-200 hover:bg-white/10"
              >
                <Settings className="h-4 w-4 text-[var(--accent)]" />
                Settings
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-red-300 hover:bg-red-500/15"
              >
                <LogOut className="h-4 w-4" />
                Log out
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className="flex h-11 w-full items-center gap-4 rounded-xl px-3 text-sm text-neutral-300 transition hover:bg-white/8 hover:text-white"
          >
            <Menu className="h-5 w-5 shrink-0" />
            <span className="whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100">
              More
            </span>
          </button>
        </div>
      </aside>

      {/* REAL SQLITE SLIDE-OVER NOTIFICATIONS DRAWER */}
      {notifOpen && (
        <div className="glass-nav fixed inset-y-0 left-[72px] z-30 flex w-[340px] flex-col border-r border-white/10 p-5 shadow-2xl">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-serif text-2xl text-white">Notifications</h2>
            <button
              type="button"
              onClick={() => setNotifOpen(false)}
              className="rounded-full p-1 text-neutral-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mb-5 flex flex-wrap gap-1.5">
            {(["all", "follows", "comments", "likes", "messages"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setNotifFilter(tab)}
                className={`rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-wider transition ${
                  notifFilter === tab
                    ? "bg-[var(--accent)] font-semibold text-[#0b0c10]"
                    : "border border-white/10 bg-white/5 text-neutral-300"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto">
            {filteredNotifs.length === 0 ? (
              <p className="py-10 text-center text-xs text-neutral-400">
                No notifications yet. Activity from likes, comments, follows, and
                messages will appear here automatically.
              </p>
            ) : (
              (["Today", "Yesterday", "Earlier"] as const).map((grp) => {
                const items = filteredNotifs.filter((n) => n.group === grp);
                if (items.length === 0) return null;
                return (
                  <div key={grp}>
                    <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                      {grp}
                    </p>
                    <div className="space-y-2.5">
                      {items.map((n) => (
                        <div
                          key={n.id}
                          className="flex items-center justify-between gap-2.5 rounded-xl border border-white/8 bg-white/5 p-3 text-xs transition hover:border-[var(--accent)]/40"
                        >
                          <Link
                            href={n.link || "/home"}
                            onClick={() => setNotifOpen(false)}
                            className="flex min-w-0 flex-1 items-center gap-2.5"
                          >
                            {n.avatarUrl ? (
                              <img
                                src={n.avatarUrl}
                                alt={n.user}
                                className="h-8 w-8 shrink-0 rounded-full border border-white/15 object-cover"
                              />
                            ) : null}
                            <p className="min-w-0 leading-snug text-neutral-200">
                              <strong className="mr-1 text-white">{n.user}</strong>
                              {n.text}{" "}
                              <span className="ml-1 font-mono text-[10px] text-neutral-400">
                                {n.time}
                              </span>
                            </p>
                          </Link>

                          {n.type === "follows" && n.actorId ? (
                            <button
                              type="button"
                              onClick={() => handleToggleFollowBack(n.actorId!)}
                              className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold transition ${
                                n.isFollowingActor
                                  ? "border border-white/20 bg-white/10 text-white hover:border-white/40"
                                  : "text-[#0b0c10] hover:brightness-110"
                              }`}
                              style={
                                n.isFollowingActor
                                  ? undefined
                                  : { backgroundColor: "var(--accent)" }
                              }
                            >
                              {n.isFollowingActor ? "Following" : "Follow back"}
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      <div className="relative z-10 min-h-screen pl-[72px]">
        {(title || subtitle || headerRight) && (
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-8 pt-6">
            <div>
              {title && <h1 className="font-serif text-3xl font-medium text-white">{title}</h1>}
              {subtitle && <p className="mt-1 text-xs text-neutral-300">{subtitle}</p>}
            </div>
            {headerRight}
          </div>
        )}

        <main className={fullBleed ? "w-full" : "mx-auto w-full max-w-7xl px-8 pb-24 pt-6"}>
          {children}
        </main>
      </div>

      {!isMessages && (
        <Link
          href="/messaging-community"
          className="glass-panel fixed bottom-6 right-6 z-30 flex items-center gap-2.5 rounded-full border border-white/15 px-5 py-3 text-sm font-medium text-white shadow-2xl transition hover:border-[var(--accent)]/60"
        >
          <MessageCircle className="h-4 w-4 text-[var(--accent)]" />
          Messages
        </Link>
      )}

      <Modal open={createOpen} title="Create new post" onClose={() => setCreateOpen(false)}>
        <div className="space-y-4">
          {createNotice && (
            <p className="rounded-lg bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
              {createNotice}
            </p>
          )}
          {createImg ? (
            <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-black">
              <img src={createImg} alt="Preview" className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => setCreateImg("")}
                className="absolute right-3 top-3 rounded-full bg-black/75 p-1.5 text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleCreateDrop}
              className="flex h-56 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/25 bg-white/5 text-center transition hover:border-[var(--accent)]"
            >
              <ImagePlus className="h-10 w-10 text-neutral-300" />
              <span className="text-sm font-medium text-white">
                {createUploading
                  ? `Uploading photo... ${createProgress}%`
                  : "Drag photos here or select from computer (up to 15 MB)"}
              </span>
              <span
                className="flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-[#0b0c10]"
                style={{ backgroundColor: "var(--accent)" }}
              >
                <Upload className="h-3.5 w-3.5" />
                Select From Computer
              </span>
              <input
                type="file"
                disabled={createUploading}
                accept="image/jpeg,image/png,image/webp"
                onChange={handleCreateFile}
                className="hidden"
              />
            </label>
          )}

          <textarea
            rows={2}
            value={createCaption}
            onChange={(e) => setCreateCaption(e.target.value)}
            placeholder="Write a caption (optional)..."
            className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
          />

          <div className="grid grid-cols-2 gap-3">
            <input
              value={createLocation}
              onChange={(e) => setCreateLocation(e.target.value)}
              placeholder="Location (optional)"
              className="rounded-xl border border-white/10 bg-black/45 px-3 py-2.5 text-sm text-white outline-none"
            />
            <select
              value={createAlbum}
              onChange={(e) => setCreateAlbum(e.target.value)}
              className="rounded-xl border border-white/10 bg-[#14161d] px-3 py-2.5 text-sm text-white outline-none"
            >
              {userAlbums.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={createUploading || !createImg}
            onClick={handlePublishPost}
            className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10] disabled:opacity-45"
            style={{ backgroundColor: "var(--accent)" }}
          >
            Share Post
          </button>
        </div>
      </Modal>
    </div>
  );
}
