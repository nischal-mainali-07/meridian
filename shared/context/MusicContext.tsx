"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  ChevronUp,
  ListMusic,
  Music,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { useMoodTheme } from "@/shared/context/ThemeContext";
import { buildSpotifyEmbedUrl } from "@/services/spotify/spotify-helper";
import type { Track } from "@/shared/utils/types";

interface MusicContextValue {
  currentTrack: Track | null;
  playlist: Track[];
  ownerHandle: string;
  isPlaying: boolean;
  playTrack: (track: Track, list?: Track[], ownerHandle?: string) => void;
  togglePlay: () => void;
  nextTrack: () => void;
  prevTrack: () => void;
  stopMusic: () => void;
  updateActivePlaylist: (list: Track[], ownerHandle?: string) => void;
}

const MusicContext = createContext<MusicContextValue>({
  currentTrack: null,
  playlist: [],
  ownerHandle: "",
  isPlaying: false,
  playTrack: () => {},
  togglePlay: () => {},
  nextTrack: () => {},
  prevTrack: () => {},
  stopMusic: () => {},
  updateActivePlaylist: () => {},
});

export function MusicPlayerProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { theme } = useMoodTheme();

  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [playlist, setPlaylist] = useState<Track[]>([]);
  const [ownerHandle, setOwnerHandle] = useState("");
  const [isPlaying, setIsPlaying] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stopMusic = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    setCurrentTrack(null);
    setQueueOpen(false);
  }, []);

  // Automatically end playback if user navigates to /login
  useEffect(() => {
    if (pathname === "/login" && currentTrack) {
      stopMusic();
    }
  }, [pathname, currentTrack, stopMusic]);

  const playTrack = useCallback(
    (track: Track, list?: Track[], handle?: string) => {
      if (list && list.length > 0) {
        setPlaylist(list);
      } else {
        setPlaylist((prev) =>
          prev.some((t) => t.id === track.id) ? prev : [track, ...prev]
        );
      }
      if (handle !== undefined) setOwnerHandle(handle);
      setCurrentTrack(track);
      setIsPlaying(true);
      setMinimized(false);
    },
    []
  );

  const updateActivePlaylist = useCallback(
    (list: Track[], handle?: string) => {
      setPlaylist((prev) => {
        if (!currentTrack) return prev;
        if (handle && ownerHandle && handle !== ownerHandle) return prev;
        return list;
      });
    },
    [currentTrack, ownerHandle]
  );

  const togglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      const next = !prev;
      if (audioRef.current) {
        if (next) audioRef.current.play().catch(() => {});
        else audioRef.current.pause();
      }
      return next;
    });
  }, []);

  const nextTrack = useCallback(() => {
    if (!currentTrack || playlist.length < 2) return;
    const idx = playlist.findIndex((t) => t.id === currentTrack.id);
    const next = playlist[(idx + 1) % playlist.length];
    if (next) {
      setCurrentTrack(next);
      setIsPlaying(true);
    }
  }, [currentTrack, playlist]);

  const prevTrack = useCallback(() => {
    if (!currentTrack || playlist.length < 2) return;
    const idx = playlist.findIndex((t) => t.id === currentTrack.id);
    const prev = playlist[(idx - 1 + playlist.length) % playlist.length];
    if (prev) {
      setCurrentTrack(prev);
      setIsPlaying(true);
    }
  }, [currentTrack, playlist]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !currentTrack?.audioUrl) return;
    if (isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [currentTrack?.id, currentTrack?.audioUrl, isPlaying]);

  const spotifyEmbed = useMemo(() => {
    if (!currentTrack?.spotifyId) return null;
    return buildSpotifyEmbedUrl(
      currentTrack.spotifyId,
      currentTrack.embedKind ?? "track"
    );
  }, [currentTrack?.spotifyId, currentTrack?.embedKind]);

  const isSpotifyPlaylist =
    currentTrack?.embedKind === "playlist" || currentTrack?.embedKind === "album";

  const value = useMemo(
    () => ({
      currentTrack,
      playlist,
      ownerHandle,
      isPlaying,
      playTrack,
      togglePlay,
      nextTrack,
      prevTrack,
      stopMusic,
      updateActivePlaylist,
    }),
    [
      currentTrack,
      playlist,
      ownerHandle,
      isPlaying,
      playTrack,
      togglePlay,
      nextTrack,
      prevTrack,
      stopMusic,
      updateActivePlaylist,
    ]
  );

  const showFloatingPlayer =
    Boolean(currentTrack) &&
    pathname !== "/login" &&
    !pathname.startsWith("/embed/");

  return (
    <MusicContext.Provider value={value}>
      {children}

      {showFloatingPlayer && currentTrack && (
        <div
          style={
            {
              "--accent": theme.accentColor,
              "--bg-glow": theme.glowColor,
              "--bg-deep": theme.deepBase,
            } as React.CSSProperties
          }
          className="fixed bottom-5 left-[86px] z-40 w-[340px] max-w-[calc(100vw-104px)] sm:w-[370px]"
        >
          {/* Optional Playlist Queue Popup */}
          {queueOpen && playlist.length > 0 && (
            <div className="glass-panel mb-2 max-h-56 overflow-y-auto rounded-2xl border border-white/15 p-2 shadow-2xl">
              <div className="mb-1.5 flex items-center justify-between px-2.5 pt-1">
                <span className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                  {ownerHandle ? `${ownerHandle} Playlist` : "Active Playlist"} ({playlist.length})
                </span>
                <button
                  type="button"
                  onClick={() => setQueueOpen(false)}
                  className="text-neutral-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <ul className="space-y-1">
                {playlist.map((item) => {
                  const active = item.id === currentTrack.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentTrack(item);
                          setIsPlaying(true);
                          setMinimized(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                          active
                            ? "bg-white/14 font-semibold text-white"
                            : "text-neutral-300 hover:bg-white/8 hover:text-white"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Music className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                          <span className="truncate">{item.title}</span>
                        </span>
                        <span className="shrink-0 rounded-full bg-white/8 px-2 py-0.5 font-mono text-[9px] uppercase text-neutral-400">
                          {item.embedKind === "playlist"
                            ? "Playlist"
                            : item.embedKind === "album"
                            ? "Album"
                            : item.artist}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Persistent Cross-Tab Player Card */}
          <div className="glass-panel overflow-hidden rounded-2xl border border-white/15 shadow-2xl">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                {currentTrack.audioUrl ? (
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={isPlaying ? "Pause music" : "Play music"}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#0b0c10]"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    {isPlaying ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="h-3.5 w-3.5 translate-x-0.5 fill-current" />
                    )}
                  </button>
                ) : (
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#0b0c10]"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    <Music className="h-3.5 w-3.5" />
                  </span>
                )}

                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-white">
                    {currentTrack.title}
                  </p>
                  <p className="truncate font-mono text-[10px] text-neutral-400">
                    {currentTrack.artist}
                    {ownerHandle ? ` · ${ownerHandle}` : ""}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {playlist.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={prevTrack}
                      aria-label="Previous track"
                      title="Previous track"
                      className="rounded-full p-1.5 text-neutral-300 transition hover:bg-white/10 hover:text-white"
                    >
                      <SkipBack className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={nextTrack}
                      aria-label="Next track"
                      title="Next track"
                      className="rounded-full p-1.5 text-neutral-300 transition hover:bg-white/10 hover:text-white"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}

                {playlist.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setQueueOpen((v) => !v)}
                    aria-label="Toggle playlist queue"
                    title="Open playlist"
                    className={`rounded-full p-1.5 transition ${
                      queueOpen
                        ? "bg-white/15 text-[var(--accent)]"
                        : "text-neutral-300 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <ListMusic className="h-3.5 w-3.5" />
                  </button>
                )}

                {spotifyEmbed && (
                  <button
                    type="button"
                    onClick={() => setMinimized((m) => !m)}
                    aria-label={minimized ? "Expand player" : "Minimize player"}
                    title={minimized ? "Show player" : "Minimize (keep playing)"}
                    className="rounded-full p-1.5 text-neutral-300 transition hover:bg-white/10 hover:text-white"
                  >
                    {minimized ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}

                {/* X BUTTON TO END MUSIC COMPLETELY */}
                <button
                  type="button"
                  onClick={stopMusic}
                  aria-label="End music"
                  title="End music"
                  className="rounded-full bg-white/8 p-1.5 text-neutral-300 transition hover:bg-red-500/25 hover:text-red-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Keep iframe mounted even when minimized so playback NEVER restarts or stops */}
            {spotifyEmbed && isPlaying && (
              <div
                className={
                  minimized
                    ? "h-0 overflow-hidden opacity-0"
                    : "border-t border-white/10 bg-black/45 px-2 pb-2 pt-1.5"
                }
              >
                <iframe
                  key={`${currentTrack.embedKind ?? "track"}-${currentTrack.spotifyId}`}
                  src={spotifyEmbed}
                  width="100%"
                  height={isSpotifyPlaylist ? "352" : "80"}
                  allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                  title={currentTrack.title}
                  className="block rounded-xl border-0"
                />
              </div>
            )}

            {currentTrack.audioUrl && (
              <audio
                ref={audioRef}
                src={currentTrack.audioUrl}
                autoPlay={isPlaying}
                onEnded={() => {
                  if (playlist.length > 1) nextTrack();
                  else setIsPlaying(false);
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                controls={!minimized}
                className={
                  minimized
                    ? "hidden"
                    : "block h-9 w-full border-t border-white/10 bg-black/40 px-2"
                }
              />
            )}
          </div>
        </div>
      )}
    </MusicContext.Provider>
  );
}

export function useMusicPlayer() {
  return useContext(MusicContext);
}
