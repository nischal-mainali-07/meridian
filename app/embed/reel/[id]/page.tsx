import Link from "next/link";
import { Lock, Play } from "lucide-react";
import { canViewUserContent, getDb } from "@/services/database-auth/local-db";

export default async function ReelEmbedPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const db = getDb();

  const reel = db
    .prepare(
      `SELECT r.id, r.owner_id, r.author_handle, r.author_avatar, r.media_url, r.media_kind,
              r.caption, r.location, r.duration_sec, u.avatar_url AS live_avatar
       FROM reels r
       LEFT JOIN users u ON u.id = r.owner_id
       WHERE r.id = ?`
    )
    .get(id) as
    | {
        id: string;
        owner_id: string;
        author_handle: string;
        author_avatar: string;
        live_avatar: string | null;
        media_url: string;
        media_kind: string;
        caption: string;
        location: string;
        duration_sec: number;
      }
    | undefined;

  if (!reel) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-[#0c0d10] p-6 text-center text-sm text-neutral-400">
        Reel unavailable.
      </div>
    );
  }

  const isPublic = canViewUserContent(db, "", reel.owner_id);
  if (!isPublic) {
    return (
      <div className="flex h-screen w-full flex-col items-center justify-center gap-2 bg-[#0c0d10] p-6 text-center">
        <Lock className="h-6 w-6 text-[#eb6a52]" />
        <p className="font-serif text-xl text-white">Private Reel</p>
        <p className="text-xs text-neutral-400">
          Sign in and follow {reel.author_handle} on Meridian to view this reel.
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-screen w-full overflow-hidden bg-black text-white">
      {reel.media_kind === "video" ? (
        <video
          src={reel.media_url}
          controls
          loop
          playsInline
          className="h-full w-full object-cover"
        />
      ) : (
        <img
          src={reel.media_url}
          alt={reel.caption || reel.author_handle}
          className="h-full w-full object-cover"
        />
      )}

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/35" />

      <div className="absolute left-4 right-4 top-4 flex items-center justify-between">
        <span className="flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-1 font-mono text-[10px] text-white">
          <Play className="h-2.5 w-2.5 fill-current text-[#eb6a52]" />
          {reel.duration_sec}s · Meridian
        </span>
      </div>

      <div className="absolute bottom-4 left-4 right-4 space-y-1.5">
        <Link
          href={`/feed?reel=${encodeURIComponent(reel.id)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 text-sm font-semibold text-white hover:underline"
        >
          <img
            src={reel.live_avatar || reel.author_avatar}
            alt={reel.author_handle}
            className="h-7 w-7 rounded-full object-cover ring-1 ring-white/30"
          />
          {reel.author_handle}
        </Link>
        {reel.caption && <p className="line-clamp-2 text-xs text-neutral-100">{reel.caption}</p>}
      </div>
    </div>
  );
}
