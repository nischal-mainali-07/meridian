"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Camera,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type {
  ProfileInfo,
  ProfileNote,
  Track,
  ViewMode,
} from "@/shared/utils/types";
import { formatTimeLeft, isNoteActive } from "@/shared/utils/security";
import { buildSpotifyEmbedUrl } from "@/services/spotify/spotify-helper";

interface ProfileHeroProps {
  profile: ProfileInfo;
  viewMode: ViewMode;
  activeNote: ProfileNote | null;
  tracks: Track[];
  currentTrackId: string | null;
  isPlaying: boolean;
  onSelectTrack: (id: string) => void;
  onTogglePlay: () => void;
  onOpenAddMusic: () => void;
  onDeleteTrack: (id: string) => void;
  onOpenEditProfile: () => void;
  onQuickChangeAvatar: (e: ChangeEvent<HTMLInputElement>) => void;
  onOpenAddNoteOrStory: () => void;
  onClearNote: () => void;
}

export function ProfileHero({
  profile,
  viewMode,
  activeNote,
  tracks,
  currentTrackId,
  isPlaying,
  onSelectTrack,
  onTogglePlay,
  onOpenAddMusic,
  onDeleteTrack,
  onOpenEditProfile,
  onQuickChangeAvatar,
  onOpenAddNoteOrStory,
  onClearNote,
}: ProfileHeroProps) {
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [nowTs, setNowTs] = useState<number | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setNowTs(Date.now());
    const id = window.setInterval(() => setNowTs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const currentTrack = tracks.find((t) => t.id === currentTrackId) ?? tracks[0];
  const showNote = Boolean(
    activeNote && (nowTs === null ? activeNote.expiresAt > 0 : isNoteActive(activeNote.expiresAt, nowTs))
  );
  const spotifyEmbed =
    isPlaying && currentTrack?.spotifyId
      ? buildSpotifyEmbedUrl(currentTrack.spotifyId)
      : null;

  return (
    <div className="flex flex-col justify-between gap-6">
      {/* Status Pill */}
      <div className="inline-flex w-fit items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-300">
        <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
        Meridian Archive · Session Protected
      </div>

      {/* Avatar + 24h Note Cloud */}
      <div
        className={`relative flex flex-col gap-5 sm:flex-row sm:items-end ${
          showNote ? "mt-14" : "mt-2"
        }`}
      >
        <div className="relative w-fit shrink-0">
          {/* Floating 24h Note Cloud above the Avatar */}
          {showNote && activeNote && (
            <div className="glass-panel absolute -top-[76px] left-1/2 z-20 w-64 -translate-x-1/2 rounded-2xl border border-white/15 px-3.5 py-2.5 shadow-2xl sm:left-4 sm:translate-x-0">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs leading-snug text-white">
                  {activeNote.text}
                </p>
                {viewMode === "owner" && (
                  <button
                    type="button"
                    onClick={onClearNote}
                    aria-label="Remove note"
                    className="text-neutral-400 transition hover:text-white"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-wider text-neutral-400">
                <span className="flex min-w-0 items-center gap-1 truncate text-[var(--accent)]">
                  {activeNote.track ? (
                    <>
                      <Music className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate">{activeNote.track.title}</span>
                    </>
                  ) : (
                    "24h Note"
                  )}
                </span>
                <span className="shrink-0">
                  {nowTs !== null ? formatTimeLeft(activeNote.expiresAt, nowTs) : "24h"}
                </span>
              </div>
              <span className="absolute -bottom-1.5 left-8 h-3 w-3 rotate-45 border-b border-r border-white/15 bg-[#121318]" />
            </div>
          )}

          {/* Avatar Circle — click to change directly in Owner Mode */}
          <div className="group relative h-28 w-28 overflow-hidden rounded-full border-2 border-white/15 bg-neutral-900 shadow-2xl">
            {profile.avatarUrl && (
              <img
                src={profile.avatarUrl}
                alt={`${profile.name} profile avatar`}
                draggable={false}
                className="h-full w-full object-cover"
              />
            )}
            {viewMode === "owner" && (
              <>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={onQuickChangeAvatar}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  title="Change profile avatar"
                  aria-label="Change profile avatar"
                  className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/55 opacity-0 transition group-hover:opacity-100 focus:opacity-100"
                >
                  <Camera className="h-5 w-5 text-white" />
                  <span className="font-mono text-[9px] uppercase tracking-wider text-white">
                    Change
                  </span>
                </button>
              </>
            )}
          </div>

          {/* + Note / Story Trigger (Owner only) */}
          {viewMode === "owner" && (
            <button
              type="button"
              onClick={onOpenAddNoteOrStory}
              title="Add 24h note or story highlight"
              aria-label="Add 24h note or story highlight"
              className="absolute -bottom-1 -right-1 flex h-9 w-9 items-center justify-center rounded-full border-2 border-[#0b0c10] text-[#0b0c10] shadow-lg transition hover:scale-105"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
            </button>
          )}
        </div>

        {/* Name & Handle */}
        <div className="space-y-1">
          <h1 className="font-serif text-5xl font-medium tracking-tight text-white">
            {profile.name}
          </h1>
          <p
            className="font-mono text-xs uppercase tracking-[0.18em]"
            style={{ color: "var(--accent)" }}
          >
            {profile.handle} · {profile.role}
          </p>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="flex flex-wrap items-center gap-6 text-sm text-neutral-300">
        <span>
          <strong className="font-semibold text-white">
            {profile.postsCount}
          </strong>{" "}
          posts
        </span>
        <span>
          <strong className="font-semibold text-white">
            {profile.followersCount}
          </strong>{" "}
          followers
        </span>
        <span>
          <strong className="font-semibold text-white">
            {profile.followingCount}
          </strong>{" "}
          following
        </span>
      </div>

      {/* Bio */}
      <p className="max-w-xl text-base leading-relaxed text-neutral-300">
        {profile.bio}
      </p>

      {/* Primary Action */}
      {viewMode === "owner" && (
        <button
          type="button"
          onClick={onOpenEditProfile}
          className="flex w-full items-center justify-center gap-2 rounded-full py-3 text-sm font-semibold text-[#0b0c10] shadow-lg transition hover:brightness-110"
          style={{ backgroundColor: "var(--accent)" }}
        >
          <Pencil className="h-4 w-4" />
          Edit profile
        </button>
      )}

      {/* Single-Row Music Bar */}
      <div className="relative">
        <div className="glass-panel flex items-center gap-3 rounded-2xl px-3 py-2.5">
          <button
            type="button"
            onClick={
              currentTrack
                ? onTogglePlay
                : viewMode === "owner"
                ? onOpenAddMusic
                : undefined
            }
            aria-label={isPlaying ? "Pause music" : "Play music"}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#0b0c10] transition hover:scale-105"
            style={{ backgroundColor: "var(--accent)" }}
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 translate-x-0.5 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={
              viewMode === "owner"
                ? onOpenAddMusic
                : () => setPlaylistOpen((v) => !v)
            }
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <Music className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span className="truncate text-sm text-neutral-100">
              {currentTrack
                ? `${currentTrack.title} — ${currentTrack.artist}`
                : viewMode === "owner"
                ? "Add music — Spotify track link"
                : "No tracks added"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPlaylistOpen((v) => !v)}
            className="shrink-0 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-neutral-300 transition hover:bg-white/10 hover:text-white"
          >
            Playlist · {tracks.length}
          </button>

          {viewMode === "owner" && (
            <button
              type="button"
              onClick={onOpenAddMusic}
              aria-label="Add Spotify track"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 text-neutral-200 transition hover:bg-white/10"
            >
              <Plus className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Playlist Dropdown */}
        {playlistOpen && (
          <div className="glass-panel absolute left-0 right-0 top-full z-20 mt-2 rounded-2xl p-2 shadow-2xl">
            {tracks.length === 0 ? (
              <p className="px-3 py-2 text-xs text-neutral-400">
                No tracks saved yet.
              </p>
            ) : (
              <ul className="space-y-1">
                {tracks.map((track) => {
                  const active = track.id === currentTrack?.id;
                  return (
                    <li
                      key={track.id}
                      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm transition ${
                        active ? "bg-white/10 text-white" : "text-neutral-300 hover:bg-white/5"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTrack(track.id);
                          setPlaylistOpen(false);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <Music className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        <span className="truncate">{track.title}</span>
                        <span className="truncate text-xs text-neutral-400">
                          {track.artist}
                        </span>
                      </button>
                      {viewMode === "owner" && (
                        <button
                          type="button"
                          onClick={() => onDeleteTrack(track.id)}
                          aria-label={`Remove ${track.title}`}
                          className="rounded p-1 text-neutral-500 transition hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* Compact Spotify Embed when playing */}
        {spotifyEmbed && (
          <div className="mt-3 overflow-hidden rounded-xl border border-white/10 bg-black/40">
            <iframe
              src={spotifyEmbed}
              width="100%"
              height="80"
              allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
              loading="lazy"
              title="Spotify track preview"
              className="block border-0"
            />
          </div>
        )}
      </div>
    </div>
  );
}
