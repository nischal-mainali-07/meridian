"use client";

import { memo } from "react";
import { Play, Plus, X } from "lucide-react";
import type { StoryHighlight, ViewMode } from "@/shared/utils/types";

interface StoryBarProps {
  highlights: StoryHighlight[];
  viewMode: ViewMode;
  onAddStory: () => void;
  onSelectHighlight: (highlight: StoryHighlight) => void;
  onDeleteHighlight: (id: string) => void;
}

export const StoryBar = memo(function StoryBar({
  highlights,
  viewMode,
  onAddStory,
  onSelectHighlight,
  onDeleteHighlight,
}: StoryBarProps) {
  return (
    <section
      aria-label="Story highlights"
      className="glass-panel rounded-2xl px-5 py-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-neutral-400">
          Story Highlights
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-neutral-500">
          {highlights.length} pinned · photos &amp; videos
        </span>
      </div>

      {/* Horizontal scrollable highlight strip */}
      <div className="highlights-scroll flex items-start gap-5 overflow-x-auto pb-2">
        {viewMode === "owner" && (
          <button
            type="button"
            onClick={onAddStory}
            className="group flex shrink-0 flex-col items-center gap-2"
          >
            <span className="flex h-16 w-16 items-center justify-center rounded-full border border-dashed border-white/30 bg-white/5 text-neutral-200 transition group-hover:border-[var(--accent)] group-hover:text-[var(--accent)]">
              <Plus className="h-5 w-5" />
            </span>
            <span className="max-w-[72px] truncate text-xs text-neutral-300">
              Add story
            </span>
          </button>
        )}

        {highlights.map((hl) => {
          const isVideo = hl.mediaKind === "video";
          return (
            <div key={hl.id} className="group relative shrink-0">
              <button
                type="button"
                onClick={() => onSelectHighlight(hl)}
                className="flex flex-col items-center gap-2"
              >
                <span
                  className="relative h-16 w-16 overflow-hidden rounded-full p-[2px] transition group-hover:scale-105"
                  style={{
                    background: `linear-gradient(135deg, var(--accent), rgba(255,255,255,0.22))`,
                  }}
                >
                  {isVideo ? (
                    <>
                      <video
                        src={hl.imageUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="h-full w-full rounded-full border-2 border-[#0b0c10] object-cover"
                      />
                      <span className="pointer-events-none absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/80 text-white">
                        <Play className="h-2.5 w-2.5 fill-current text-[var(--accent)]" />
                      </span>
                    </>
                  ) : (
                    <img
                      src={hl.imageUrl}
                      alt={hl.label || "Story highlight"}
                      draggable={false}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full rounded-full border-2 border-[#0b0c10] object-cover"
                    />
                  )}
                </span>
                {hl.label && (
                  <span className="max-w-[72px] truncate text-xs text-neutral-300 group-hover:text-white">
                    {hl.label}
                  </span>
                )}
              </button>

              {viewMode === "owner" && (
                <button
                  type="button"
                  onClick={() => onDeleteHighlight(hl.id)}
                  aria-label={`Remove ${hl.label || "story"} highlight`}
                  className="absolute -right-1 -top-1 hidden h-5 w-5 items-center justify-center rounded-full bg-black/85 text-neutral-300 transition hover:text-red-400 group-hover:flex"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
});
