"use client";

import { memo } from "react";
import { ChevronLeft, ChevronRight, Palette, Pencil } from "lucide-react";
import type { Postcard, ViewMode } from "@/shared/utils/types";

interface PostcardDeckProps {
  postcards: Postcard[];
  activeIndex: number;
  viewMode: ViewMode;
  onChangeIndex: (nextIndex: number) => void;
  onEditActivePostcard: () => void;
}

export const PostcardDeck = memo(function PostcardDeck({
  postcards,
  activeIndex,
  viewMode,
  onChangeIndex,
  onEditActivePostcard,
}: PostcardDeckProps) {
  const total = postcards.length;
  const prev = () => onChangeIndex((activeIndex - 1 + total) % total);
  const next = () => onChangeIndex((activeIndex + 1) % total);

  const visibleOrder = [0, 1, 2]
    .filter((offset) => offset < total)
    .map((offset) => ({
      offset,
      index: (activeIndex + offset) % total,
      card: postcards[(activeIndex + offset) % total],
    }))
    .reverse();

  return (
    <div className="flex flex-col items-center">
      {/* Stacked Deck Stage */}
      <div className="relative h-[420px] w-full max-w-[400px]">
        {visibleOrder.map(({ offset, index, card }) => {
          const isFront = offset === 0;
          const rotate = offset === 0 ? 0 : offset === 1 ? 6 : -5;
          const translateX = offset === 0 ? 0 : offset === 1 ? 24 : -20;
          const translateY = offset * 12;
          const scale = 1 - offset * 0.05;

          return (
            <button
              key={card.id}
              type="button"
              onClick={isFront ? next : () => onChangeIndex(index)}
              aria-label={
                isFront
                  ? `${card.title || "Postcard"} — click to flip to next postcard`
                  : `Bring ${card.title || "postcard"} to front`
              }
              style={{
                transform: `translate3d(${translateX}px, ${translateY}px, 0) rotate(${rotate}deg) scale(${scale})`,
                zIndex: 10 - offset,
              }}
              className="group absolute inset-0 overflow-hidden rounded-[26px] border border-white/15 bg-[#121318] text-left shadow-[0_30px_70px_rgba(0,0,0,0.65)] transition duration-500 ease-out hover:border-white/30"
            >
              <img
                src={card.imageUrl}
                alt={card.title || "Postcard"}
                draggable={false}
                decoding="async"
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />

              {/* Top-left theme swatch indicator */}
              <span
                className="absolute left-4 top-4 flex items-center gap-2 rounded-full border border-white/20 bg-black/70 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-white"
              >
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: card.accentColor }}
                />
                {String(index + 1).padStart(2, "0")}
              </span>

              {/* Top-right direct Edit photo & color button in Owner Mode */}
              {isFront && viewMode === "owner" && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditActivePostcard();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.stopPropagation();
                      e.preventDefault();
                      onEditActivePostcard();
                    }
                  }}
                  className="absolute right-4 top-4 flex items-center gap-1.5 rounded-full border border-white/25 bg-black/75 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-white transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <Pencil className="h-3 w-3 text-[var(--accent)]" />
                  Change photo
                </span>
              )}

              {/* Bottom caption */}
              <div className="absolute bottom-5 left-5 right-5 flex items-end justify-between gap-3">
                <div>
                  {card.location && (
                    <p
                      className="font-mono text-[10px] uppercase tracking-[0.2em]"
                      style={{ color: card.accentColor }}
                    >
                      {card.location}
                    </p>
                  )}
                  {card.title && (
                    <h2 className="font-serif text-3xl text-white">
                      {card.title}
                    </h2>
                  )}
                </div>
                {isFront && viewMode === "visitor" && (
                  <span className="rounded-full border border-white/20 bg-black/70 px-2.5 py-1 font-mono text-[9px] uppercase tracking-widest text-neutral-200">
                    <Palette className="mr-1 inline h-3 w-3 text-[var(--accent)]" />
                    Preview
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Controls Row */}
      <div className="mt-7 flex w-full max-w-[400px] items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={prev}
            aria-label="Previous postcard"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/5 text-white transition hover:bg-white/15"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[64px] text-center font-mono text-xs tracking-[0.2em] text-neutral-300">
            {String(activeIndex + 1).padStart(2, "0")} /{" "}
            {String(total).padStart(2, "0")}
          </span>
          <button
            type="button"
            onClick={next}
            aria-label="Next postcard"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/5 text-white transition hover:bg-white/15"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {viewMode === "owner" ? (
          <button
            type="button"
            onClick={onEditActivePostcard}
            className="flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-white transition hover:border-[var(--accent)]/60 hover:bg-[var(--accent)]/15"
          >
            <Pencil className="h-3.5 w-3.5 text-[var(--accent)]" />
            Edit card &amp; color
          </button>
        ) : (
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-neutral-400">
            Flip to preview owner colors
          </p>
        )}
      </div>
    </div>
  );
});
