"use client";

import { memo, useState, type CSSProperties } from "react";
import {
  Bookmark,
  Check,
  Grid3X3,
  Lock,
  Pencil,
  Plus,
  Shuffle,
  Trash2,
  Wind,
} from "lucide-react";
import type {
  Album,
  DriftTheme,
  LayoutMode,
  ViewMode,
  VisionPhoto,
} from "@/shared/utils/types";
import { MAX_VISION_PHOTOS } from "@/shared/utils/security";
import { DRIFT_PRESETS } from "@/app/profile/theme/presets";
import { DriftCanvas } from "./DriftCanvas";

interface ArchivalTableProps {
  id?: string;
  ownerHandle: string;
  albums: Album[];
  activeAlbumId: string;
  photos: VisionPhoto[];
  totalPhotoCount: number;
  layoutMode: LayoutMode;
  driftEnabled: boolean;
  driftTheme: DriftTheme;
  protectedMode: boolean;
  showWatermark?: boolean;
  viewMode: ViewMode;
  onSelectAlbum: (albumId: string) => void;
  onOpenAddAlbum: () => void;
  onRenameAlbum: (album: Album) => void;
  onSetLayoutMode: (mode: LayoutMode) => void;
  onToggleDrift: () => void;
  onSetDriftTheme: (theme: DriftTheme) => void;
  onOpenAddPhoto: () => void;
  onEditPhoto: (photo: VisionPhoto) => void;
  onClearAllPhotos: () => void;
  onToggleBookmark: (photoId: string) => void;
  onDeletePhoto: (photoId: string) => void;
}

export const ArchivalTable = memo(function ArchivalTable({
  id,
  ownerHandle,
  albums,
  activeAlbumId,
  photos,
  totalPhotoCount,
  layoutMode,
  driftEnabled,
  driftTheme,
  protectedMode,
  showWatermark = true,
  viewMode,
  onSelectAlbum,
  onOpenAddAlbum,
  onRenameAlbum,
  onSetLayoutMode,
  onToggleDrift,
  onSetDriftTheme,
  onOpenAddPhoto,
  onEditPhoto,
  onClearAllPhotos,
  onToggleBookmark,
  onDeletePhoto,
}: ArchivalTableProps) {
  const [editMode, setEditMode] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const activeEditMode = viewMode === "owner" && editMode;
  const atLimit = totalPhotoCount >= MAX_VISION_PHOTOS;

  return (
    <section id={id} className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-serif text-4xl text-white">The Archival Table</h2>
          <p className="mt-1 text-sm text-neutral-400">
            Personal vision board organized by editable albums · capped at{" "}
            {MAX_VISION_PHOTOS} frames for speed &amp; security.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span
            className="font-mono text-xs uppercase tracking-[0.18em]"
            style={{ color: "var(--accent)" }}
          >
            {totalPhotoCount} / {MAX_VISION_PHOTOS} Photos
          </span>
          {viewMode === "owner" && (
            <button
              type="button"
              disabled={atLimit}
              onClick={onOpenAddPhoto}
              className="flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-[#0b0c10] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
              {atLimit ? "Limit Reached" : "Add photo"}
            </button>
          )}
        </div>
      </div>

      {/* Controls Bar: Editable Albums + Fixed/Messy + Drift Themes */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Album Tabs */}
        <div
          role="tablist"
          aria-label="Vision board albums"
          className="flex flex-wrap items-center gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeAlbumId === "all"}
            onClick={() => onSelectAlbum("all")}
            className={`rounded-full px-4 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] transition ${
              activeAlbumId === "all"
                ? "text-[#0b0c10] font-semibold"
                : "border border-white/10 bg-white/5 text-neutral-300 hover:text-white"
            }`}
            style={
              activeAlbumId === "all"
                ? { backgroundColor: "var(--accent)" }
                : undefined
            }
          >
            All
          </button>

          {albums.map((album) => {
            const active = activeAlbumId === album.id;
            return (
              <div key={album.id} className="group flex items-center">
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelectAlbum(album.id)}
                  className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] transition ${
                    active
                      ? "text-[#0b0c10] font-semibold"
                      : "border border-white/10 bg-white/5 text-neutral-300 hover:text-white"
                  }`}
                  style={
                    active ? { backgroundColor: "var(--accent)" } : undefined
                  }
                >
                  {album.name}
                  {viewMode === "owner" && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRenameAlbum(album);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.stopPropagation();
                          onRenameAlbum(album);
                        }
                      }}
                      title={`Rename "${album.name}" album`}
                      className={`rounded-full p-0.5 transition ${
                        active
                          ? "hover:bg-black/15"
                          : "opacity-60 hover:bg-white/15 hover:opacity-100"
                      }`}
                    >
                      <Pencil className="h-2.5 w-2.5" />
                    </span>
                  )}
                </button>
              </div>
            );
          })}

          {viewMode === "owner" && (
            <button
              type="button"
              onClick={onOpenAddAlbum}
              aria-label="Create new album"
              title="Create new album"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/5 text-neutral-200 transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Plus className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Layout & Drift Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Fixed / Messy */}
          <div className="flex items-center rounded-full border border-white/10 bg-white/5 p-0.5">
            <button
              type="button"
              onClick={() => onSetLayoutMode("fixed")}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-wider transition ${
                layoutMode === "fixed"
                  ? "bg-[var(--accent)] text-[#0b0c10] font-semibold"
                  : "text-neutral-300 hover:text-white"
              }`}
            >
              <Grid3X3 className="h-3 w-3" />
              Fixed
            </button>
            <button
              type="button"
              onClick={() => onSetLayoutMode("messy")}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-wider transition ${
                layoutMode === "messy"
                  ? "bg-[var(--accent)] text-[#0b0c10] font-semibold"
                  : "text-neutral-300 hover:text-white"
              }`}
            >
              <Shuffle className="h-3 w-3" />
              Messy
            </button>
          </div>

          {/* Drift Toggle */}
          <button
            type="button"
            onClick={onToggleDrift}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider transition ${
              driftEnabled
                ? "border-[var(--accent)]/60 bg-[var(--accent)]/15 text-[var(--accent)]"
                : "border-white/10 bg-white/5 text-neutral-400 hover:text-white"
            }`}
          >
            <Wind className="h-3 w-3" />
            {driftEnabled ? "Drifting" : "Paused"}
          </button>

          {/* Selectable Drift Theme (Water / Desert / Snow / Calm) */}
          <select
            aria-label="Drift theme"
            value={driftTheme}
            disabled={viewMode === "visitor"}
            onChange={(e) => onSetDriftTheme(e.target.value as DriftTheme)}
            className="rounded-full border border-white/10 bg-[#14161d] px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-neutral-200 outline-none focus:border-[var(--accent)] disabled:opacity-50"
          >
            {DRIFT_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                Drift: {preset.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Archival Canvas */}
      <div className="glass-panel relative min-h-[380px] overflow-hidden rounded-[28px] p-8 pb-20">
        <DriftCanvas theme={driftTheme} enabled={driftEnabled} />

        {/* Edit Mode helper bar */}
        {activeEditMode && (
          <div className="relative z-20 mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--accent)]/40 bg-black/55 px-4 py-3">
            <p className="text-xs text-neutral-200">
              <strong className="text-[var(--accent)]">Edit mode active:</strong>{" "}
              click any photo&apos;s pencil icon to replace its image, rename it,
              or move it to another album.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={atLimit}
                onClick={onOpenAddPhoto}
                className="rounded-full px-3 py-1.5 text-[11px] font-semibold text-[#0b0c10] disabled:opacity-45"
                style={{ backgroundColor: "var(--accent)" }}
              >
                + Upload photo
              </button>
              {totalPhotoCount > 0 &&
                (confirmClear ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClear(false);
                        onClearAllPhotos();
                      }}
                      className="rounded-full bg-red-500 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-red-400"
                    >
                      Confirm clear all
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="rounded-full border border-white/15 px-3 py-1.5 text-[11px] text-neutral-300 hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="rounded-full border border-red-400/40 bg-red-500/15 px-3 py-1.5 text-[11px] font-medium text-red-200 transition hover:bg-red-500/25"
                  >
                    Clear all photos
                  </button>
                ))}
            </div>
          </div>
        )}

        {/* Subtle Watermark Indicator in Protected Visitor Mode */}
        {protectedMode && viewMode === "visitor" && (
          <div className="relative z-10 mb-5 flex items-center gap-2 rounded-full border border-white/10 bg-black/40 px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-neutral-300 w-fit">
            <Lock className="h-3 w-3 text-[var(--accent)]" />
            Protected Vision Board · Copying &amp; Saving Deterred
          </div>
        )}

        {photos.length === 0 ? (
          <div className="relative z-10 flex h-64 flex-col items-center justify-center text-center">
            <p className="font-serif text-2xl text-neutral-300">
              This album is empty.
            </p>
            {viewMode === "owner" && (
              <button
                type="button"
                onClick={onOpenAddPhoto}
                className="mt-4 rounded-full border border-white/20 px-4 py-2 font-mono text-xs uppercase tracking-wider text-white transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                Add first photo
              </button>
            )}
          </div>
        ) : (
          <div
            className={`relative z-10 grid ${
              layoutMode === "fixed"
                ? "grid-cols-3 gap-3.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6"
                : "grid-cols-3 gap-x-5 gap-y-8 py-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6"
            }`}
          >
            {photos.map((photo, index) => {
              const albumName =
                albums.find((a) => a.id === photo.albumId)?.name ?? "Unfiled";
              const isMessy = layoutMode === "messy";
              const driftClass =
                driftEnabled && isMessy
                  ? index % 2 === 0
                    ? "card-drift-a"
                    : "card-drift-b"
                  : "";
              const cardStyle: CSSProperties = {
                "--card-tilt": isMessy ? `${photo.tiltDeg}deg` : "0deg",
                transform: isMessy
                  ? `rotate(${photo.tiltDeg}deg) translateY(${
                      index % 2 === 0 ? -4 : 8
                    }px)`
                  : undefined,
                animationDelay: `${(index % 5) * 0.45}s`,
              } as CSSProperties;

              return (
                <article
                  key={photo.id}
                  style={cardStyle}
                  className={`group relative overflow-hidden rounded-xl border border-white/12 bg-[#12141b]/95 p-1.5 shadow-lg transition-transform duration-300 hover:z-20 hover:border-white/35 ${driftClass} ${
                    isMessy ? "hover:!rotate-0 hover:scale-[1.06]" : "hover:scale-[1.03]"
                  }`}
                >
                  <div className="relative aspect-square overflow-hidden rounded-lg bg-neutral-900">
                    <img
                      src={photo.imageUrl}
                      alt={photo.title || `${ownerHandle} photo`}
                      draggable={false}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />

                    {/* Subtle diagonal watermark for protected visitor views */}
                    {showWatermark && viewMode === "visitor" && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/5"
                      >
                        <span className="-rotate-24 select-none font-mono text-[8px] uppercase tracking-[0.2em] text-white/35">
                          {ownerHandle}
                        </span>
                      </div>
                    )}

                    {/* Card number */}
                    <span className="absolute left-1.5 top-1.5 rounded-full bg-black/75 px-1.5 py-0.5 font-mono text-[8px] tracking-widest text-neutral-200">
                      {String(index + 1).padStart(2, "0")}
                    </span>

                    {/* Owner Actions: Edit, Bookmark, Delete */}
                    {viewMode === "owner" && (
                      <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEditPhoto(photo)}
                          aria-label={`Edit or replace ${photo.title || "photo"}`}
                          title="Replace image, edit title, or move album"
                          className={`flex h-6 w-6 items-center justify-center rounded-full bg-black/80 text-white transition hover:text-[var(--accent)] ${
                            activeEditMode ? "flex ring-1 ring-[var(--accent)]" : "hidden group-hover:flex"
                          }`}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleBookmark(photo.id)}
                          aria-label={
                            photo.bookmarked ? "Remove bookmark" : "Bookmark photo"
                          }
                          className={`flex h-6 w-6 items-center justify-center rounded-full transition ${
                            photo.bookmarked
                              ? "text-[#0b0c10]"
                              : "bg-black/75 text-neutral-300 hover:text-white"
                          }`}
                          style={
                            photo.bookmarked
                              ? { backgroundColor: "var(--accent)" }
                              : undefined
                          }
                        >
                          <Bookmark className="h-3 w-3 fill-current" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePhoto(photo.id)}
                          aria-label={`Delete ${photo.title || "photo"}`}
                          className={`h-6 w-6 items-center justify-center rounded-full bg-black/80 text-neutral-300 transition hover:text-red-400 ${
                            activeEditMode ? "flex" : "hidden group-hover:flex"
                          }`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}

                    {/* Read-only bookmark indicator for Visitors */}
                    {viewMode === "visitor" && photo.bookmarked && (
                      <span
                        className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full text-[#0b0c10]"
                        style={{ backgroundColor: "var(--accent)" }}
                      >
                        <Bookmark className="h-2.5 w-2.5 fill-current" />
                      </span>
                    )}
                  </div>

                  {/* Compact Metadata (Title & Location render only when provided) */}
                  <div className="mt-1.5 px-0.5 pb-0.5">
                    {photo.title && (
                      <p className="truncate font-serif text-sm leading-tight text-white">
                        {photo.title}
                      </p>
                    )}
                    <div className="mt-0.5 flex items-center justify-between gap-1">
                      <span className="truncate font-mono text-[8px] uppercase tracking-[0.12em] text-neutral-400">
                        {photo.location}
                      </span>
                      <span className="shrink-0 truncate font-mono text-[8px] uppercase tracking-wider text-[var(--accent)]">
                        {albumName}
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {/* Signature Floating Bottom-Right EDIT Pill (Owner Mode only) */}
        {viewMode === "owner" && (
          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            className="absolute bottom-5 right-5 z-20 flex items-center gap-2 rounded-full border border-white/20 px-5 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-[#0b0c10] shadow-xl transition hover:scale-105"
            style={{ backgroundColor: "var(--accent)" }}
          >
            {activeEditMode ? (
              <>
                <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                Done
              </>
            ) : (
              <>
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </>
            )}
          </button>
        )}
      </div>
    </section>
  );
});
