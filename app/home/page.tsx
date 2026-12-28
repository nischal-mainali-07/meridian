"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import Link from "next/link";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Heart,
  ImagePlus,
  Link2,
  MessageCircle,
  Play,
  Plus,
  Send,
  Trash2,
  Upload,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AppShell } from "@/shared/components/AppShell";
import { Modal } from "@/shared/components/Modal";
import { formatTimeLeft } from "@/shared/utils/security";
import { uploadClientMedia } from "@/shared/utils/uploadMedia";

interface FeedComment {
  id: string;
  parentId?: string | null;
  user: string;
  avatar?: string | null;
  text: string;
  createdAt?: number;
  likes?: number;
  liked?: boolean;
  canDelete?: boolean;
}

interface FeedPost {
  id: string;
  authorId: string;
  author: string;
  handle: string;
  avatar: string;
  album: string;
  location: string;
  imageUrl: string;
  caption: string;
  createdAt?: number;
  allowComments?: string;
  likes: number;
  liked: boolean;
  saved: boolean;
  isMine?: boolean;
  accentColor: string;
  comments: FeedComment[];
}

interface SuggestedUser {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string;
  followers: number;
  isFollowing: boolean;
}

interface StoryGroup {
  userId: string;
  name: string;
  handle: string;
  avatarUrl: string;
  items: Array<{
    id: string;
    imageUrl: string;
    mediaKind?: "image" | "video";
    caption: string;
    createdAt: number;
    expiresAt: number;
  }>;
}

interface MeUser {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string;
}

interface ChatChannel {
  id: string;
  name: string;
  kind: string;
}

function formatAge(createdAt: number | undefined, nowTs: number | null): string {
  if (!createdAt || !nowTs) return "";
  const diffSec = Math.max(1, Math.floor((nowTs - createdAt) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  return `${Math.floor(diffDay / 7)}w`;
}

export default function HomeFeedPage() {
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [suggested, setSuggested] = useState<SuggestedUser[]>([]);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  const [channels, setChannels] = useState<ChatChannel[]>([]);
  const [me, setMe] = useState<MeUser | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [nowTs, setNowTs] = useState<number | null>(null);

  // Instagram-Style Split-Screen Post & All-Comments Modal state
  const [detailPostId, setDetailPostId] = useState<string | null>(null);
  const [modalCommentDraft, setModalCommentDraft] = useState("");
  const [replyTarget, setReplyTarget] = useState<{
    parentId: string;
    handle: string;
  } | null>(null);
  const [expandedReplies, setExpandedReplies] = useState<Record<string, boolean>>({});
  const modalInputRef = useRef<HTMLInputElement | null>(null);

  // Full-screen Story Viewer state
  const [activeGroupIdx, setActiveGroupIdx] = useState<number | null>(null);
  const [activeItemIdx, setActiveItemIdx] = useState(0);
  const [storyMuted, setStoryMuted] = useState(false);

  // Add Your 24h Story modal state (Photos & Videos!)
  const [addStoryOpen, setAddStoryOpen] = useState(false);
  const [storyMediaUrl, setStoryMediaUrl] = useState("");
  const [storyMediaKind, setStoryMediaKind] = useState<"image" | "video">("image");
  const [storyCaption, setStoryCaption] = useState("");
  const [storyUploading, setStoryUploading] = useState(false);
  const [storyUploadProgress, setStoryUploadProgress] = useState(0);
  const [storyNotice, setStoryNotice] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  const loadStories = useCallback(() => {
    fetch("/api/stories")
      .then((r) => r.json())
      .then((d: { ok: boolean; stories?: StoryGroup[] }) => {
        if (d.ok) setStoryGroups(d.stories ?? []);
      })
      .catch(() => {});
  }, []);

  const loadFeed = useCallback(() => {
    fetch("/api/feed")
      .then((r) => r.json())
      .then((d: { ok: boolean; posts?: FeedPost[] }) => {
        if (d.ok) setPosts(d.posts ?? []);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setNowTs(Date.now());
    const tick = window.setInterval(() => setNowTs(Date.now()), 30_000);
    loadStories();
    loadFeed();

    fetch("/api/follows")
      .then((r) => r.json())
      .then((d: { ok: boolean; users?: SuggestedUser[] }) => {
        if (d.ok) setSuggested(d.users ?? []);
      })
      .catch(() => {});

    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d: { user?: MeUser | null }) => setMe(d.user ?? null))
      .catch(() => {});

    fetch("/api/messages")
      .then((r) => r.json())
      .then((d: { ok: boolean; channels?: ChatChannel[] }) => {
        if (d.ok) setChannels(d.channels ?? []);
      })
      .catch(() => {});

    const onPostCreated = () => loadFeed();
    window.addEventListener("meridian:post-created", onPostCreated);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("meridian:post-created", onPostCreated);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [loadFeed, loadStories]);

  useEffect(() => {
    if (posts.length === 0) return;
    const hash = window.location.hash.replace(/^#/, "");
    if (hash.startsWith("post-")) {
      window.requestAnimationFrame(() => {
        document.getElementById(hash)?.scrollIntoView({ behavior: "smooth" });
      });
    }
  }, [posts.length]);

  const activeGroup = activeGroupIdx !== null ? storyGroups[activeGroupIdx] : null;
  const activeStory = activeGroup?.items[activeItemIdx] ?? null;
  const detailPost = detailPostId ? posts.find((p) => p.id === detailPostId) ?? null : null;

  const goNextStory = useCallback(() => {
    if (activeGroupIdx === null || !activeGroup) return;
    if (activeItemIdx < activeGroup.items.length - 1) {
      setActiveItemIdx((i) => i + 1);
    } else if (activeGroupIdx < storyGroups.length - 1) {
      setActiveGroupIdx((g) => (g ?? 0) + 1);
      setActiveItemIdx(0);
    } else {
      setActiveGroupIdx(null);
    }
  }, [activeGroup, activeGroupIdx, activeItemIdx, storyGroups.length]);

  const goPrevStory = useCallback(() => {
    if (activeGroupIdx === null) return;
    if (activeItemIdx > 0) {
      setActiveItemIdx((i) => i - 1);
    } else if (activeGroupIdx > 0) {
      const prevIdx = activeGroupIdx - 1;
      setActiveGroupIdx(prevIdx);
      setActiveItemIdx(Math.max(0, storyGroups[prevIdx].items.length - 1));
    }
  }, [activeGroupIdx, activeItemIdx, storyGroups]);

  // Auto-advance photo stories after 6s (video stories advance onEnded, capped at 30s) + keyboard controls
  useEffect(() => {
    if (!activeGroup || !activeStory) return;
    const durationMs = activeStory.mediaKind === "video" ? 30_000 : 6_000;
    const timer = window.setTimeout(goNextStory, durationMs);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") goNextStory();
      else if (e.key === "ArrowLeft") goPrevStory();
      else if (e.key === "Escape") setActiveGroupIdx(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [activeGroup, activeStory, goNextStory, goPrevStory]);

  // Close Instagram Comments Lightbox on Escape
  useEffect(() => {
    if (!detailPostId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDetailPostId(null);
        setReplyTarget(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detailPostId]);

  const openPostCommentsModal = (postId: string) => {
    setDetailPostId(postId);
    setModalCommentDraft("");
    setReplyTarget(null);
  };

  const processStoryFile = async (file: File) => {
    setStoryNotice(null);
    setStoryUploading(true);
    setStoryUploadProgress(1);
    const res = await uploadClientMedia(file, {
      allowedKinds: ["image", "video"],
      onProgress: (pct) => setStoryUploadProgress(pct),
    });
    if (res.ok) {
      setStoryMediaUrl(res.url);
      setStoryMediaKind(res.kind);
    } else {
      setStoryNotice(res.message);
    }
    setStoryUploading(false);
    setStoryUploadProgress(0);
  };

  const handleStoryFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await processStoryFile(file);
  };

  const handleStoryDrop = async (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    if (storyUploading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) await processStoryFile(file);
  };

  const publishStory = async () => {
    if (!storyMediaUrl) {
      setStoryNotice("Please select a photo or video from your computer first.");
      return;
    }
    const res = await fetch("/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageUrl: storyMediaUrl,
        mediaKind: storyMediaKind,
        caption: storyCaption,
      }),
    });
    const data = (await res.json()) as { ok: boolean; message?: string };
    if (data.ok) {
      setAddStoryOpen(false);
      setStoryMediaUrl("");
      setStoryMediaKind("image");
      setStoryCaption("");
      setStoryNotice(null);
      loadStories();
      showToast("24h story shared!");
    } else {
      setStoryNotice(data.message ?? "Could not post story.");
    }
  };

  const deleteActiveStory = async () => {
    if (!activeStory) return;
    const res = await fetch(`/api/stories?id=${encodeURIComponent(activeStory.id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setActiveGroupIdx(null);
      loadStories();
      showToast("Story deleted");
    }
  };

  const handleToggleLike = async (postId: string) => {
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "like", postId }),
    });
    const data = (await res.json()) as { ok: boolean; liked?: boolean; likes?: number };
    if (data.ok) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? { ...p, liked: Boolean(data.liked), likes: data.likes ?? p.likes }
            : p
        )
      );
    }
  };

  const handleToggleSave = async (postId: string) => {
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save", postId }),
    });
    const data = (await res.json()) as { ok: boolean; saved?: boolean };
    if (data.ok) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, saved: Boolean(data.saved) } : p
        )
      );
      showToast(data.saved ? "Post saved" : "Removed from saved");
    }
  };

  const handleDeletePost = async (postId: string) => {
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", postId }),
    });
    if (res.ok) {
      if (detailPostId === postId) setDetailPostId(null);
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      showToast("Post deleted");
    }
  };

  const submitPostComment = async (
    postId: string,
    rawText: string,
    parentId?: string | null
  ): Promise<boolean> => {
    const text = rawText.trim();
    if (!text) return false;
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "comment",
        postId,
        comment: text,
        parentId: parentId ?? null,
      }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      message?: string;
      comment?: FeedComment;
    };
    if (data.ok && data.comment) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? { ...p, comments: [...p.comments, data.comment!] }
            : p
        )
      );
      if (parentId) {
        setExpandedReplies((prev) => ({ ...prev, [parentId]: true }));
      }
      return true;
    }
    if (data.message) showToast(data.message);
    return false;
  };

  const handleInlineComment = async (postId: string) => {
    const ok = await submitPostComment(postId, drafts[postId] ?? "");
    if (ok) setDrafts((prev) => ({ ...prev, [postId]: "" }));
  };

  const handleModalComment = async () => {
    if (!detailPost) return;
    const ok = await submitPostComment(
      detailPost.id,
      modalCommentDraft,
      replyTarget?.parentId ?? null
    );
    if (ok) {
      setModalCommentDraft("");
      setReplyTarget(null);
    }
  };

  const handleToggleCommentLike = async (postId: string, commentId: string) => {
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "likeComment", commentId }),
    });
    const data = (await res.json()) as { ok: boolean; liked?: boolean; likes?: number };
    if (data.ok) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: p.comments.map((c) =>
                  c.id === commentId
                    ? { ...c, liked: Boolean(data.liked), likes: data.likes ?? c.likes }
                    : c
                ),
              }
            : p
        )
      );
    }
  };

  const handleDeleteComment = async (postId: string, commentId: string) => {
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "deleteComment", commentId }),
    });
    if (res.ok) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: p.comments.filter(
                  (c) => c.id !== commentId && c.parentId !== commentId
                ),
              }
            : p
        )
      );
    }
  };

  const getPostUrl = (postId: string) => {
    if (typeof window === "undefined") return `/home#post-${encodeURIComponent(postId)}`;
    return `${window.location.origin}/home#post-${encodeURIComponent(postId)}`;
  };

  const sharePostToChannel = async (channelId: string, channelName: string) => {
    if (!sharePost) return;
    await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channelId,
        text: `Shared a post by ${sharePost.handle}: "${sharePost.caption.slice(0, 60)}" — ${getPostUrl(sharePost.id)}`,
      }),
    });
    setSharePost(null);
    showToast(`Shared to ${channelName}`);
  };

  const handleToggleFollow = async (targetUserId: string) => {
    const res = await fetch("/api/follows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      following?: boolean;
      followers?: number;
    };
    if (data.ok) {
      setSuggested((prev) =>
        prev.map((u) =>
          u.id === targetUserId
            ? {
                ...u,
                isFollowing: Boolean(data.following),
                followers: data.followers ?? u.followers,
              }
            : u
        )
      );
    }
  };

  return (
    <AppShell>
      <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[minmax(0,600px)_320px] lg:justify-center">
        <div className="space-y-7">
          {/* REAL 24-Hour Stories Bar (Photos & Videos!) */}
          <div className="highlights-scroll flex items-start gap-5 overflow-x-auto pb-2">
            <button
              type="button"
              onClick={() => {
                setStoryNotice(null);
                setAddStoryOpen(true);
              }}
              className="group flex shrink-0 flex-col items-center gap-1.5"
            >
              <span className="relative flex h-[68px] w-[68px] items-center justify-center overflow-hidden rounded-full border border-dashed border-white/30 bg-white/6 transition group-hover:border-[var(--accent)]">
                {me?.avatarUrl ? (
                  <img
                    src={me.avatarUrl}
                    alt="Your story"
                    className="h-full w-full object-cover opacity-75"
                  />
                ) : (
                  <Plus className="h-6 w-6 text-white" />
                )}
                <span
                  className="absolute bottom-0.5 right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#0b0c10] text-[#0b0c10]"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Plus className="h-3 w-3 stroke-[3]" />
                </span>
              </span>
              <span className="max-w-[70px] truncate text-[11px] text-neutral-300">
                Your story
              </span>
            </button>

            {storyGroups.map((group, gIdx) => (
              <button
                key={group.userId}
                type="button"
                onClick={() => {
                  setNowTs(Date.now());
                  setActiveGroupIdx(gIdx);
                  setActiveItemIdx(0);
                }}
                className="group flex shrink-0 flex-col items-center gap-1.5"
              >
                <span
                  className="h-[68px] w-[68px] overflow-hidden rounded-full p-[2.5px] transition group-hover:scale-105"
                  style={{
                    background: `linear-gradient(135deg, var(--accent), rgba(255,255,255,0.28))`,
                  }}
                >
                  <img
                    src={group.avatarUrl}
                    alt={group.handle}
                    className="h-full w-full rounded-full border-2 border-[#0b0c10] object-cover"
                  />
                </span>
                <span className="max-w-[72px] truncate text-[11px] text-neutral-200">
                  {group.userId === me?.id ? "You" : group.handle.replace("@", "")}
                </span>
              </button>
            ))}
          </div>

          {/* Live Feed Posts from SQLite */}
          <div className="space-y-8">
            {posts.map((post) => {
              const topComments = post.comments.filter((c) => !c.parentId);
              const previewComments = topComments.slice(-2);

              return (
                <article
                  key={post.id}
                  id={`post-${post.id}`}
                  className="glass-panel overflow-hidden rounded-2xl"
                >
                  <div className="flex items-center justify-between px-4 py-3.5">
                    <Link
                      href={`/profile?handle=${encodeURIComponent(post.handle)}`}
                      className="flex items-center gap-3"
                    >
                      <img
                        src={post.avatar}
                        alt={post.author}
                        className="h-9 w-9 rounded-full object-cover"
                      />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-medium text-white">{post.handle}</p>
                          {post.createdAt && nowTs && (
                            <span className="text-xs text-neutral-500">
                              · {formatAge(post.createdAt, nowTs)}
                            </span>
                          )}
                        </div>
                        {post.location && (
                          <p className="text-[11px] text-neutral-400">{post.location}</p>
                        )}
                      </div>
                    </Link>
                    <div className="flex items-center gap-3">
                      <span
                        className="font-mono text-[10px] uppercase tracking-wider"
                        style={{ color: post.accentColor }}
                      >
                        {post.album}
                      </span>
                      {post.isMine && (
                        <button
                          type="button"
                          aria-label="Delete post"
                          title="Delete post"
                          onClick={() => handleDeletePost(post.id)}
                          className="rounded-full p-1 text-neutral-400 transition hover:bg-red-500/15 hover:text-red-300"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    onClick={() => openPostCommentsModal(post.id)}
                    className="aspect-[4/3] w-full cursor-pointer overflow-hidden bg-black"
                  >
                    <img
                      src={post.imageUrl}
                      alt={post.caption}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  </div>

                  <div className="space-y-2.5 px-4 py-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <button
                          type="button"
                          onClick={() => handleToggleLike(post.id)}
                          className={`flex items-center gap-1.5 text-sm ${
                            post.liked ? "text-[var(--accent)]" : "text-neutral-200"
                          }`}
                        >
                          <Heart className={`h-5 w-5 ${post.liked ? "fill-current" : ""}`} />
                          {post.likes}
                        </button>
                        <button
                          type="button"
                          onClick={() => openPostCommentsModal(post.id)}
                          aria-label="View all comments"
                          className="flex items-center gap-1.5 text-sm text-neutral-200 transition hover:text-[var(--accent)]"
                        >
                          <MessageCircle className="h-5 w-5" />
                          {post.comments.length}
                        </button>
                        <button
                          type="button"
                          aria-label="Share post"
                          onClick={() => setSharePost(post)}
                          className="text-neutral-300 transition hover:text-white"
                        >
                          <Send className="h-4 w-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleSave(post.id)}
                        className={post.saved ? "text-[var(--accent)]" : "text-neutral-300"}
                      >
                        <Bookmark className={`h-5 w-5 ${post.saved ? "fill-current" : ""}`} />
                      </button>
                    </div>

                    {post.caption && (
                      <p className="text-sm text-neutral-200">
                        <Link
                          href={`/profile?handle=${encodeURIComponent(post.handle)}`}
                          className="mr-1.5 font-semibold text-white hover:underline"
                        >
                          {post.handle}
                        </Link>
                        {post.caption}
                      </p>
                    )}

                    {/* Instagram-style "View all X comments" trigger */}
                    {post.comments.length > 0 && (
                      <button
                        type="button"
                        onClick={() => openPostCommentsModal(post.id)}
                        className="block text-xs text-neutral-400 transition hover:text-neutral-200"
                      >
                        View all {post.comments.length} comment
                        {post.comments.length === 1 ? "" : "s"}
                      </button>
                    )}

                    {previewComments.length > 0 && (
                      <ul className="space-y-1 text-xs text-neutral-300">
                        {previewComments.map((c) => (
                          <li key={c.id} className="flex items-center justify-between gap-2">
                            <span className="truncate">
                              <Link
                                href={`/profile?handle=${encodeURIComponent(c.user)}`}
                                className="mr-1.5 font-semibold text-white hover:underline"
                              >
                                {c.user}
                              </Link>
                              {c.text}
                            </span>
                            <button
                              type="button"
                              aria-label="Like comment"
                              onClick={() => handleToggleCommentLike(post.id, c.id)}
                              className="shrink-0 text-neutral-400 hover:text-[var(--accent)]"
                            >
                              <Heart
                                className={`h-3 w-3 ${
                                  c.liked ? "fill-[var(--accent)] text-[var(--accent)]" : ""
                                }`}
                              />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}

                    {post.allowComments === "none" && !post.isMine ? (
                      <p className="border-t border-white/10 pt-3 text-xs text-neutral-500">
                        Comments are turned off for this post.
                      </p>
                    ) : (
                      <div className="flex items-center gap-2 border-t border-white/10 pt-3">
                        <input
                          value={drafts[post.id] ?? ""}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleInlineComment(post.id);
                          }}
                          placeholder="Add a comment..."
                          className="flex-1 bg-transparent text-xs text-white outline-none placeholder:text-neutral-500"
                        />
                        <button
                          type="button"
                          onClick={() => handleInlineComment(post.id)}
                          className="text-xs font-semibold text-[var(--accent)]"
                        >
                          Post
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        {/* Right Sidebar */}
        <aside className="hidden space-y-6 pt-2 lg:block">
          {me && (
            <div className="flex items-center justify-between gap-3">
              <Link href="/profile" className="flex items-center gap-3">
                <img
                  src={me.avatarUrl}
                  alt={me.name}
                  className="h-11 w-11 rounded-full object-cover"
                />
                <div>
                  <p className="text-sm font-semibold text-white">{me.handle}</p>
                  <p className="text-xs text-neutral-400">{me.name}</p>
                </div>
              </Link>
              <Link href="/login" className="text-xs font-semibold text-[var(--accent)] hover:underline">
                Switch
              </Link>
            </div>
          )}

          <div>
            <div className="mb-3 flex items-center justify-between text-xs">
              <span className="font-semibold text-neutral-400">People on Meridian</span>
              <Link href="/explore" className="text-white hover:underline">
                See all
              </Link>
            </div>
            <div className="space-y-3.5">
              {suggested.map((u) => (
                <div key={u.id} className="flex items-center justify-between gap-2">
                  <Link
                    href={`/profile?handle=${encodeURIComponent(u.handle)}`}
                    className="flex min-w-0 items-center gap-2.5"
                  >
                    <img
                      src={u.avatarUrl}
                      alt={u.name}
                      className="h-9 w-9 rounded-full object-cover"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">{u.handle}</p>
                      <p className="truncate text-[11px] text-neutral-400">
                        {u.followers} follower{u.followers === 1 ? "" : "s"}
                      </p>
                    </div>
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleToggleFollow(u.id)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      u.isFollowing
                        ? "border border-white/15 bg-white/10 text-white"
                        : "text-[var(--accent)] hover:bg-[var(--accent)]/15"
                    }`}
                  >
                    {u.isFollowing ? "Following" : "Follow"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {/* INSTAGRAM-STYLE SPLIT-SCREEN POST & ALL-COMMENTS MODAL */}
      {detailPost && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => {
            setDetailPostId(null);
            setReplyTarget(null);
          }}
        >
          <button
            type="button"
            onClick={() => {
              setDetailPostId(null);
              setReplyTarget(null);
            }}
            aria-label="Close post view"
            className="fixed right-5 top-5 z-50 rounded-full bg-white/10 p-2 text-white transition hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>

          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Comments on ${detailPost.handle}'s post`}
            onClick={(e) => e.stopPropagation()}
            className="grid h-[min(86vh,760px)] w-full max-w-5xl overflow-hidden rounded-2xl border border-white/15 bg-[#0e1015] shadow-2xl lg:grid-cols-[1.18fr_420px]"
          >
            {/* Left Media Pane */}
            <div className="hidden items-center justify-center bg-black lg:flex">
              <img
                src={detailPost.imageUrl}
                alt={detailPost.caption}
                className="max-h-[86vh] w-full object-contain"
              />
            </div>

            {/* Right Instagram Thread Pane */}
            <div className="flex h-full min-h-0 flex-col border-l border-white/10">
              {/* Author Header */}
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
                <Link
                  href={`/profile?handle=${encodeURIComponent(detailPost.handle)}`}
                  onClick={() => setDetailPostId(null)}
                  className="flex items-center gap-3"
                >
                  <img
                    src={detailPost.avatar}
                    alt={detailPost.author}
                    className="h-8 w-8 rounded-full object-cover ring-1 ring-white/20"
                  />
                  <div>
                    <p className="text-xs font-semibold text-white">{detailPost.handle}</p>
                    <p className="text-[11px] text-neutral-400">{detailPost.location}</p>
                  </div>
                </Link>
                {detailPost.isMine && (
                  <button
                    type="button"
                    onClick={() => handleDeletePost(detailPost.id)}
                    className="rounded-full p-1.5 text-neutral-400 transition hover:bg-red-500/15 hover:text-red-300"
                    title="Delete post"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              {/* Scrollable Caption + Comments + Nested Replies */}
              <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
                {/* Author Caption Row */}
                <div className="flex items-start gap-3">
                  <Link
                    href={`/profile?handle=${encodeURIComponent(detailPost.handle)}`}
                    onClick={() => setDetailPostId(null)}
                    className="shrink-0"
                  >
                    <img
                      src={detailPost.avatar}
                      alt={detailPost.handle}
                      className="h-8 w-8 rounded-full object-cover"
                    />
                  </Link>
                  <div className="min-w-0 flex-1 text-xs leading-relaxed">
                    <p className="text-neutral-100">
                      <Link
                        href={`/profile?handle=${encodeURIComponent(detailPost.handle)}`}
                        onClick={() => setDetailPostId(null)}
                        className="mr-1.5 font-semibold text-white hover:underline"
                      >
                        {detailPost.handle}
                      </Link>
                      {detailPost.caption}
                    </p>
                    {detailPost.createdAt && nowTs && (
                      <p className="mt-1 text-[11px] text-neutral-500">
                        {formatAge(detailPost.createdAt, nowTs)}
                      </p>
                    )}
                  </div>
                </div>

                {/* All Top-Level Comments + Collapsible Replies */}
                {detailPost.comments.filter((c) => !c.parentId).length === 0 ? (
                  <div className="py-12 text-center">
                    <p className="font-serif text-xl text-white">No comments yet.</p>
                    <p className="mt-1 text-xs text-neutral-400">Start the conversation.</p>
                  </div>
                ) : (
                  detailPost.comments
                    .filter((c) => !c.parentId)
                    .map((comment) => {
                      const replies = detailPost.comments.filter(
                        (r) => r.parentId === comment.id
                      );
                      const isExpanded = Boolean(expandedReplies[comment.id]);

                      return (
                        <div key={comment.id} className="space-y-2.5">
                          <div className="group flex items-start justify-between gap-2.5">
                            <div className="flex min-w-0 flex-1 items-start gap-3">
                              <Link
                                href={`/profile?handle=${encodeURIComponent(comment.user)}`}
                                onClick={() => setDetailPostId(null)}
                                className="shrink-0"
                              >
                                {comment.avatar ? (
                                  <img
                                    src={comment.avatar}
                                    alt={comment.user}
                                    className="h-8 w-8 rounded-full object-cover"
                                  />
                                ) : (
                                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 font-mono text-[10px] text-white">
                                    {comment.user.replace("@", "").slice(0, 2).toUpperCase()}
                                  </span>
                                )}
                              </Link>

                              <div className="min-w-0 flex-1 text-xs">
                                <p className="leading-relaxed text-neutral-200">
                                  <Link
                                    href={`/profile?handle=${encodeURIComponent(comment.user)}`}
                                    onClick={() => setDetailPostId(null)}
                                    className="mr-1.5 font-semibold text-white hover:underline"
                                  >
                                    {comment.user}
                                  </Link>
                                  {comment.text}
                                </p>

                                <div className="mt-1 flex items-center gap-3 text-[11px] text-neutral-400">
                                  <span>{formatAge(comment.createdAt, nowTs) || "now"}</span>
                                  {(comment.likes ?? 0) > 0 && (
                                    <span className="font-semibold">
                                      {comment.likes} like{comment.likes === 1 ? "" : "s"}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReplyTarget({
                                        parentId: comment.id,
                                        handle: comment.user,
                                      });
                                      modalInputRef.current?.focus();
                                    }}
                                    className="font-semibold hover:text-white"
                                  >
                                    Reply
                                  </button>
                                  {(comment.canDelete || detailPost.isMine) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDeleteComment(detailPost.id, comment.id)
                                      }
                                      className="opacity-0 transition hover:text-red-300 group-hover:opacity-100"
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              aria-label="Like comment"
                              onClick={() =>
                                handleToggleCommentLike(detailPost.id, comment.id)
                              }
                              className="mt-1 shrink-0 text-neutral-400 transition hover:text-[var(--accent)]"
                            >
                              <Heart
                                className={`h-3.5 w-3.5 ${
                                  comment.liked
                                    ? "fill-[var(--accent)] text-[var(--accent)]"
                                    : ""
                                }`}
                              />
                            </button>
                          </div>

                          {/* Instagram "—— View replies (N)" Thread */}
                          {replies.length > 0 && (
                            <div className="pl-11 space-y-2.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedReplies((prev) => ({
                                    ...prev,
                                    [comment.id]: !isExpanded,
                                  }))
                                }
                                className="flex items-center gap-2.5 text-[11px] font-semibold text-neutral-400 hover:text-neutral-200"
                              >
                                <span className="h-px w-6 bg-white/25" />
                                {isExpanded
                                  ? "Hide replies"
                                  : `View replies (${replies.length})`}
                              </button>

                              {isExpanded &&
                                replies.map((reply) => (
                                  <div
                                    key={reply.id}
                                    className="group flex items-start justify-between gap-2"
                                  >
                                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                      <Link
                                        href={`/profile?handle=${encodeURIComponent(reply.user)}`}
                                        onClick={() => setDetailPostId(null)}
                                        className="shrink-0"
                                      >
                                        {reply.avatar ? (
                                          <img
                                            src={reply.avatar}
                                            alt={reply.user}
                                            className="h-6 w-6 rounded-full object-cover"
                                          />
                                        ) : (
                                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 font-mono text-[9px] text-white">
                                            {reply.user.replace("@", "").slice(0, 2).toUpperCase()}
                                          </span>
                                        )}
                                      </Link>
                                      <div className="min-w-0 flex-1 text-xs">
                                        <p className="leading-relaxed text-neutral-200">
                                          <Link
                                            href={`/profile?handle=${encodeURIComponent(reply.user)}`}
                                            onClick={() => setDetailPostId(null)}
                                            className="mr-1.5 font-semibold text-white hover:underline"
                                          >
                                            {reply.user}
                                          </Link>
                                          {reply.text}
                                        </p>
                                        <div className="mt-1 flex items-center gap-3 text-[11px] text-neutral-400">
                                          <span>
                                            {formatAge(reply.createdAt, nowTs) || "now"}
                                          </span>
                                          {(reply.likes ?? 0) > 0 && (
                                            <span className="font-semibold">
                                              {reply.likes} like{reply.likes === 1 ? "" : "s"}
                                            </span>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setReplyTarget({
                                                parentId: comment.id,
                                                handle: reply.user,
                                              });
                                              modalInputRef.current?.focus();
                                            }}
                                            className="font-semibold hover:text-white"
                                          >
                                            Reply
                                          </button>
                                          {(reply.canDelete || detailPost.isMine) && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleDeleteComment(detailPost.id, reply.id)
                                              }
                                              className="opacity-0 transition hover:text-red-300 group-hover:opacity-100"
                                            >
                                              Delete
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      aria-label="Like reply"
                                      onClick={() =>
                                        handleToggleCommentLike(detailPost.id, reply.id)
                                      }
                                      className="mt-1 shrink-0 text-neutral-400 hover:text-[var(--accent)]"
                                    >
                                      <Heart
                                        className={`h-3 w-3 ${
                                          reply.liked
                                            ? "fill-[var(--accent)] text-[var(--accent)]"
                                            : ""
                                        }`}
                                      />
                                    </button>
                                  </div>
                                ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                )}
              </div>

              {/* Sticky Footer: Actions + Likes + Reply Bar + Add Comment */}
              <div className="border-t border-white/10 bg-[#0b0d12]">
                <div className="space-y-1.5 px-4 py-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => handleToggleLike(detailPost.id)}
                        className={
                          detailPost.liked ? "text-[var(--accent)]" : "text-neutral-200 hover:text-white"
                        }
                      >
                        <Heart
                          className={`h-5 w-5 ${detailPost.liked ? "fill-current" : ""}`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => modalInputRef.current?.focus()}
                        className="text-neutral-200 hover:text-white"
                      >
                        <MessageCircle className="h-5 w-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSharePost(detailPost)}
                        className="text-neutral-200 hover:text-white"
                      >
                        <Send className="h-5 w-5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleSave(detailPost.id)}
                      className={
                        detailPost.saved ? "text-[var(--accent)]" : "text-neutral-200 hover:text-white"
                      }
                    >
                      <Bookmark
                        className={`h-5 w-5 ${detailPost.saved ? "fill-current" : ""}`}
                      />
                    </button>
                  </div>
                  <p className="text-xs font-semibold text-white">
                    {detailPost.likes} like{detailPost.likes === 1 ? "" : "s"}
                  </p>
                </div>

                {replyTarget && (
                  <div className="flex items-center justify-between border-t border-white/10 bg-white/[0.04] px-4 py-1.5 text-[11px] text-neutral-300">
                    <span>
                      Replying to <strong className="text-white">{replyTarget.handle}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setReplyTarget(null)}
                      className="text-neutral-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {detailPost.allowComments === "none" && !detailPost.isMine ? (
                  <p className="border-t border-white/10 px-4 py-3 text-xs text-neutral-500">
                    Comments are turned off for this post.
                  </p>
                ) : (
                  <div className="flex items-center gap-2 border-t border-white/10 px-4 py-3">
                    <input
                      ref={modalInputRef}
                      value={modalCommentDraft}
                      onChange={(e) => setModalCommentDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleModalComment();
                      }}
                      placeholder={
                        replyTarget
                          ? `Reply to ${replyTarget.handle}...`
                          : "Add a comment..."
                      }
                      className="flex-1 bg-transparent text-xs text-white outline-none placeholder:text-neutral-500"
                    />
                    <button
                      type="button"
                      disabled={!modalCommentDraft.trim()}
                      onClick={handleModalComment}
                      className="text-xs font-semibold text-[var(--accent)] disabled:opacity-40"
                    >
                      Post
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SHARE POST MODAL */}
      <Modal
        open={Boolean(sharePost)}
        title="Share post to..."
        onClose={() => setSharePost(null)}
      >
        {sharePost && (
          <div className="space-y-3">
            {channels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => sharePostToChannel(ch.id, ch.name)}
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
                navigator.clipboard?.writeText(getPostUrl(sharePost.id)).catch(() => {});
                setSharePost(null);
                showToast("Post link copied!");
              }}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-full border border-white/20 py-2.5 text-xs font-semibold text-white hover:bg-white/10"
            >
              <Link2 className="h-4 w-4" />
              Copy link instead
            </button>
          </div>
        )}
      </Modal>

      {/* FULL-SCREEN INTERACTIVE STORY VIEWER (PHOTOS & VIDEOS!) */}
      {activeGroup && activeStory && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          onClick={() => setActiveGroupIdx(null)}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrevStory();
            }}
            aria-label="Previous story"
            className="mr-4 hidden h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 md:flex"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div
            className="relative h-[660px] w-full max-w-[390px] overflow-hidden rounded-[26px] border border-white/20 bg-black shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Progress segments */}
            <div className="absolute left-3 right-3 top-3 z-20 flex gap-1">
              {activeGroup.items.map((it, idx) => (
                <span key={it.id} className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/30">
                  <span
                    className="block h-full bg-white transition-all"
                    style={{ width: idx <= activeItemIdx ? "100%" : "0%" }}
                  />
                </span>
              ))}
            </div>

            {/* Header */}
            <div className="absolute left-4 right-4 top-6 z-20 flex items-center justify-between">
              <Link
                href={`/profile?handle=${encodeURIComponent(activeGroup.handle)}`}
                onClick={() => setActiveGroupIdx(null)}
                className="flex items-center gap-2.5"
              >
                <img
                  src={activeGroup.avatarUrl}
                  alt={activeGroup.handle}
                  className="h-8 w-8 rounded-full object-cover ring-1 ring-white/40"
                />
                <div>
                  <p className="text-xs font-semibold text-white">{activeGroup.handle}</p>
                  <p className="font-mono text-[9px] text-neutral-300">
                    {nowTs !== null ? formatTimeLeft(activeStory.expiresAt, nowTs) : "24h"}
                  </p>
                </div>
              </Link>
              <div className="flex items-center gap-1.5">
                {activeStory.mediaKind === "video" && (
                  <button
                    type="button"
                    onClick={() => setStoryMuted((m) => !m)}
                    aria-label={storyMuted ? "Unmute story" : "Mute story"}
                    className="rounded-full bg-black/50 p-1.5 text-white"
                  >
                    {storyMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>
                )}
                {activeGroup.userId === me?.id && (
                  <button
                    type="button"
                    aria-label="Delete story"
                    title="Delete story"
                    onClick={deleteActiveStory}
                    className="rounded-full bg-black/50 p-1.5 text-neutral-200 transition hover:text-red-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveGroupIdx(null)}
                  className="rounded-full bg-black/50 p-1.5 text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {activeStory.mediaKind === "video" ? (
              <video
                key={activeStory.id}
                src={activeStory.imageUrl}
                autoPlay
                muted={storyMuted}
                playsInline
                onEnded={goNextStory}
                className="h-full w-full object-cover"
              />
            ) : (
              <img
                src={activeStory.imageUrl}
                alt={activeStory.caption}
                className="h-full w-full object-cover"
              />
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/50" />

            {activeStory.caption && (
              <p className="absolute bottom-6 left-5 right-5 z-20 text-sm text-white">
                {activeStory.caption}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNextStory();
            }}
            aria-label="Next story"
            className="ml-4 hidden h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 md:flex"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* POST YOUR 24H STORY MODAL (DIRECT PHOTO OR VIDEO FILE UPLOAD!) */}
      <Modal
        open={addStoryOpen}
        title="Add to your 24h Story"
        onClose={() => setAddStoryOpen(false)}
      >
        <div className="space-y-4">
          {storyNotice && (
            <p className="rounded-lg bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
              {storyNotice}
            </p>
          )}
          {storyMediaUrl ? (
            <div className="relative aspect-[3/4] max-h-72 overflow-hidden rounded-2xl bg-black">
              {storyMediaKind === "video" ? (
                <video
                  src={storyMediaUrl}
                  controls
                  playsInline
                  className="h-full w-full object-cover"
                />
              ) : (
                <img
                  src={storyMediaUrl}
                  alt="Story preview"
                  className="h-full w-full object-cover"
                />
              )}
              <button
                type="button"
                onClick={() => setStoryMediaUrl("")}
                className="absolute right-2.5 top-2.5 rounded-full bg-black/75 p-1.5 text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleStoryDrop}
              className="flex h-48 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/25 bg-white/5 p-4 text-center transition hover:border-[var(--accent)]"
            >
              <div className="flex items-center gap-2 text-neutral-300">
                <ImagePlus className="h-9 w-9" />
                <Video className="h-9 w-9" />
              </div>
              {storyUploading ? (
                <div className="w-full max-w-xs space-y-2">
                  <p className="font-mono text-xs text-white">
                    Uploading story... {storyUploadProgress}%
                  </p>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full transition-all duration-150"
                      style={{
                        width: `${storyUploadProgress}%`,
                        backgroundColor: "var(--accent)",
                      }}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <span className="text-xs text-neutral-300">
                    Drag &amp; drop or upload a Photo (up to 15 MB) or Video (up to 200 MB)
                  </span>
                  <span
                    className="flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-[#0b0c10]"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Select Photo or Video
                  </span>
                </>
              )}
              <input
                type="file"
                disabled={storyUploading}
                accept="image/jpeg,image/png,image/webp,video/*"
                onChange={handleStoryFile}
                className="hidden"
              />
            </label>
          )}
          <input
            value={storyCaption}
            onChange={(e) => setStoryCaption(e.target.value)}
            maxLength={140}
            placeholder="Add a caption (optional · expires in 24h)..."
            className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            disabled={storyUploading || !storyMediaUrl}
            onClick={publishStory}
            className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10] disabled:opacity-45"
            style={{ backgroundColor: "var(--accent)" }}
          >
            {storyMediaKind === "video" ? (
              <span className="inline-flex items-center gap-1.5">
                <Play className="h-3.5 w-3.5 fill-current" />
                Share Video Story
              </span>
            ) : (
              "Share to Story"
            )}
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
