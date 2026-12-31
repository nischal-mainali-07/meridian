"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Hash, Link2, Search, Send } from "lucide-react";
import { Modal } from "@/shared/components/Modal";

interface SharePerson {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string;
  tag: "Following" | "Recent DM" | "Creator";
}

interface ShareCommunity {
  id: string;
  name: string;
  subtitle: string;
}

interface ShareModalProps {
  open: boolean;
  title: string;
  shareText: string;
  shareUrl: string;
  onClose: () => void;
  onNotice?: (message: string) => void;
}

export function ShareModal({
  open,
  title,
  shareText,
  shareUrl,
  onClose,
  onNotice,
}: ShareModalProps) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [people, setPeople] = useState<SharePerson[]>([]);
  const [searchPeople, setSearchPeople] = useState<SharePerson[] | null>(null);
  const [communities, setCommunities] = useState<ShareCommunity[]>([]);
  const [myId, setMyId] = useState("");
  const [sentKeys, setSentKeys] = useState<Record<string, boolean>>({});
  const [sendingKey, setSendingKey] = useState<string | null>(null);

  // Load followed people + existing DMs + communities whenever modal opens
  useEffect(() => {
    if (!open) return;
    let active = true;
    setQuery("");
    setSearchPeople(null);
    setSentKeys({});
    setSendingKey(null);
    setLoading(true);

    Promise.all([
      fetch("/api/auth/me")
        .then((r) => r.json())
        .catch(() => ({ user: null })),
      fetch("/api/follows?list=following")
        .then((r) => r.json())
        .catch(() => ({ ok: false, users: [] })),
      fetch("/api/messages")
        .then((r) => r.json())
        .catch(() => ({ ok: false, channels: [] })),
      fetch("/api/follows")
        .then((r) => r.json())
        .catch(() => ({ ok: false, users: [] })),
    ])
      .then(([meRes, followingRes, msgRes, suggestedRes]) => {
        if (!active) return;
        const currentUserId = String(meRes?.user?.id ?? "");
        setMyId(currentUserId);

        const byUserId = new Map<string, SharePerson>();

        // 1. Everyone the user follows appears first
        const followedUsers = Array.isArray(followingRes?.users)
          ? followingRes.users
          : [];
        for (const u of followedUsers) {
          if (!u?.id || u.id === currentUserId) continue;
          byUserId.set(String(u.id), {
            id: String(u.id),
            name: String(u.name ?? ""),
            handle: String(u.handle ?? ""),
            avatarUrl: String(u.avatarUrl ?? ""),
            tag: "Following",
          });
        }

        // 2. Existing DM contacts & Communities
        const rawChannels = Array.isArray(msgRes?.channels) ? msgRes.channels : [];
        const commList: ShareCommunity[] = [];
        for (const ch of rawChannels) {
          if (ch?.kind === "community" && ch.id) {
            commList.push({
              id: String(ch.id),
              name: String(ch.name ?? ""),
              subtitle: String(ch.subtitle ?? ""),
            });
          } else if (
            ch?.kind === "dm" &&
            ch.peerUserId &&
            ch.peerUserId !== currentUserId &&
            !byUserId.has(String(ch.peerUserId))
          ) {
            byUserId.set(String(ch.peerUserId), {
              id: String(ch.peerUserId),
              name: String(ch.name ?? ""),
              handle: String(ch.peerHandle ?? ch.subtitle ?? ""),
              avatarUrl: String(ch.peerAvatarUrl ?? ""),
              tag: "Recent DM",
            });
          }
        }

        // 3. Fallback: if user hasn't followed anyone or opened a DM yet, show suggested creators
        if (byUserId.size === 0 && Array.isArray(suggestedRes?.users)) {
          for (const u of suggestedRes.users) {
            if (!u?.id || u.id === currentUserId) continue;
            byUserId.set(String(u.id), {
              id: String(u.id),
              name: String(u.name ?? ""),
              handle: String(u.handle ?? ""),
              avatarUrl: String(u.avatarUrl ?? ""),
              tag: u.isFollowing ? "Following" : "Creator",
            });
          }
        }

        setPeople(Array.from(byUserId.values()));
        setCommunities(commList);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open]);

  // Live directory search when user types a name or @handle
  useEffect(() => {
    if (!open) return;
    const term = query.trim();
    if (!term) {
      setSearchPeople(null);
      return;
    }

    const followedSet = new Set(
      people.filter((p) => p.tag === "Following").map((p) => p.id)
    );

    const timer = window.setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`)
        .then((r) => r.json())
        .then(
          (d: {
            ok: boolean;
            users?: Array<{
              id: string;
              name: string;
              handle: string;
              avatarUrl: string;
            }>;
          }) => {
            if (!d.ok || !Array.isArray(d.users)) return;
            setSearchPeople(
              d.users
                .filter((u) => u.id !== myId)
                .map((u) => ({
                  id: u.id,
                  name: u.name,
                  handle: u.handle,
                  avatarUrl: u.avatarUrl,
                  tag: followedSet.has(u.id) ? "Following" : "Creator",
                }))
            );
          }
        )
        .catch(() => {});
    }, 180);

    return () => window.clearTimeout(timer);
  }, [query, open, people, myId]);

  const displayedPeople = useMemo(() => {
    if (searchPeople !== null) return searchPeople;
    return people;
  }, [people, searchPeople]);

  const displayedCommunities = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return communities;
    return communities.filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q)
    );
  }, [communities, query]);

  const sendToPerson = async (person: SharePerson) => {
    const key = `user:${person.id}`;
    if (sentKeys[key] || sendingKey === key) return;
    setSendingKey(key);
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "shareToUser",
          targetUserId: person.id,
          text: shareText,
        }),
      });
      const d = (await res.json()) as { ok: boolean; message?: string };
      if (d.ok) {
        setSentKeys((prev) => ({ ...prev, [key]: true }));
        onNotice?.(`Sent to ${person.handle}`);
      } else {
        onNotice?.(d.message ?? `Could not share with ${person.handle}.`);
      }
    } catch {
      onNotice?.("Could not send share message.");
    } finally {
      setSendingKey(null);
    }
  };

  const sendToCommunity = async (comm: ShareCommunity) => {
    const key = `comm:${comm.id}`;
    if (sentKeys[key] || sendingKey === key) return;
    setSendingKey(key);
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId: comm.id,
          text: shareText,
        }),
      });
      const d = (await res.json()) as { ok: boolean; message?: string };
      if (d.ok) {
        setSentKeys((prev) => ({ ...prev, [key]: true }));
        onNotice?.(`Shared to ${comm.name}`);
      } else {
        onNotice?.("Could not share to community.");
      }
    } catch {
      onNotice?.("Could not share to community.");
    } finally {
      setSendingKey(null);
    }
  };

  const handleCopyLink = () => {
    navigator.clipboard?.writeText(shareUrl).catch(() => {});
    onNotice?.("Link copied!");
    onClose();
  };

  return (
    <Modal open={open} title={title} onClose={onClose}>
      <div className="space-y-4">
        {/* Search People or Communities */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-neutral-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people you follow or @username..."
            className="w-full rounded-full border border-white/12 bg-black/45 py-2 pl-10 pr-4 text-xs text-white outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
          {loading ? (
            <p className="py-8 text-center font-mono text-xs uppercase tracking-widest text-neutral-400">
              Loading people...
            </p>
          ) : (
            <>
              {/* People You Follow / Search Results */}
              <div className="space-y-1.5">
                <p className="px-1 font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                  {query.trim()
                    ? "Matching People"
                    : people.some((p) => p.tag === "Following")
                    ? "People You Follow & DMs"
                    : "People on Meridian"}
                </p>

                {displayedPeople.length === 0 ? (
                  <p className="py-4 text-center text-xs text-neutral-500">
                    No matching people found.
                  </p>
                ) : (
                  displayedPeople.map((person) => {
                    const key = `user:${person.id}`;
                    const sent = Boolean(sentKeys[key]);
                    const busy = sendingKey === key;

                    return (
                      <div
                        key={person.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {person.avatarUrl ? (
                            <img
                              src={person.avatarUrl}
                              alt={person.name}
                              className="h-9 w-9 shrink-0 rounded-full border border-white/15 object-cover"
                            />
                          ) : (
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 font-mono text-xs text-white">
                              {person.handle.replace("@", "").slice(0, 2).toUpperCase()}
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-sm font-semibold text-white">
                                {person.handle}
                              </p>
                              {person.tag === "Following" && (
                                <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 font-mono text-[8px] uppercase tracking-wider text-neutral-300">
                                  Following
                                </span>
                              )}
                            </div>
                            <p className="truncate text-xs text-neutral-400">
                              {person.name}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={sent || busy}
                          onClick={() => sendToPerson(person)}
                          className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                            sent
                              ? "border border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                              : "text-[#0b0c10] hover:brightness-110 disabled:opacity-50"
                          }`}
                          style={
                            sent ? undefined : { backgroundColor: "var(--accent)" }
                          }
                        >
                          {sent ? (
                            <>
                              <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                              Sent
                            </>
                          ) : (
                            <>
                              <Send className="h-3 w-3" />
                              {busy ? "Sending..." : "Send"}
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Joined Communities */}
              {displayedCommunities.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <p className="px-1 font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                    Your Communities
                  </p>
                  {displayedCommunities.map((comm) => {
                    const key = `comm:${comm.id}`;
                    const sent = Boolean(sentKeys[key]);
                    const busy = sendingKey === key;

                    return (
                      <div
                        key={comm.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#0b0c10]"
                            style={{ backgroundColor: "var(--accent)" }}
                          >
                            <Hash className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-white">
                              {comm.name}
                            </p>
                            {comm.subtitle && (
                              <p className="truncate text-xs text-neutral-400">
                                {comm.subtitle}
                              </p>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={sent || busy}
                          onClick={() => sendToCommunity(comm)}
                          className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                            sent
                              ? "border border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                              : "text-[#0b0c10] hover:brightness-110 disabled:opacity-50"
                          }`}
                          style={
                            sent ? undefined : { backgroundColor: "var(--accent)" }
                          }
                        >
                          {sent ? (
                            <>
                              <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                              Sent
                            </>
                          ) : (
                            <>
                              <Send className="h-3 w-3" />
                              {busy ? "Sending..." : "Send"}
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Copy Link Footer */}
        <button
          type="button"
          onClick={handleCopyLink}
          className="flex w-full items-center justify-center gap-2 rounded-full border border-white/20 py-2.5 text-xs font-semibold text-white transition hover:bg-white/10"
        >
          <Link2 className="h-4 w-4" />
          Copy link
        </button>
      </div>
    </Modal>
  );
}
