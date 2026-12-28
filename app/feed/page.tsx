"use client";

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import Link from "next/link";
import {
  Bookmark,
  Code2,
  ExternalLink,
  Flag,
  Heart,
  Info,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Play,
  Plus,
  Repeat2,
  Send,
  Trash2,
  Upload,
  User,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AppShell } from "@/shared/components/AppShell";
import { Modal } from "@/shared/components/Modal";
import { uploadClientMedia } from "@/shared/utils/uploadMedia";

interface ReelComment {
  id: string;
  user: string;
  text: string;
  canDelete?: boolean;
}

interface ReelItem {
  id: string;
  ownerId: string;
  authorName: string;
  authorRole: string;
  createdAt: number;
  handle: string;
  avatar: string;
  mediaUrl: string;
  mediaKind: "video" | "image";
  caption: string;
  location: string;
  durationSec: number;
  likes: number;
  liked: boolean;
  saved: boolean;
  reposts: number;
  reposted: boolean;
  isFollowing: boolean;
  isMine: boolean;
  comments: ReelComment[];
}

interface ChatChannel {
  id: string;
  name: string;
  kind: string;
}

export default function ReelsPage() {
  const [reels, setReels] = useState<ReelItem[]>([]);
  const [activeReelId, setActiveReelId] = useState<string | null>(null);
  const [channels, setChannels] = useState<ChatChannel[]>([]);
  const [muted, setMuted] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [commentReelId, setCommentReelId] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [menuReelId, setMenuReelId] = useState<string | null>(null);
  const [shareReel, setShareReel] = useState<ReelItem | null>(null);
  const [reportReel, setReportReel] = useState<ReelItem | null>(null);
  const [reportReason, setReportReason] = useState("Inappropriate content");
  const [embedReel, setEmbedReel] = useState<ReelItem | null>(null);
  const [aboutReel, setAboutReel] = useState<ReelItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaKind, setMediaKind] = useState<"video" | "image">("video");
  const [durationSec, setDurationSec] = useState(15);
  const [caption, setCaption] = useState("");
  const [location, setLocation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [dragActive, setDragActive] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const scrolledInitialRef = useRef(false);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  };

  const loadReels = () => {
    fetch("/api/reels")
      .then((r) => r.json())
      .then((d: { ok: boolean; reels?: ReelItem[] }) => {
        if (d.ok) {
          const list = d.reels ?? [];
          setReels(list);
          if (list.length > 0) {
            setActiveReelId((cur) => cur ?? list[0].id);
          }
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadReels();
    fetch("/api/messages")
      .then((r) => r.json())
      .then((d: { ok: boolean; channels?: ChatChannel[] }) => {
        if (d.ok) setChannels(d.channels ?? []);
      })
      .catch(() => {});

    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Support /feed?reel=<id> deep-link scrolling on initial load
  useEffect(() => {
    if (scrolledInitialRef.current || reels.length === 0) return;
    const requested = new URLSearchParams(window.location.search).get("reel");
    if (requested && reels.some((r) => r.id === requested)) {
      scrolledInitialRef.current = true;
      setActiveReelId(requested);
      window.requestAnimationFrame(() => {
        document.getElementById(`reel-${requested}`)?.scrollIntoView({ behavior: "smooth" });
      });
    } else {
      scrolledInitialRef.current = true;
    }
  }, [reels]);

  // Track which reel is snapped into view so ONLY the active video plays audio/video
  useEffect(() => {
    if (reels.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.55) {
            const id = entry.target.getAttribute("data-reel-id");
            if (id) setActiveReelId(id);
          }
        }
      },
      { threshold: [0.55, 0.75] }
    );

    for (const r of reels) {
      const el = document.getElementById(`reel-${r.id}`);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [reels]);

  useEffect(() => {
    for (const [id, vid] of videoRefs.current.entries()) {
      if (id === activeReelId) {
        vid.play().catch(() => {});
      } else {
        vid.pause();
      }
    }
  }, [activeReelId, reels]);

  const activeCommentReel = reels.find((r) => r.id === commentReelId) ?? null;

  const getReelUrl = (id: string) => {
    if (typeof window === "undefined") return `/feed?reel=${encodeURIComponent(id)}`;
    return `${window.location.origin}/feed?reel=${encodeURIComponent(id)}`;
  };

  const getEmbedUrl = (id: string) => {
    if (typeof window === "undefined") return `/embed/reel/${encodeURIComponent(id)}`;
    return `${window.location.origin}/embed/reel/${encodeURIComponent(id)}`;
  };

  const copyReelLink = (reel: ReelItem) => {
    const url = getReelUrl(reel.id);
    navigator.clipboard?.writeText(url).catch(() => {});
    setMenuReelId(null);
    showToast("Reel link copied!");
  };

  const shareToChannel = async (channelId: string, channelName: string) => {
    if (!shareReel) return;
    await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channelId,
        text: `Shared a reel by ${shareReel.handle}: "${shareReel.caption || "Watch reel"}" — ${getReelUrl(shareReel.id)}`,
      }),
    });
    setShareReel(null);
    showToast(`Shared to ${channelName}`);
  };

  const submitReport = async () => {
    if (!reportReel) return;
    const res = await fetch("/api/reels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "report",
        reelId: reportReel.id,
        reason: reportReason,
      }),
    });
    const d = (await res.json()) as { ok: boolean; message?: string };
    setReportReel(null);
    showToast(d.message ?? "Report submitted.");
  };

  const processReelFile = async (file: File) => {
    setNotice(null);
    setUploading(true);
    setUploadProgress(1);

    const isVideo =
      file.type.startsWith("video/") ||
      /\.(mp4|mov|webm|m4v|mkv|avi|ogv)$/i.test(file.name);

    // Probe video duration in parallel with a short timeout so upload never stalls
    if (isVideo) {
      const checkUrl = URL.createObjectURL(file);
      const vid = document.createElement("video");
      vid.preload = "metadata";
      vid.src = checkUrl;
      const cleanupProbe = () => {
        vid.onloadedmetadata = null;
        vid.onerror = null;
        URL.revokeObjectURL(checkUrl);
      };
      vid.onloadedmetadata = () => {
        const secs = Math.round(vid.duration || 15);
        setDurationSec(Math.min(180, Math.max(1, secs)));
        cleanupProbe();
      };
      vid.onerror = cleanupProbe;
      window.setTimeout(cleanupProbe, 3000);
    }

    const res = await uploadClientMedia(file, {
      allowedKinds: ["video", "image"],
      onProgress: (pct) => setUploadProgress(pct),
    });

    if (res.ok) {
      setMediaUrl(res.url);
      setMediaKind(res.kind);
    } else {
      setNotice(res.message);
    }
    setUploading(false);
    setUploadProgress(0);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await processReelFile(file);
  };

  const handleReelDrop = async (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) await processReelFile(file);
  };

  const publishReel = async () => {
    if (!mediaUrl) {
      setNotice("Select a video or photo first.");
      return;
    }
    const res = await fetch("/api/reels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create",
        mediaUrl,
        mediaKind,
        caption,
        location,
        durationSec,
      }),
    });
    const d = (await res.json()) as { ok: boolean; message?: string };
    if (d.ok) {
      setUploadOpen(false);
      setMediaUrl("");
      setCaption("");
      setLocation("");
      setNotice(null);
      loadReels();
      showToast("Reel published!");
    } else {
      setNotice(d.message ?? "Could not share reel.");
    }
  };

  const toggleAction = async (
    reelId: string,
    action: "like" | "save" | "repost"
  ) => {
    const res = await fetch("/api/reels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, reelId }),
    });
    const d = (await res.json()) as {
      ok: boolean;
      liked?: boolean;
      likes?: number;
      saved?: boolean;
      reposted?: boolean;
      reposts?: number;
    };
    if (d.ok) {
      setReels((prev) =>
        prev.map((r) => {
          if (r.id !== reelId) return r;
          if (action === "like")
            return { ...r, liked: Boolean(d.liked), likes: d.likes ?? r.likes };
          if (action === "save") return { ...r, saved: Boolean(d.saved) };
          return {
            ...r,
            reposted: Boolean(d.reposted),
            reposts: d.reposts ?? r.reposts,
          };
        })
      );
      if (action === "save") showToast(d.saved ? "Saved to your reels" : "Removed from saved");
    }
  };

  const submitComment = async () => {
    if (!commentReelId || !commentDraft.trim()) return;
    const text = commentDraft.trim();
    const res = await fetch("/api/reels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "comment", reelId: commentReelId, comment: text }),
    });
    const d = (await res.json()) as {
      ok: boolean;
      id?: string;
      user?: string;
      text?: string;
      canDelete?: boolean;
    };
    if (d.ok && d.text) {
      setReels((prev) =>
        prev.map((r) =>
          r.id === commentReelId
            ? {
                ...r,
                comments: [
                  ...r.comments,
                  {
                    id: d.id ?? `rc-${Date.now()}`,
                    user: d.user ?? "",
                    text: d.text!,
                    canDelete: d.canDelete ?? true,
                  },
                ],
              }
            : r
        )
      );
      setCommentDraft("");
    }
  };

  const deleteReelComment = async (reelId: string, commentId: string) => {
    const res = await fetch("/api/reels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "deleteComment", commentId }),
    });
    if (res.ok) {
      setReels((prev) =>
        prev.map((r) =>
          r.id === reelId
            ? { ...r, comments: r.comments.filter((c) => c.id !== commentId) }
            : r
        )
      );
    }
  };

  const toggleFollow = async (ownerId: string) => {
    const res = await fetch("/api/follows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId: ownerId }),
    });
    const d = (await res.json()) as { ok: boolean; following?: boolean };
    if (d.ok) {
      setReels((prev) =>
        prev.map((r) =>
          r.ownerId === ownerId ? { ...r, isFollowing: Boolean(d.following) } : r
        )
      );
    }
  };

  const deleteReel = async (reelId: string) => {
    const res = await fetch("/api/reels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", reelId }),
    });
    setMenuReelId(null);
    if (res.ok) {
      videoRefs.current.delete(reelId);
      setReels((prev) => prev.filter((r) => r.id !== reelId));
      showToast("Reel deleted");
    }
  };

  return (
    <AppShell
      fullBleed
      headerRight={
        <button
          type="button"
          onClick={() => {
            setNotice(null);
            setUploadOpen(true);
          }}
          className="flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-[#0b0c10] transition hover:brightness-110"
          style={{ backgroundColor: "var(--accent)" }}
        >
          <Plus className="h-4 w-4 stroke-[2.5]" />
          Upload Reel
        </button>
      }
    >
      {/* True Vertical Scroll-Snap Reels Feed */}
      <div
        className="h-[calc(100vh-74px)] snap-y snap-mandatory overflow-y-auto px-4 pb-10"
        onClick={() => setMenuReelId(null)}
      >
        {reels.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
            <Video className="h-12 w-12 text-neutral-500" />
            <p className="font-serif text-2xl text-neutral-200">No reels yet</p>
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="rounded-full px-5 py-2.5 text-sm font-semibold text-[#0b0c10]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Upload your first reel
            </button>
          </div>
        ) : (
          reels.map((reel) => {
            const isActive = reel.id === activeReelId;
            return (
              <section
                key={reel.id}
                id={`reel-${reel.id}`}
                data-reel-id={reel.id}
                className="flex min-h-[calc(100vh-92px)] snap-center items-center justify-center gap-5 py-4"
              >
                <div className="relative h-[660px] w-full max-w-[385px] overflow-hidden rounded-[26px] border border-white/15 bg-black shadow-2xl">
                  {reel.mediaKind === "video" ? (
                    <video
                      ref={(el) => {
                        if (el) videoRefs.current.set(reel.id, el);
                        else videoRefs.current.delete(reel.id);
                      }}
                      src={reel.mediaUrl}
                      loop
                      muted={muted || !isActive}
                      playsInline
                      preload="metadata"
                      onClick={(e) => {
                        const v = e.currentTarget;
                        if (v.paused) v.play().catch(() => {});
                        else v.pause();
                      }}
                      className="h-full w-full cursor-pointer object-cover"
                    />
                  ) : (
                    <img
                      src={reel.mediaUrl}
                      alt={reel.caption}
                      draggable={false}
                      className="h-full w-full object-cover"
                    />
                  )}

                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/25" />

                  <div className="absolute left-4 right-4 top-4 flex items-center justify-between">
                    <span className="flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 font-mono text-[10px] text-white">
                      <Play className="h-2.5 w-2.5 fill-current text-[var(--accent)]" />
                      {reel.durationSec}s
                    </span>
                    {reel.mediaKind === "video" && (
                      <button
                        type="button"
                        onClick={() => setMuted((m) => !m)}
                        aria-label={muted ? "Unmute" : "Mute"}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white"
                      >
                        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                      </button>
                    )}
                  </div>

                  {/* Uploader Info & Caption */}
                  <div className="absolute bottom-5 left-5 right-5 space-y-2">
                    <div className="flex items-center gap-2.5">
                      <Link href={`/profile?handle=${encodeURIComponent(reel.handle)}`}>
                        <img
                          src={reel.avatar}
                          alt={reel.handle}
                          className="h-8 w-8 rounded-full object-cover ring-1 ring-white/30"
                        />
                      </Link>
                      <Link
                        href={`/profile?handle=${encodeURIComponent(reel.handle)}`}
                        className="text-sm font-semibold text-white hover:underline"
                      >
                        {reel.handle}
                      </Link>
                      {!reel.isMine && (
                        <button
                          type="button"
                          onClick={() => toggleFollow(reel.ownerId)}
                          className="rounded-full border border-white/30 bg-black/40 px-2.5 py-0.5 text-[11px] text-white"
                        >
                          {reel.isFollowing ? "Following" : "Follow"}
                        </button>
                      )}
                    </div>
                    {reel.caption && <p className="text-sm text-neutral-100">{reel.caption}</p>}
                    {reel.location && (
                      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-300">
                        {reel.location}
                      </p>
                    )}
                  </div>
                </div>

                {/* Complete Right Action Column */}
                <div className="relative flex flex-col items-center gap-5 self-end pb-6">
                  <button
                    type="button"
                    onClick={() => toggleAction(reel.id, "like")}
                    aria-label="Like reel"
                    className="flex flex-col items-center gap-1 text-xs text-neutral-200 hover:text-[var(--accent)]"
                  >
                    <Heart
                      className={`h-6 w-6 ${
                        reel.liked ? "fill-[var(--accent)] text-[var(--accent)]" : ""
                      }`}
                    />
                    {reel.likes}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setCommentReelId(reel.id);
                      setCommentDraft("");
                    }}
                    aria-label="Open comments"
                    className="flex flex-col items-center gap-1 text-xs text-neutral-200 hover:text-[var(--accent)]"
                  >
                    <MessageCircle className="h-6 w-6" />
                    {reel.comments.length}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShareReel(reel)}
                    aria-label="Share to"
                    className="flex flex-col items-center gap-1 text-xs text-neutral-200 hover:text-[var(--accent)]"
                  >
                    <Send className="h-6 w-6" />
                    Share
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleAction(reel.id, "repost")}
                    aria-label="Repost reel"
                    className={`flex flex-col items-center gap-1 text-xs ${
                      reel.reposted
                        ? "text-[var(--accent)]"
                        : "text-neutral-200 hover:text-[var(--accent)]"
                    }`}
                  >
                    <Repeat2 className="h-6 w-6" />
                    {reel.reposts}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleAction(reel.id, "save")}
                    aria-label="Save reel"
                    className="flex flex-col items-center gap-1 text-xs text-neutral-200 hover:text-[var(--accent)]"
                  >
                    <Bookmark
                      className={`h-6 w-6 ${
                        reel.saved ? "fill-[var(--accent)] text-[var(--accent)]" : ""
                      }`}
                    />
                    {reel.saved ? "Saved" : "Save"}
                  </button>

                  {/* Three-dot options menu */}
                  <div className="relative" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() =>
                        setMenuReelId((cur) => (cur === reel.id ? null : reel.id))
                      }
                      aria-label="More options"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-neutral-200 hover:bg-white/10"
                    >
                      <MoreHorizontal className="h-6 w-6" />
                    </button>

                    {menuReelId === reel.id && (
                      <div className="glass-panel absolute bottom-10 left-10 z-40 w-56 rounded-2xl p-1.5 shadow-2xl">
                        <button
                          type="button"
                          onClick={() => {
                            setMenuReelId(null);
                            setReportReel(reel);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-red-300 hover:bg-red-500/15"
                        >
                          <Flag className="h-4 w-4" />
                          Report
                        </button>

                        <Link
                          href={`/feed?reel=${encodeURIComponent(reel.id)}`}
                          onClick={() => {
                            setMenuReelId(null);
                            document
                              .getElementById(`reel-${reel.id}`)
                              ?.scrollIntoView({ behavior: "smooth" });
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs text-neutral-200 hover:bg-white/10"
                        >
                          <ExternalLink className="h-4 w-4" />
                          Go to post
                        </Link>

                        <Link
                          href={`/profile?handle=${encodeURIComponent(reel.handle)}`}
                          onClick={() => setMenuReelId(null)}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs text-neutral-200 hover:bg-white/10"
                        >
                          <User className="h-4 w-4" />
                          Go to user ({reel.handle})
                        </Link>

                        <button
                          type="button"
                          onClick={() => {
                            setMenuReelId(null);
                            setShareReel(reel);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-neutral-200 hover:bg-white/10"
                        >
                          <Send className="h-4 w-4" />
                          Share to...
                        </button>

                        <button
                          type="button"
                          onClick={() => copyReelLink(reel)}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-neutral-200 hover:bg-white/10"
                        >
                          <Link2 className="h-4 w-4" />
                          Copy link
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setMenuReelId(null);
                            setEmbedReel(reel);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-neutral-200 hover:bg-white/10"
                        >
                          <Code2 className="h-4 w-4" />
                          Embed
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setMenuReelId(null);
                            setAboutReel(reel);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-neutral-200 hover:bg-white/10"
                        >
                          <Info className="h-4 w-4" />
                          About this account
                        </button>

                        {reel.isMine && (
                          <button
                            type="button"
                            onClick={() => deleteReel(reel.id)}
                            className="mt-1 flex w-full items-center gap-2.5 rounded-xl border-t border-white/10 px-3 py-2 pt-2.5 text-left text-xs text-red-300 hover:bg-red-500/15"
                          >
                            <Trash2 className="h-4 w-4" />
                            Delete reel
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            );
          })
        )}
      </div>

      {/* Comments Modal */}
      <Modal
        open={Boolean(activeCommentReel)}
        title={`Comments (${activeCommentReel?.comments.length ?? 0})`}
        onClose={() => setCommentReelId(null)}
      >
        {activeCommentReel && (
          <div className="space-y-4">
            <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
              {activeCommentReel.comments.length === 0 ? (
                <p className="py-8 text-center text-xs text-neutral-400">
                  No comments yet. Be the first to comment!
                </p>
              ) : (
                activeCommentReel.comments.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <Link
                        href={`/profile?handle=${encodeURIComponent(c.user)}`}
                        onClick={() => setCommentReelId(null)}
                        className="mr-2 font-semibold text-[var(--accent)] hover:underline"
                      >
                        {c.user}
                      </Link>
                      <span className="text-neutral-200">{c.text}</span>
                    </div>
                    {(c.canDelete || activeCommentReel.isMine) && (
                      <button
                        type="button"
                        aria-label="Delete comment"
                        onClick={() => deleteReelComment(activeCommentReel.id, c.id)}
                        className="shrink-0 rounded p-1 text-neutral-500 transition hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center gap-2 border-t border-white/10 pt-3">
              <input
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitComment();
                }}
                placeholder="Write a comment..."
                className="flex-1 rounded-full border border-white/15 bg-black/45 px-4 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={submitComment}
                className="rounded-full px-4 py-2 text-xs font-semibold text-[#0b0c10]"
                style={{ backgroundColor: "var(--accent)" }}
              >
                Post
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Share To Modal */}
      <Modal
        open={Boolean(shareReel)}
        title="Share reel to..."
        onClose={() => setShareReel(null)}
      >
        {shareReel && (
          <div className="space-y-3">
            {channels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => shareToChannel(ch.id, ch.name)}
                className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white hover:border-[var(--accent)]"
              >
                <span>{ch.name}</span>
                <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--accent)]">
                  Send
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                copyReelLink(shareReel);
                setShareReel(null);
              }}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-full border border-white/20 py-2.5 text-xs font-semibold text-white hover:bg-white/10"
            >
              <Link2 className="h-4 w-4" />
              Copy link instead
            </button>
          </div>
        )}
      </Modal>

      {/* Report Reel Modal */}
      <Modal
        open={Boolean(reportReel)}
        title="Report Reel"
        onClose={() => setReportReel(null)}
      >
        {reportReel && (
          <div className="space-y-4">
            <p className="text-xs text-neutral-300">
              Why are you reporting <strong className="text-white">{reportReel.handle}</strong>&apos;s reel?
            </p>
            <div className="space-y-2">
              {[
                "Inappropriate content",
                "Spam or misleading",
                "Harassment or bullying",
                "Copyright violation",
                "Other",
              ].map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => setReportReason(reason)}
                  className={`flex w-full items-center justify-between rounded-xl border px-4 py-2.5 text-sm transition ${
                    reportReason === reason
                      ? "border-[var(--accent)] bg-[var(--accent)]/15 text-white"
                      : "border-white/10 bg-white/5 text-neutral-300 hover:text-white"
                  }`}
                >
                  {reason}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={submitReport}
              className="w-full rounded-full bg-red-500 py-2.5 text-sm font-semibold text-white hover:bg-red-400"
            >
              Submit Report
            </button>
          </div>
        )}
      </Modal>

      {/* Embed Code Modal */}
      <Modal
        open={Boolean(embedReel)}
        title="Embed Reel"
        onClose={() => setEmbedReel(null)}
      >
        {embedReel && (
          <div className="space-y-4">
            <textarea
              readOnly
              rows={3}
              value={`<iframe src="${getEmbedUrl(embedReel.id)}" width="380" height="660" frameborder="0" allowfullscreen></iframe>`}
              className="w-full rounded-xl border border-white/15 bg-black/50 p-3 font-mono text-xs text-neutral-200 outline-none"
            />
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(
                    `<iframe src="${getEmbedUrl(embedReel.id)}" width="380" height="660" frameborder="0" allowfullscreen></iframe>`
                  )
                  .catch(() => {});
                setEmbedReel(null);
                showToast("Embed code copied!");
              }}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Copy embed code
            </button>
          </div>
        )}
      </Modal>

      {/* About This Account Modal */}
      <Modal
        open={Boolean(aboutReel)}
        title="About this account"
        onClose={() => setAboutReel(null)}
      >
        {aboutReel && (
          <div className="space-y-4">
            <div className="flex items-center gap-3.5">
              <img
                src={aboutReel.avatar}
                alt={aboutReel.handle}
                className="h-14 w-14 rounded-full object-cover"
              />
              <div>
                <p className="font-serif text-2xl text-white">{aboutReel.authorName}</p>
                <p className="font-mono text-xs text-[var(--accent)]">{aboutReel.handle}</p>
              </div>
            </div>
            <div className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-4 text-xs text-neutral-300">
              <p>Role: <strong className="text-white">{aboutReel.authorRole}</strong></p>
              <p>Reel length: <strong className="text-white">{aboutReel.durationSec}s</strong></p>
              <p>Location: <strong className="text-white">{aboutReel.location || "Not listed"}</strong></p>
              <p>
                Posted:{" "}
                <strong className="text-white">
                  {new Date(aboutReel.createdAt).toLocaleDateString()}
                </strong>
              </p>
            </div>
            <Link
              href={`/profile?handle=${encodeURIComponent(aboutReel.handle)}`}
              onClick={() => setAboutReel(null)}
              className="block w-full rounded-full py-2.5 text-center text-sm font-semibold text-[#0b0c10]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Visit {aboutReel.handle}&apos;s profile
            </Link>
          </div>
        )}
      </Modal>

      {/* Upload Reel Modal */}
      <Modal
        open={uploadOpen}
        title="Upload Reel"
        onClose={() => setUploadOpen(false)}
      >
        <div className="space-y-4">
          {notice && (
            <p className="rounded-xl bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
              {notice}
            </p>
          )}

          {mediaUrl ? (
            <div className="relative h-64 overflow-hidden rounded-2xl bg-black">
              {mediaKind === "video" ? (
                <video src={mediaUrl} controls playsInline className="h-full w-full object-cover" />
              ) : (
                <img src={mediaUrl} alt="Reel preview" className="h-full w-full object-cover" />
              )}
              <button
                type="button"
                onClick={() => setMediaUrl("")}
                className="absolute right-2.5 top-2.5 rounded-full bg-black/75 p-1.5 text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleReelDrop}
              className={`flex h-52 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-5 text-center transition ${
                dragActive
                  ? "border-[var(--accent)] bg-[var(--accent)]/12"
                  : "border-white/25 bg-white/5 hover:border-[var(--accent)]"
              }`}
            >
              <Video className="h-9 w-9 text-neutral-300" />
              {uploading ? (
                <div className="w-full max-w-xs space-y-2">
                  <p className="font-mono text-xs text-white">
                    Uploading reel... {uploadProgress}%
                  </p>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full transition-all duration-150"
                      style={{
                        width: `${uploadProgress}%`,
                        backgroundColor: "var(--accent)",
                      }}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <span className="text-xs text-neutral-300">
                    Drag &amp; drop a video here, or select from computer
                    <br />
                    <span className="text-neutral-400">
                      MP4 / MOV / WebM up to 200 MB · JPG / PNG / WebP up to 15 MB
                    </span>
                  </span>
                  <span
                    className="flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-[#0b0c10]"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Select Video or Photo
                  </span>
                </>
              )}
              <input
                type="file"
                disabled={uploading}
                accept="video/*,image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          )}

          <input
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            maxLength={180}
            placeholder="Write a caption (optional)..."
            className="w-full rounded-xl border border-white/15 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
          />

          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            maxLength={28}
            placeholder="Location (optional)"
            className="w-full rounded-xl border border-white/15 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
          />

          <button
            type="button"
            disabled={uploading || !mediaUrl}
            onClick={publishReel}
            className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10] disabled:opacity-45"
            style={{ backgroundColor: "var(--accent)" }}
          >
            Share Reel
          </button>
        </div>
      </Modal>

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/15 bg-[#121318]/95 px-4 py-2 font-mono text-xs text-white shadow-xl">
          {toast}
        </div>
      )}
    </AppShell>
  );
}
