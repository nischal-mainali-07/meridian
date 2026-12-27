"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Clock, Search, Trash2, X } from "lucide-react";
import { AppShell } from "@/shared/components/AppShell";

interface SearchUser {
  id: string;
  name: string;
  handle: string;
  role: string;
  avatarUrl: string;
}

interface SearchItem {
  id: string;
  title: string;
  location: string;
  imageUrl: string;
  kind: string;
  ownerHandle: string | null;
}

interface HistoryEntry {
  id: string;
  query: string;
  createdAt: number;
}

export default function ExplorePage() {
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<SearchUser[]>([]);
  const [items, setItems] = useState<SearchItem[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);

  const loadHistory = useCallback(() => {
    fetch("/api/search/history")
      .then((r) => r.json())
      .then((d: { ok: boolean; history?: HistoryEntry[] }) => {
        if (d.ok) setHistory(d.history ?? []);
      })
      .catch(() => {});
  }, []);

  const saveHistoryTerm = useCallback(
    async (term: string) => {
      const cleaned = term.trim();
      if (!cleaned) return;
      await fetch("/api/search/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: cleaned }),
      }).catch(() => {});
      loadHistory();
    },
    [loadHistory]
  );

  const runSearch = useCallback((term: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    const params = new URLSearchParams();
    if (term.trim()) params.set("q", term.trim());

    fetch(`/api/search?${params.toString()}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((d: { ok: boolean; users?: SearchUser[]; items?: SearchItem[] }) => {
        if (d.ok) {
          setUsers(d.users ?? []);
          setItems(d.items ?? []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    loadHistory();
    runSearch("");
    return () => {
      abortRef.current?.abort();
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [loadHistory, runSearch]);

  const handleInputChange = (val: string) => {
    setQuery(val);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      runSearch(val);
    }, 200);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    runSearch(query);
    saveHistoryTerm(query);
  };

  const removeHistoryItem = async (id: string) => {
    setHistory((prev) => prev.filter((h) => h.id !== id));
    await fetch(`/api/search/history?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  };

  const clearHistory = async () => {
    setHistory([]);
    await fetch("/api/search/history?clear=1", { method: "DELETE" });
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl space-y-7">
        {/* Live Search Form + Persistent SQLite Search History */}
        <div className="mx-auto max-w-2xl space-y-3">
          <form onSubmit={handleSubmit} className="relative">
            <Search className="pointer-events-none absolute left-4 top-3.5 h-4 w-4 text-neutral-400" />
            <input
              value={query}
              onChange={(e) => handleInputChange(e.target.value)}
              placeholder="Search people, handles, places, or postcards... (press Enter to save)"
              className="w-full rounded-full border border-white/15 bg-black/45 py-3 pl-11 pr-20 text-sm text-white outline-none focus:border-[var(--accent)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  if (debounceRef.current) window.clearTimeout(debounceRef.current);
                  runSearch("");
                }}
                aria-label="Clear search"
                className="absolute right-14 top-2.5 rounded-full p-1 text-neutral-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            <button
              type="submit"
              className="absolute right-2 top-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-[#0b0c10]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Go
            </button>
          </form>

          {/* Persistent Recent Search History */}
          {history.length > 0 && (
            <div className="glass-panel rounded-2xl p-3.5">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                  <Clock className="h-3 w-3 text-[var(--accent)]" />
                  Recent searches (saved to database)
                </span>
                <button
                  type="button"
                  onClick={clearHistory}
                  className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-neutral-400 hover:text-red-300"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear all
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {history.map((h) => (
                  <div
                    key={h.id}
                    className="flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-3 py-1 text-xs text-neutral-200"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setQuery(h.query);
                        runSearch(h.query);
                        saveHistoryTerm(h.query);
                      }}
                      className="hover:text-[var(--accent)]"
                    >
                      {h.query}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistoryItem(h.id)}
                      aria-label={`Remove ${h.query}`}
                      className="text-neutral-500 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Matching People */}
        {users.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-mono text-[10px] uppercase tracking-[0.18em] text-neutral-400">
              People ({users.length})
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {users.map((u) => (
                <Link
                  key={u.id}
                  href={`/profile?handle=${encodeURIComponent(u.handle)}`}
                  className="glass-panel flex items-center gap-3.5 rounded-2xl p-3.5 transition hover:border-[var(--accent)]/50"
                >
                  <img
                    src={u.avatarUrl}
                    alt={u.name}
                    className="h-12 w-12 rounded-full object-cover"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">
                      {u.handle}
                    </p>
                    <p className="truncate text-xs text-neutral-300">{u.name}</p>
                    <p className="font-mono text-[9px] uppercase tracking-wider text-[var(--accent)]">
                      {u.role}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Dense 4-Column Discovery Grid from SQLite */}
        <section className="space-y-3">
          <h2 className="font-mono text-[10px] uppercase tracking-[0.18em] text-neutral-400">
            Explore Frames ({items.length})
          </h2>
          {loading ? (
            <p className="py-12 text-center text-sm text-neutral-400">
              Searching database...
            </p>
          ) : items.length === 0 ? (
            <p className="py-12 text-center text-sm text-neutral-400">
              No matching people or frames found.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-4">
              {items.map((item) => (
                <Link
                  key={`${item.kind}-${item.id}`}
                  href={
                    item.kind === "post"
                      ? `/home#post-${encodeURIComponent(item.id)}`
                      : item.ownerHandle
                      ? `/profile?handle=${encodeURIComponent(item.ownerHandle)}`
                      : "/profile"
                  }
                  className="group relative aspect-[3/4] overflow-hidden rounded-xl border border-white/10 bg-black/40"
                >
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-0 transition group-hover:opacity-100" />
                  <div className="absolute bottom-3 left-3 right-3 opacity-0 transition group-hover:opacity-100">
                    <p className="font-mono text-[9px] uppercase tracking-wider text-[var(--accent)]">
                      {item.ownerHandle ?? item.location}
                    </p>
                    <p className="truncate font-serif text-lg text-white">
                      {item.title}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
