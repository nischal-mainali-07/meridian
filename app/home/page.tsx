"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Heart,
  ImagePlus,
  Link2,
  MessageCircle,
  Plus,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { AppShell } from "@/shared/components/AppShell";
import { Modal } from "@/shared/components/Modal";
import { formatTimeLeft } from "@/shared/utils/security";

interface FeedComment {
  id: string;
  user: string;
  text: string;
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

  // Full-screen Story Viewer state
  const [activeGroupIdx, setActiveGroupIdx] = useState<number | null>(null);
  const [activeItemIdx, setActiveItemIdx] = useState(0);

  // Add Your Story modal state
  const [addStoryOpen, setAddStoryOpen] = useState(false);
  const [storyImg, setStoryImg] = useState("");
  const [storyCaption, setStoryCaption] = useState("");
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
      window.removeEventListener("meridian:post-created", onPostCreated);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [loadFeed, loadStories]);

  // Support #post-<id> hash deep-link from notifications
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

  // Auto-advance active story slide every 6 seconds + keyboard navigation
  useEffect(() => {
    if (!activeGroup || !activeStory) return;
    const timer = window.setTimeout(goNextStory, 6000);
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

  const handleStoryFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setStoryNotice("Photos must be 10 MB or smaller.");
      e.target.value = "";
      return;
    }
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/media/upload", { method: "POST", body: form });
    const data = (await res.json()) as { ok: boolean; url?: string; message?: string };
    if (data.ok && data.url) setStoryImg(data.url);
    else setStoryNotice(data.message ?? "Upload failed.");
    e.target.value = "";
  };

  const publishStory = async () => {
    if (!storyImg) {
      setStoryNotice("Please upload a photo for your story.");
      return;
    }
    const res = await fetch("/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageUrl: storyImg, caption: storyCaption }),
    });
    const data = (await res.json()) as { ok: boolean; message?: string };
    if (data.ok) {
      setAddStoryOpen(false);
      setStoryImg("");
      setStoryCaption("");
      setStoryNotice(null);
      loadStories();
      showToast("Story posted!");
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
      showToast(data.saved ? "Post bookmarked" : "Removed bookmark");
    }
  };

  const handleDeletePost = async (postId: string) => {
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", postId }),
    });
    if (res.ok) {
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      showToast("Post deleted");
    }
  };

  const handleComment = async (postId: string) => {
    const text = (drafts[postId] ?? "").trim();
    if (!text) return;
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "comment", postId, comment: text }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      id?: string;
      user?: string;
      text?: string;
      canDelete?: boolean;
    };
    if (data.ok && data.text) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: [
                  ...p.comments,
                  {
                    id: data.id ?? `c-${Date.now()}`,
                    user: data.user ?? "",
                    text: data.text!,
                    canDelete: data.canDelete ?? true,
                  },
                ],
              }
            : p
        )
      );
      setDrafts((prev) => ({ ...prev, [postId]: "" }));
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
            ? { ...p, comments: p.comments.filter((c) => c.id !== commentId) }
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
          {/* REAL 24-Hour Stories Bar (one ring per creator + Add Your Story) */}
          <div className="highlights-scroll flex items-start gap-5 overflow-x-auto pb-2">
            {/* Your Story trigger */}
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

            {/* Creator Story Rings */}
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
            {posts.map((post) => (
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
                      <p className="text-sm font-medium text-white">{post.handle}</p>
                      <p className="text-[11px] text-neutral-400">{post.location}</p>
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

                <div className="aspect-[4/3] w-full overflow-hidden bg-black">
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
                      <span className="flex items-center gap-1.5 text-sm text-neutral-200">
                        <MessageCircle className="h-5 w-5" />
                        {post.comments.length}
                      </span>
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

                  <p className="text-sm text-neutral-200">
                    <Link
                      href={`/profile?handle=${encodeURIComponent(post.handle)}`}
                      className="mr-1.5 font-semibold text-white hover:underline"
                    >
                      {post.handle}
                    </Link>
                    {post.caption}
                  </p>

                  {post.comments.length > 0 && (
                    <ul className="space-y-1 text-xs text-neutral-300">
                      {post.comments.map((c) => (
                        <li key={c.id} className="group flex items-center justify-between gap-2">
                          <span>
                            <Link
                              href={`/profile?handle=${encodeURIComponent(c.user)}`}
                              className="mr-1.5 font-semibold text-white hover:underline"
                            >
                              {c.user}
                            </Link>
                            {c.text}
                          </span>
                          {(c.canDelete || post.isMine) && (
                            <button
                              type="button"
                              aria-label="Delete comment"
                              onClick={() => handleDeleteComment(post.id, c.id)}
                              className="opacity-60 transition hover:text-red-300 group-hover:opacity-100"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="flex items-center gap-2 border-t border-white/10 pt-3">
                    <input
                      value={drafts[post.id] ?? ""}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleComment(post.id);
                      }}
                      placeholder="Add a comment..."
                      className="flex-1 bg-transparent text-xs text-white outline-none placeholder:text-neutral-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleComment(post.id)}
                      className="text-xs font-semibold text-[var(--accent)]"
                    >
                      Post
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>

        {/* Right Sidebar: Real Logged-In User + Real Suggested Creators from SQLite */}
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

      {/* FULL-SCREEN INTERACTIVE STORY VIEWER */}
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

            <img
              src={activeStory.imageUrl}
              alt={activeStory.caption}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/50" />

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

      {/* POST YOUR 24H STORY MODAL */}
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
          {storyImg ? (
            <div className="relative aspect-[3/4] max-h-72 overflow-hidden rounded-2xl bg-black">
              <img src={storyImg} alt="Story preview" className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => setStoryImg("")}
                className="absolute right-2.5 top-2.5 rounded-full bg-black/75 p-1.5 text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <label className="flex h-48 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/25 bg-white/5 text-center hover:border-[var(--accent)]">
              <ImagePlus className="h-9 w-9 text-neutral-300" />
              <span
                className="flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-[#0b0c10]"
                style={{ backgroundColor: "var(--accent)" }}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Story Photo
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleStoryFile}
                className="hidden"
              />
            </label>
          )}
          <input
            value={storyCaption}
            onChange={(e) => setStoryCaption(e.target.value)}
            maxLength={140}
            placeholder="Add a caption (expires automatically in 24h)..."
            className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            onClick={publishStory}
            className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
            style={{ backgroundColor: "var(--accent)" }}
          >
            Share to Story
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
