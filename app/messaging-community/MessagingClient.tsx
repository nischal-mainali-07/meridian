"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  Clock,
  Hash,
  Info,
  Music,
  Phone,
  Pin,
  Plus,
  Search,
  Send,
  Trash2,
  UserCheck,
  Users,
  Video,
} from "lucide-react";
import { AppShell } from "@/shared/components/AppShell";
import { Modal } from "@/shared/components/Modal";
import { useMusicPlayer } from "@/shared/context/MusicContext";
import type { TrackEmbedKind } from "@/shared/utils/types";

interface ChatMessage {
  id: string;
  sender: string;
  text: string;
  createdAt?: number;
  time: string;
}

interface Channel {
  id: string;
  kind: "dm" | "community";
  name: string;
  subtitle: string;
  members: number;
  pinnedMessage: string;
  isOwner?: boolean;
  peerAvatarUrl: string | null;
  peerHandle: string | null;
  peerUserId: string | null;
  isMutual: boolean;
  isIncomingRequest: boolean;
  isOutgoingRequest: boolean;
  searchableInInbox: boolean;
  messages: ChatMessage[];
}

interface ActiveNote {
  id: string;
  text: string;
  trackTitle: string | null;
  trackArtist?: string | null;
  spotifyId?: string | null;
  embedKind?: TrackEmbedKind;
  audioUrl?: string | null;
  handle: string;
  name: string;
  avatarUrl: string;
}

interface DirectoryUser {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string;
}

interface MeUser {
  id: string;
  handle: string;
}

function formatMessageTime(msg: ChatMessage, hydrated: boolean): string {
  if (hydrated && typeof msg.createdAt === "number") {
    return new Date(msg.createdAt).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return msg.time;
}

export function MessagingClient({ initialChannelId }: { initialChannelId?: string }) {
  const { playTrack } = useMusicPlayer();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [notes, setNotes] = useState<ActiveNote[]>([]);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [dmSearch, setDmSearch] = useState("");
  const [dmResults, setDmResults] = useState<DirectoryUser[]>([]);
  const [me, setMe] = useState<MeUser | null>(null);
  const [activeId, setActiveId] = useState(initialChannelId ?? "");
  const [inboxTab, setInboxTab] = useState<"messages" | "communities" | "requests">("messages");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [newKind, setNewKind] = useState<"dm" | "community">("dm");
  const [newName, setNewName] = useState("");
  const [newSub, setNewSub] = useState("");
  const [communityModalPeer, setCommunityModalPeer] = useState<Channel | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [pinDraft, setPinDraft] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  const loadMessages = useCallback(
    (selectId?: string, switchTabs = false) => {
      fetch("/api/messages")
        .then((r) => r.json())
        .then((d: { ok: boolean; channels?: Channel[] }) => {
          if (d.ok && Array.isArray(d.channels)) {
            setChannels(d.channels);
            const wanted = selectId;
            const target = wanted ? d.channels.find((c) => c.id === wanted) : undefined;
            if (target) {
              setActiveId(target.id);
              if (switchTabs) {
                if (target.kind === "community") setInboxTab("communities");
                else if (target.isIncomingRequest) setInboxTab("requests");
                else setInboxTab("messages");
              }
            } else if (d.channels.length > 0) {
              setActiveId((cur) =>
                cur && d.channels!.some((c) => c.id === cur) ? cur : d.channels![0].id
              );
            }
          }
        })
        .catch(() => {});
    },
    []
  );

  useEffect(() => {
    setHydrated(true);
    loadMessages(initialChannelId, Boolean(initialChannelId));
    fetch("/api/notes")
      .then((r) => r.json())
      .then((d: { ok: boolean; notes?: ActiveNote[] }) => {
        if (d.ok) setNotes(d.notes ?? []);
      })
      .catch(() => {});
    fetch("/api/follows")
      .then((r) => r.json())
      .then((d: { ok: boolean; users?: DirectoryUser[] }) => {
        if (d.ok) setDirectory(d.users ?? []);
      })
      .catch(() => {});
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d: { user?: MeUser | null }) => setMe(d.user ?? null))
      .catch(() => {});

    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [initialChannelId, loadMessages]);

  // Live background sync while inbox tab is open and visible
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        loadMessages();
      }
    }, 4000);
    return () => window.clearInterval(interval);
  }, [loadMessages]);

  // Search all Meridian users inside Start DM modal
  useEffect(() => {
    if (!newOpen || newKind !== "dm") return;
    const term = dmSearch.trim();
    if (!term) {
      setDmResults(directory);
      return;
    }
    const timer = window.setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`)
        .then((r) => r.json())
        .then((d: { ok: boolean; users?: DirectoryUser[] }) => {
          if (d.ok) {
            setDmResults((d.users ?? []).filter((u) => u.id !== me?.id));
          }
        })
        .catch(() => {});
    }, 200);
    return () => window.clearTimeout(timer);
  }, [newOpen, newKind, dmSearch, directory, me?.id]);

  const active = channels.find((c) => c.id === activeId) ?? channels[0];
  const activeMsgCount = active?.messages.length ?? 0;

  useEffect(() => {
    if (activeId) {
      inputRef.current?.focus();
    }
  }, [activeId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [active?.id, activeMsgCount]);

  const q = query.trim().toLowerCase();

  const matchSearch = (c: Channel) => {
    if (!q) return true;
    if (!c.searchableInInbox) return false;
    return c.name.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q);
  };

  const directMessages = channels.filter(
    (c) => c.kind === "dm" && !c.isIncomingRequest && matchSearch(c)
  );
  const incomingRequests = channels.filter(
    (c) => c.kind === "dm" && c.isIncomingRequest && matchSearch(c)
  );
  const myCommunities = channels.filter((c) => c.kind === "community" && matchSearch(c));

  const incomingCount = channels.filter((c) => c.kind === "dm" && c.isIncomingRequest).length;
  const allMyCommunities = channels.filter((c) => c.kind === "community");

  const startDmWithUser = async (user: DirectoryUser) => {
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "createChannel",
        kind: "dm",
        name: user.name,
        subtitle: user.handle,
      }),
    });
    const d = (await res.json()) as { ok: boolean; id?: string; message?: string };
    if (d.ok && d.id) {
      setNewOpen(false);
      setDmSearch("");
      loadMessages(d.id, true);
    } else if (d.message) {
      flash(d.message);
    }
  };

  const acceptRequest = async (channelId: string) => {
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "acceptRequest", channelId }),
    });
    const d = (await res.json()) as { ok: boolean; message?: string };
    if (res.ok && d.ok) {
      setInboxTab("messages");
      loadMessages(channelId, true);
      flash("Request accepted — moved to Messages");
    } else {
      flash(d.message ?? "Could not accept request.");
    }
  };

  const deleteRequest = async (channelId: string) => {
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "deleteChannel", channelId }),
    });
    const d = (await res.json()) as { ok: boolean; left?: boolean };
    if (res.ok && d.ok) {
      setInfoOpen(false);
      setActiveId("");
      loadMessages();
      flash(d.left ? "Left community" : "Conversation removed");
    }
  };

  const savePinnedMessage = async () => {
    if (!active) return;
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "updatePinnedMessage",
        channelId: active.id,
        pinnedMessage: pinDraft,
      }),
    });
    if (res.ok) {
      setInfoOpen(false);
      loadMessages(active.id);
      flash("Pinned message updated");
    }
  };

  const addPeerToCommunity = async (communityId: string, communityName: string) => {
    if (!communityModalPeer?.peerUserId) return;
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "addMemberToCommunity",
        channelId: communityId,
        targetUserId: communityModalPeer.peerUserId,
      }),
    });
    if (res.ok) {
      setCommunityModalPeer(null);
      loadMessages();
      flash(`Added ${communityModalPeer.name} to ${communityName}`);
    }
  };

  const sendMessage = async () => {
    if (!active || !draft.trim()) return;
    const text = draft.trim();
    setDraft("");
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channelId: active.id, text }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      message?: ChatMessage;
    };
    if (data.ok && data.message) {
      setChannels((prev) =>
        prev.map((ch) =>
          ch.id === active.id
            ? {
                ...ch,
                isIncomingRequest: false,
                searchableInInbox: true,
                messages: [...ch.messages, data.message!],
              }
            : ch
        )
      );
    }
  };

  const createChannel = async () => {
    if (!newName.trim()) return;
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "createChannel",
        kind: newKind,
        name: newName,
        subtitle: newSub,
      }),
    });
    const data = (await res.json()) as { ok: boolean; id?: string };
    if (data.ok && data.id) {
      setNewOpen(false);
      setNewName("");
      setNewSub("");
      loadMessages(data.id, true);
    }
  };

  const renderAvatar = (ch: Channel, sizeClass = "h-10 w-10") => {
    if (ch.kind === "dm" && ch.peerAvatarUrl) {
      return (
        <img
          src={ch.peerAvatarUrl}
          alt={ch.name}
          className={`${sizeClass} shrink-0 rounded-full border border-white/15 object-cover`}
        />
      );
    }
    return (
      <span
        className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-full font-serif text-base text-[#0b0c10]`}
        style={{ backgroundColor: "var(--accent)" }}
      >
        {ch.kind === "community" ? <Hash className="h-4 w-4" /> : ch.name.slice(0, 1)}
      </span>
    );
  };

  const renderChannelRow = (ch: Channel) => (
    <button
      key={ch.id}
      type="button"
      onClick={() => setActiveId(ch.id)}
      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
        ch.id === active?.id
          ? "bg-white/14 text-white ring-1 ring-[var(--accent)]/40"
          : "text-neutral-300 hover:bg-white/6"
      }`}
    >
      {renderAvatar(ch)}
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm font-medium">{ch.name}</p>
          {ch.isOutgoingRequest && (
            <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 font-mono text-[8px] uppercase tracking-wider text-neutral-300">
              Sent
            </span>
          )}
          {ch.isIncomingRequest && (
            <span className="shrink-0 rounded-full bg-amber-500/20 px-2 py-0.5 font-mono text-[8px] uppercase tracking-wider text-amber-200">
              Request
            </span>
          )}
        </div>
        <p className="truncate text-xs text-neutral-400">
          {ch.messages[ch.messages.length - 1]?.text ?? ch.subtitle}
        </p>
      </div>
    </button>
  );

  const displayedDmDirectory = dmSearch.trim() ? dmResults : directory;

  return (
    <AppShell fullBleed>
      <div className="grid h-screen lg:grid-cols-[360px_1fr]">
        <aside className="flex flex-col border-r border-white/10 bg-black/25">
          <div className="space-y-4 p-5 pb-3">
            <div className="flex items-center justify-between">
              <h1 className="font-serif text-2xl text-white">
                {me?.handle ?? "Inbox"}
              </h1>
              <button
                type="button"
                onClick={() => {
                  setDmSearch("");
                  setNewOpen(true);
                }}
                title="New direct message or community"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/8 text-white hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-neutral-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search mutual DMs or your communities..."
                className="w-full rounded-full border border-white/10 bg-white/8 py-2 pl-10 pr-4 text-xs text-white outline-none focus:border-[var(--accent)]"
              />
            </div>

            {notes.length > 0 && (
              <div className="highlights-scroll flex gap-4 overflow-x-auto pb-1 pt-7">
                {notes.map((n) => (
                  <div
                    key={n.id}
                    className="relative flex shrink-0 flex-col items-center gap-1"
                  >
                    {n.trackTitle && (n.spotifyId || n.audioUrl) ? (
                      <button
                        type="button"
                        onClick={() =>
                          playTrack(
                            {
                              id: `note-${n.id}`,
                              title: n.trackTitle!,
                              artist: n.trackArtist || n.handle,
                              spotifyId: n.spotifyId ?? undefined,
                              embedKind: n.embedKind ?? "track",
                              audioUrl: n.audioUrl ?? undefined,
                            },
                            undefined,
                            n.handle
                          )
                        }
                        title={`Play ${n.trackTitle}`}
                        className="absolute -top-6 z-10 max-w-[112px] truncate whitespace-nowrap rounded-xl border border-white/15 bg-[#1a1c24] px-2 py-0.5 text-[9px] text-neutral-100 shadow-lg transition hover:border-[var(--accent)]"
                      >
                        <Music className="mr-0.5 inline h-2.5 w-2.5 text-[var(--accent)]" />
                        {n.trackTitle}
                      </button>
                    ) : (
                      <Link
                        href={`/profile?handle=${encodeURIComponent(n.handle)}`}
                        className="absolute -top-6 z-10 max-w-[112px] truncate whitespace-nowrap rounded-xl border border-white/15 bg-[#1a1c24] px-2 py-0.5 text-[9px] text-neutral-200 shadow-lg"
                      >
                        {n.trackTitle && (
                          <Music className="mr-0.5 inline h-2.5 w-2.5 text-[var(--accent)]" />
                        )}
                        {n.trackTitle ?? n.text}
                      </Link>
                    )}
                    <Link
                      href={`/profile?handle=${encodeURIComponent(n.handle)}`}
                      className="flex flex-col items-center gap-1"
                    >
                      <img
                        src={n.avatarUrl}
                        alt={n.name}
                        className="h-14 w-14 rounded-full border border-white/15 object-cover"
                      />
                      <span className="max-w-[64px] truncate text-[10px] text-neutral-400">
                        {n.handle === me?.handle ? "Your note" : n.name.split(" ")[0]}
                      </span>
                    </Link>
                  </div>
                ))}
              </div>
            )}

            {/* 3-Tab Switcher: Messages | Communities | Requests */}
            <div className="grid grid-cols-3 rounded-full border border-white/10 bg-black/40 p-1">
              <button
                type="button"
                onClick={() => setInboxTab("messages")}
                className={`rounded-full py-1.5 font-mono text-[9px] uppercase tracking-wider transition ${
                  inboxTab === "messages"
                    ? "bg-[var(--accent)] font-semibold text-[#0b0c10]"
                    : "text-neutral-300 hover:text-white"
                }`}
              >
                Messages
              </button>
              <button
                type="button"
                onClick={() => setInboxTab("communities")}
                className={`rounded-full py-1.5 font-mono text-[9px] uppercase tracking-wider transition ${
                  inboxTab === "communities"
                    ? "bg-[var(--accent)] font-semibold text-[#0b0c10]"
                    : "text-neutral-300 hover:text-white"
                }`}
              >
                Communities
              </button>
              <button
                type="button"
                onClick={() => setInboxTab("requests")}
                className={`rounded-full py-1.5 font-mono text-[9px] uppercase tracking-wider transition ${
                  inboxTab === "requests"
                    ? "bg-[var(--accent)] font-semibold text-[#0b0c10]"
                    : "text-neutral-300 hover:text-white"
                }`}
              >
                Requests ({incomingCount})
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
            {inboxTab === "messages" && (
              <>
                <p className="mb-1.5 px-2 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-400">
                  Direct Messages ({directMessages.length})
                </p>
                {directMessages.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-neutral-500">
                    {q
                      ? "No matching mutual DMs or message history."
                      : "Your mutual chats and sent requests appear here."}
                  </p>
                ) : (
                  directMessages.map(renderChannelRow)
                )}
              </>
            )}

            {inboxTab === "communities" && (
              <>
                <p className="mb-1.5 px-2 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-400">
                  Your Communities ({myCommunities.length})
                </p>
                {myCommunities.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-neutral-500">
                    {q
                      ? "No matching communities you're a member of."
                      : "You haven't joined any communities yet. Click + to create one."}
                  </p>
                ) : (
                  myCommunities.map(renderChannelRow)
                )}
              </>
            )}

            {inboxTab === "requests" && (
              <>
                <p className="mb-1.5 px-2 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-400">
                  Incoming Requests ({incomingRequests.length})
                </p>
                {incomingRequests.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-neutral-500">
                    No incoming message requests waiting for you.
                  </p>
                ) : (
                  incomingRequests.map(renderChannelRow)
                )}
              </>
            )}
          </div>
        </aside>

        {/* Active Thread */}
        <section className="flex min-h-0 flex-col">
          {active ? (
            <>
              <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
                <div className="flex items-center gap-3">
                  {renderAvatar(active, "h-10 w-10")}
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-white">{active.name}</h2>
                      {active.isMutual && (
                        <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-emerald-300">
                          <UserCheck className="h-3 w-3" />
                          Mutual
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-400">
                      {active.kind === "community"
                        ? `${active.subtitle} · ${active.members} member${active.members === 1 ? "" : "s"}`
                        : active.subtitle}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 text-neutral-300">
                  {active.kind === "dm" && active.peerUserId && (
                    <button
                      type="button"
                      onClick={() => setCommunityModalPeer(active)}
                      className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-200 hover:border-[var(--accent)] hover:text-white"
                    >
                      <Users className="h-3.5 w-3.5 text-[var(--accent)]" />
                      Community
                    </button>
                  )}
                  {active.kind === "dm" && active.peerHandle && (
                    <Link
                      href={`/profile?handle=${encodeURIComponent(active.peerHandle)}`}
                      className="rounded-full border border-white/15 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-200 hover:border-[var(--accent)] hover:text-white"
                    >
                      View profile
                    </Link>
                  )}
                  <button
                    type="button"
                    aria-label="Audio call"
                    title="Audio call"
                    onClick={() => flash("Voice calls are not enabled in web archive mode.")}
                    className="rounded-full p-1.5 transition hover:bg-white/10 hover:text-white"
                  >
                    <Phone className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Video call"
                    title="Video call"
                    onClick={() => flash("Video calls are not enabled in web archive mode.")}
                    className="rounded-full p-1.5 transition hover:bg-white/10 hover:text-white"
                  >
                    <Video className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Conversation details"
                    title="Conversation details"
                    onClick={() => {
                      setPinDraft(active.pinnedMessage ?? "");
                      setInfoOpen(true);
                    }}
                    className="rounded-full p-1.5 transition hover:bg-white/10 hover:text-white"
                  >
                    <Info className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* INCOMING Request Banner */}
              {active.isIncomingRequest && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-400/25 bg-amber-500/10 px-6 py-3">
                  <div>
                    <p className="text-xs font-semibold text-amber-100">
                      Incoming Message Request
                    </p>
                    <p className="text-[11px] text-amber-200/80">
                      {active.name} sent you a message request. Accept to move it to
                      Messages, or Delete to remove it.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => acceptRequest(active.id)}
                      className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[#0b0c10] hover:brightness-110"
                    >
                      <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteRequest(active.id)}
                      className="flex items-center gap-1.5 rounded-full border border-red-400/40 bg-red-500/15 px-4 py-1.5 text-xs font-medium text-red-200 hover:bg-red-500/25"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              )}

              {/* OUTGOING Request Banner */}
              {active.isOutgoingRequest && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-white/[0.04] px-6 py-3">
                  <div className="flex items-center gap-2.5">
                    <Clock className="h-4 w-4 text-[var(--accent)]" />
                    <div>
                      <p className="text-xs font-semibold text-white">
                        Request sent to {active.name}
                      </p>
                      <p className="text-[11px] text-neutral-400">
                        You don&apos;t follow each other yet. Waiting for {active.name} to accept your message request.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteRequest(active.id)}
                    className="rounded-full border border-white/15 px-3.5 py-1.5 text-[11px] font-medium text-neutral-300 hover:border-red-400/50 hover:text-red-200"
                  >
                    Cancel request
                  </button>
                </div>
              )}

              {active.pinnedMessage && (
                <div className="flex items-center gap-2 border-b border-white/8 bg-white/[0.03] px-6 py-2 text-xs text-neutral-300">
                  <Pin className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span>Pinned: {active.pinnedMessage}</span>
                </div>
              )}

              <div className="flex-1 space-y-4 overflow-y-auto p-6">
                {active.messages.length === 0 ? (
                  <p className="py-16 text-center text-xs text-neutral-400">
                    Send your first message to {active.name} below.
                  </p>
                ) : (
                  active.messages.map((msg) => {
                    const mine = msg.sender === me?.handle;
                    return (
                      <div key={msg.id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
                        <span className="mb-1 font-mono text-[9px] uppercase tracking-wider text-neutral-400">
                          {msg.sender} · {formatMessageTime(msg, hydrated)}
                        </span>
                        <div
                          className={`max-w-md rounded-2xl px-4 py-2.5 text-sm ${
                            mine
                              ? "bg-[var(--accent)] font-medium text-[#0b0c10]"
                              : "border border-white/10 bg-white/8 text-neutral-100"
                          }`}
                        >
                          {msg.text}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <div className="p-4">
                <div className="flex items-center gap-3 rounded-full border border-white/12 bg-black/45 px-5 py-2.5">
                  <input
                    ref={inputRef}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") sendMessage();
                    }}
                    placeholder={
                      active.isOutgoingRequest
                        ? `Write a message request to ${active.name}...`
                        : `Message ${active.name}...`
                    }
                    className="flex-1 bg-transparent text-sm text-white outline-none"
                  />
                  <button
                    type="button"
                    onClick={sendMessage}
                    className="flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold text-[#0b0c10]"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-neutral-400">
              Select a conversation or click + to start one.
            </div>
          )}
        </section>
      </div>

      {/* Conversation Details & Actions Modal */}
      <Modal
        open={infoOpen && Boolean(active)}
        title={active?.kind === "community" ? "Community Details" : "Conversation Details"}
        onClose={() => setInfoOpen(false)}
      >
        {active && (
          <div className="space-y-4">
            <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-xs text-neutral-300">
              <p className="text-sm font-semibold text-white">{active.name}</p>
              <p className="mt-0.5 text-neutral-400">{active.subtitle}</p>
              {active.kind === "community" && (
                <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-[var(--accent)]">
                  {active.members} member{active.members === 1 ? "" : "s"} · {active.messages.length} messages
                </p>
              )}
            </div>

            {active.kind === "community" && (
              <div className="space-y-2">
                <label className="block text-xs text-neutral-400">
                  Pinned announcement
                  <input
                    maxLength={160}
                    value={pinDraft}
                    onChange={(e) => setPinDraft(e.target.value)}
                    placeholder="Set a pinned theme or note for this community..."
                    className="mt-1 w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <button
                  type="button"
                  onClick={savePinnedMessage}
                  className="w-full rounded-full py-2 text-xs font-semibold text-[#0b0c10]"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  Save Pinned Note
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => deleteRequest(active.id)}
              className="flex w-full items-center justify-center gap-2 rounded-full border border-red-400/40 bg-red-500/15 py-2.5 text-xs font-semibold text-red-200 transition hover:bg-red-500/25"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {active.kind === "community" && !active.isOwner
                ? "Leave Community"
                : "Delete Conversation"}
            </button>
          </div>
        )}
      </Modal>

      {/* Add User to Community Modal */}
      <Modal
        open={Boolean(communityModalPeer)}
        title={`Add ${communityModalPeer?.name ?? ""} to a Community`}
        onClose={() => setCommunityModalPeer(null)}
      >
        <div className="space-y-3">
          {allMyCommunities.length === 0 ? (
            <p className="text-xs text-neutral-400">
              Create a community first using the + button.
            </p>
          ) : (
            allMyCommunities.map((comm) => (
              <button
                key={comm.id}
                type="button"
                onClick={() => addPeerToCommunity(comm.id, comm.name)}
                className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white hover:border-[var(--accent)]"
              >
                <span className="flex items-center gap-2.5">
                  <Hash className="h-4 w-4 text-[var(--accent)]" />
                  {comm.name}
                </span>
                <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--accent)]">
                  Add
                </span>
              </button>
            ))
          )}
        </div>
      </Modal>

      {/* Start DM or Create Community Modal */}
      <Modal open={newOpen} title="Start DM or Community" onClose={() => setNewOpen(false)}>
        <div className="space-y-4">
          <div className="flex rounded-full border border-white/10 bg-black/40 p-1">
            <button
              type="button"
              onClick={() => setNewKind("dm")}
              className={`flex-1 rounded-full py-1.5 text-xs font-semibold ${
                newKind === "dm" ? "bg-[var(--accent)] text-[#0b0c10]" : "text-neutral-300"
              }`}
            >
              Direct Message
            </button>
            <button
              type="button"
              onClick={() => setNewKind("community")}
              className={`flex-1 rounded-full py-1.5 text-xs font-semibold ${
                newKind === "community" ? "bg-[var(--accent)] text-[#0b0c10]" : "text-neutral-300"
              }`}
            >
              Community Group
            </button>
          </div>

          {newKind === "dm" && (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-neutral-400" />
                <input
                  value={dmSearch}
                  onChange={(e) => setDmSearch(e.target.value)}
                  placeholder="Search people by name or @handle..."
                  className="w-full rounded-xl border border-white/10 bg-black/45 py-2 pl-10 pr-3 text-xs text-white outline-none focus:border-[var(--accent)]"
                />
              </div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                People on Meridian
              </p>
              <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {displayedDmDirectory.length === 0 ? (
                  <p className="py-4 text-center text-xs text-neutral-400">
                    No matching people found.
                  </p>
                ) : (
                  displayedDmDirectory.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => startDmWithUser(u)}
                      className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-left hover:border-[var(--accent)]"
                    >
                      <img src={u.avatarUrl} alt={u.name} className="h-9 w-9 rounded-full object-cover" />
                      <div>
                        <p className="text-sm font-medium text-white">{u.name}</p>
                        <p className="font-mono text-[10px] text-[var(--accent)]">{u.handle}</p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {newKind === "community" && (
            <>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Community name"
                className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none"
              />
              <input
                value={newSub}
                onChange={(e) => setNewSub(e.target.value)}
                placeholder="Short description (optional)"
                className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none"
              />
              <button
                type="button"
                onClick={createChannel}
                className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
                style={{ backgroundColor: "var(--accent)" }}
              >
                Create Community
              </button>
            </>
          )}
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
