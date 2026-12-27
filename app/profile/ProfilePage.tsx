"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { useRouter } from "next/navigation";
import { Lock, MessageSquare, Plus, Trash2, Upload, UserPlus } from "lucide-react";
import { AppShell } from "@/shared/components/AppShell";
import { useMoodTheme } from "@/shared/context/ThemeContext";
import { PrivacyShield } from "@/shared/components/PrivacyShield";
import { Modal } from "@/shared/components/Modal";
import {
  MAX_VISION_PHOTOS,
  NOTE_DURATION_MS,
  deriveDarkGlow,
  sanitizeHexColor,
  sanitizeImageUrl,
  sanitizeText,
} from "@/shared/utils/security";
import type {
  Album,
  DriftTheme,
  LayoutMode,
  Postcard,
  ProfileInfo,
  ProfileNote,
  StoryHighlight,
  Track,
  ViewMode,
  VisionPhoto,
} from "@/shared/utils/types";
import { extractSpotifyTrackId } from "@/services/spotify/spotify-helper";
import { COLOR_SWATCHES } from "@/app/profile/theme/presets";
import { ProfileHero } from "./components/ProfileHero";
import { PostcardDeck } from "./components/PostcardDeck";
import { StoryBar } from "./components/StoryBar";
import { ArchivalTable } from "./components/ArchivalTable";

const EMPTY_PROFILE: ProfileInfo = {
  name: "",
  handle: "",
  role: "CREATOR",
  bio: "",
  avatarUrl: "",
  postsCount: 0,
  followersCount: "0",
  followingCount: 0,
  protectedMode: true,
};

const FALLBACK_POSTCARD: Postcard = {
  id: "pc-fallback",
  title: "Crimson Dusk",
  location: "ARCHIVE",
  imageUrl:
    "https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=900&q=80",
  accentColor: "#eb6a52",
  glowColor: "#6e2920",
};

type ActiveModal =
  | null
  | { type: "editProfile" }
  | { type: "editPostcard" }
  | { type: "addMusic" }
  | { type: "addNoteOrStory" }
  | { type: "viewHighlight"; highlight: StoryHighlight }
  | { type: "addAlbum" }
  | { type: "renameAlbum"; album: Album }
  | { type: "addPhoto" }
  | { type: "editPhoto"; photo: VisionPhoto };

function uid(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function ProfilePage({ targetHandle }: { targetHandle?: string } = {}) {
  const router = useRouter();
  const { setMoodTheme, restorePersistedTheme } = useMoodTheme();

  const [viewMode, setViewMode] = useState<ViewMode>("visitor");
  const [isFollowingProfile, setIsFollowingProfile] = useState(false);
  const [isPrivateLocked, setIsPrivateLocked] = useState(false);
  const [showWatermark, setShowWatermark] = useState(true);
  const [profile, setProfile] = useState<ProfileInfo>(EMPTY_PROFILE);
  const [postcards, setPostcards] = useState<Postcard[]>([]);
  const [activeCardIndex, setActiveCardIndex] = useState(0);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [note, setNote] = useState<ProfileNote | null>(null);
  const [highlights, setHighlights] = useState<StoryHighlight[]>([]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [activeAlbumId, setActiveAlbumId] = useState("all");
  const [photos, setPhotos] = useState<VisionPhoto[]>([]);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("messy");
  const [driftEnabled, setDriftEnabled] = useState(true);
  const [driftTheme, setDriftTheme] = useState<DriftTheme>("water");
  const [modal, setModal] = useState<ActiveModal>(null);
  const [hydrated, setHydrated] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [isServerOwner, setIsServerOwner] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const isServerOwnerRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    isServerOwnerRef.current = isServerOwner;
  }, [isServerOwner]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (!isServerOwnerRef.current) {
        restorePersistedTheme();
      }
    };
  }, [restorePersistedTheme]);

  // Load real profile from SQLite backend
  useEffect(() => {
    let active = true;
    const url = targetHandle
      ? `/api/profile?handle=${encodeURIComponent(targetHandle)}`
      : "/api/profile";

    setHydrated(false);
    setIsDirty(false);
    setNotFound(false);

    fetch(url)
      .then((r) => {
        if (r.status === 401) {
          router.push("/login");
          return null;
        }
        if (r.status === 404) {
          if (active) setNotFound(true);
          return null;
        }
        return r.json();
      })
      .then(
        (
          d: {
            ok: boolean;
            ownerId?: string;
            isAuthenticatedOwner?: boolean;
            isFollowing?: boolean;
            isPrivateLocked?: boolean;
            showWatermark?: boolean;
            profile?: ProfileInfo;
            postcards?: Postcard[];
            tracks?: Track[];
            note?: ProfileNote | null;
            highlights?: StoryHighlight[];
            albums?: Album[];
            photos?: VisionPhoto[];
            layoutMode?: LayoutMode;
            driftEnabled?: boolean;
            driftTheme?: DriftTheme;
          } | null
        ) => {
          if (!active || !d?.ok) return;
          if (d.ownerId) setOwnerId(d.ownerId);
          const ownerFlag = Boolean(d.isAuthenticatedOwner);
          setIsServerOwner(ownerFlag);
          isServerOwnerRef.current = ownerFlag;
          setViewMode(ownerFlag ? "owner" : "visitor");
          setIsFollowingProfile(Boolean(d.isFollowing));
          setIsPrivateLocked(Boolean(d.isPrivateLocked));
          setShowWatermark(d.showWatermark ?? true);
          if (d.profile) setProfile(d.profile);
          setPostcards(Array.isArray(d.postcards) ? d.postcards : []);
          setActiveCardIndex(0);
          const loadedTracks = Array.isArray(d.tracks) ? d.tracks : [];
          setTracks(loadedTracks);
          setCurrentTrackId(loadedTracks[0]?.id ?? null);
          setIsPlaying(false);
          setNote(d.note ?? null);
          setHighlights(Array.isArray(d.highlights) ? d.highlights : []);
          setAlbums(Array.isArray(d.albums) ? d.albums : []);
          setActiveAlbumId("all");
          setPhotos(Array.isArray(d.photos) ? d.photos : []);
          if (d.layoutMode) setLayoutMode(d.layoutMode);
          if (typeof d.driftEnabled === "boolean") setDriftEnabled(d.driftEnabled);
          if (d.driftTheme) setDriftTheme(d.driftTheme);
        }
      )
      .catch(() => {})
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, [targetHandle, router]);

  // Save changes to SQLite ONLY after the owner actually edits state (`isDirty === true`)
  useEffect(() => {
    if (!hydrated || !isDirty || !isServerOwner || viewMode !== "owner") return;
    const timer = window.setTimeout(() => {
      fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerId,
          profile,
          postcards,
          tracks,
          note,
          highlights,
          albums,
          photos,
          layoutMode,
          driftEnabled,
          driftTheme,
        }),
      })
        .then((r) => {
          if (r.ok) setIsDirty(false);
        })
        .catch(() => {});
    }, 450);
    return () => window.clearTimeout(timer);
  }, [
    hydrated,
    isDirty,
    isServerOwner,
    ownerId,
    viewMode,
    profile,
    postcards,
    tracks,
    note,
    highlights,
    albums,
    photos,
    layoutMode,
    driftEnabled,
    driftTheme,
  ]);

  // Local form states (reset whenever a modal opens)
  const [formName, setFormName] = useState("");
  const [formBio, setFormBio] = useState("");
  const [formRole, setFormRole] = useState("");
  const [formAvatar, setFormAvatar] = useState("");
  const [formTitle, setFormTitle] = useState("");
  const [formLocation, setFormLocation] = useState("");
  const [formImage, setFormImage] = useState("");
  const [formColor, setFormColor] = useState("#eb6a52");
  const [formTrackUrl, setFormTrackUrl] = useState("");
  const [formArtist, setFormArtist] = useState("");
  const [formNoteMode, setFormNoteMode] = useState<"note" | "story">("note");
  const [formAlbumId, setFormAlbumId] = useState("");

  const displayedPostcards = postcards.length > 0 ? postcards : [FALLBACK_POSTCARD];
  const safeCardIdx = Math.min(activeCardIndex, displayedPostcards.length - 1);
  const activeCard = displayedPostcards[safeCardIdx] ?? FALLBACK_POSTCARD;

  // Apply mood color once real profile data has hydrated; persist to localStorage ONLY for owner
  useEffect(() => {
    if (!hydrated || postcards.length === 0) return;
    const card = postcards[Math.min(activeCardIndex, postcards.length - 1)];
    if (card) {
      setMoodTheme(card.accentColor, card.glowColor, { persist: isServerOwner });
    }
  }, [hydrated, postcards, activeCardIndex, isServerOwner, setMoodTheme]);

  const filteredPhotos = useMemo(
    () =>
      activeAlbumId === "all"
        ? photos
        : photos.filter((p) => p.albumId === activeAlbumId),
    [activeAlbumId, photos]
  );

  const handleToggleDrift = useCallback(() => {
    setDriftEnabled((v) => !v);
    if (isServerOwner) setIsDirty(true);
  }, [isServerOwner]);

  const handleSetLayoutMode = useCallback(
    (mode: LayoutMode) => {
      setLayoutMode(mode);
      if (isServerOwner) setIsDirty(true);
    },
    [isServerOwner]
  );

  const handleSetDriftTheme = useCallback(
    (theme: DriftTheme) => {
      setDriftTheme(theme);
      if (isServerOwner) setIsDirty(true);
    },
    [isServerOwner]
  );

  const handleToggleBookmark = useCallback((id: string) => {
    setPhotos((prev) =>
      prev.map((p) => (p.id === id ? { ...p, bookmarked: !p.bookmarked } : p))
    );
    setIsDirty(true);
  }, []);

  const handleDeletePhoto = useCallback((id: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
    setIsDirty(true);
  }, []);

  const handleClearAllPhotos = useCallback(() => {
    setPhotos([]);
    setActiveAlbumId("all");
    setIsDirty(true);
  }, []);

  const handleOpenEditPhoto = useCallback(
    (photo: VisionPhoto) => {
      if (viewMode !== "owner") return;
      setFormTitle(photo.title);
      setFormLocation(photo.location);
      setFormImage(photo.imageUrl);
      setFormAlbumId(photo.albumId);
      setModal({ type: "editPhoto", photo });
    },
    [viewMode]
  );

  const uploadImageFile = useCallback(
    async (file: File): Promise<string | null> => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        showToast("Please choose a JPG, PNG, or WebP image.");
        return null;
      }
      if (file.size > 10 * 1024 * 1024) {
        showToast("Please keep images under 10 MB.");
        return null;
      }
      const form = new FormData();
      form.append("file", file);
      try {
        const res = await fetch("/api/media/upload", { method: "POST", body: form });
        const data = (await res.json()) as { ok: boolean; url?: string; message?: string };
        if (data.ok && data.url) return data.url;
        showToast(data.message ?? "Upload failed. Please sign in as owner.");
        return null;
      } catch {
        showToast("Could not reach media upload server.");
        return null;
      }
    },
    [showToast]
  );

  const handleQuickChangeAvatar = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      if (viewMode !== "owner") return;
      const file = e.target.files?.[0];
      if (!file) return;
      uploadImageFile(file).then((url) => {
        if (url) {
          setProfile((prev) => ({ ...prev, avatarUrl: url }));
          setIsDirty(true);
          showToast("Avatar updated");
        }
      });
      e.target.value = "";
    },
    [viewMode, uploadImageFile, showToast]
  );

  const handleFilePick = (
    e: ChangeEvent<HTMLInputElement>,
    onDone: (url: string) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadImageFile(file).then((url) => {
      if (url) onDone(url);
    });
    e.target.value = "";
  };

  const openEditProfile = () => {
    if (viewMode !== "owner") return;
    setFormName(profile.name);
    setFormRole(profile.role);
    setFormBio(profile.bio);
    setFormAvatar(profile.avatarUrl);
    setModal({ type: "editProfile" });
  };

  const openEditPostcard = () => {
    if (viewMode !== "owner") return;
    setFormTitle(activeCard.title);
    setFormLocation(activeCard.location);
    setFormImage(activeCard.imageUrl);
    setFormColor(activeCard.accentColor);
    setModal({ type: "editPostcard" });
  };

  const openAddMusic = () => {
    if (viewMode !== "owner") return;
    setFormTitle("");
    setFormArtist("");
    setFormTrackUrl("");
    setModal({ type: "addMusic" });
  };

  const openAddNoteOrStory = () => {
    if (viewMode !== "owner") return;
    setFormNoteMode("note");
    setFormTitle("");
    setFormLocation("");
    setFormImage("");
    setModal({ type: "addNoteOrStory" });
  };

  const openAddPhoto = () => {
    if (viewMode !== "owner" || photos.length >= MAX_VISION_PHOTOS) return;
    setFormTitle("");
    setFormLocation("");
    setFormImage("");
    setFormAlbumId(activeAlbumId === "all" ? albums[0]?.id ?? "" : activeAlbumId);
    setModal({ type: "addPhoto" });
  };

  const saveProfile = () => {
    setProfile((prev) => ({
      ...prev,
      name: sanitizeText(formName, 40) || prev.name,
      role: sanitizeText(formRole, 28).toUpperCase() || prev.role,
      bio: sanitizeText(formBio, 200),
      avatarUrl: sanitizeImageUrl(formAvatar, prev.avatarUrl),
    }));
    setIsDirty(true);
    setModal(null);
  };

  const savePostcard = () => {
    const safeColor = sanitizeHexColor(formColor, activeCard.accentColor);
    if (postcards.length === 0) {
      setPostcards([
        {
          id: uid("pc"),
          title: sanitizeText(formTitle, 32) || activeCard.title,
          location: sanitizeText(formLocation, 24).toUpperCase() || activeCard.location,
          imageUrl: sanitizeImageUrl(formImage, activeCard.imageUrl),
          accentColor: safeColor,
          glowColor: deriveDarkGlow(safeColor),
        },
      ]);
    } else {
      setPostcards((prev) =>
        prev.map((card, idx) =>
          idx === safeCardIdx
            ? {
                ...card,
                title: sanitizeText(formTitle, 32) || card.title,
                location:
                  sanitizeText(formLocation, 24).toUpperCase() || card.location,
                imageUrl: sanitizeImageUrl(formImage, card.imageUrl),
                accentColor: safeColor,
                glowColor: deriveDarkGlow(safeColor),
              }
            : card
        )
      );
    }
    setIsDirty(true);
    setModal(null);
  };

  const addNewPostcard = () => {
    if (postcards.length >= 12) {
      showToast("Maximum 12 postcards in deck.");
      return;
    }
    const safeColor = sanitizeHexColor(formColor, "#5a9ef5");
    const safeImg = sanitizeImageUrl(formImage, activeCard.imageUrl);
    const nextCard: Postcard = {
      id: uid("pc"),
      title: sanitizeText(formTitle, 32) || "New Postcard",
      location: sanitizeText(formLocation, 24).toUpperCase() || "ARCHIVE",
      imageUrl: safeImg,
      accentColor: safeColor,
      glowColor: deriveDarkGlow(safeColor),
    };
    const nextList = [...(postcards.length > 0 ? postcards : [activeCard]), nextCard];
    setPostcards(nextList);
    setActiveCardIndex(nextList.length - 1);
    setIsDirty(true);
    setModal(null);
    showToast("Added new postcard to deck");
  };

  const deleteActivePostcard = () => {
    if (postcards.length <= 1) return;
    setPostcards((prev) => prev.filter((_, idx) => idx !== safeCardIdx));
    setActiveCardIndex((prev) => Math.max(0, prev - 1));
    setIsDirty(true);
    setModal(null);
    showToast("Postcard removed from deck");
  };

  const saveMusic = () => {
    if (viewMode !== "owner") return;
    const title = sanitizeText(formTitle, 48);
    if (!title) return;
    const newTrack: Track = {
      id: uid("tr"),
      title,
      artist: sanitizeText(formArtist, 40) || "Spotify Track",
      spotifyId: extractSpotifyTrackId(formTrackUrl) ?? undefined,
    };
    setTracks((prev) => [newTrack, ...prev]);
    setCurrentTrackId(newTrack.id);
    setIsPlaying(Boolean(newTrack.spotifyId));
    setIsDirty(true);
    setModal(null);
  };

  const saveNoteOrStory = () => {
    if (formNoteMode === "note") {
      const text = sanitizeText(formTitle, 80);
      if (!text) return;
      const now = Date.now();
      const matchedTrack = tracks.find((t) => t.id === currentTrackId) ?? tracks[0];
      setNote({
        id: uid("note"),
        text,
        track: matchedTrack,
        createdAt: now,
        expiresAt: now + NOTE_DURATION_MS,
      });
      setIsDirty(true);
    } else {
      const label = sanitizeText(formTitle, 20);
      const imageUrl = sanitizeImageUrl(formImage);
      if (!label || !imageUrl) {
        showToast("Enter a highlight label and cover photo.");
        return;
      }
      setHighlights((prev) => [
        ...prev,
        {
          id: uid("hl"),
          label,
          imageUrl,
          caption: sanitizeText(formLocation, 80),
        },
      ]);
      setIsDirty(true);
    }
    setModal(null);
  };

  const saveAlbum = () => {
    const name = sanitizeText(formTitle, 24);
    if (!name) return;
    const id = uid("alb");
    setAlbums((prev) => [...prev, { id, name }]);
    setActiveAlbumId(id);
    setIsDirty(true);
    setModal(null);
  };

  const saveRenameAlbum = (albumId: string) => {
    const name = sanitizeText(formTitle, 24);
    if (!name) return;
    setAlbums((prev) =>
      prev.map((a) => (a.id === albumId ? { ...a, name } : a))
    );
    setIsDirty(true);
    setModal(null);
  };

  const deleteAlbum = (albumId: string) => {
    if (albums.length <= 1) return;
    const remaining = albums.filter((a) => a.id !== albumId);
    const fallbackAlbumId = remaining[0].id;
    setAlbums(remaining);
    setPhotos((prev) =>
      prev.map((p) => (p.albumId === albumId ? { ...p, albumId: fallbackAlbumId } : p))
    );
    if (activeAlbumId === albumId) setActiveAlbumId("all");
    setIsDirty(true);
    setModal(null);
    showToast("Album deleted");
  };

  const saveEditedPhoto = (photoId: string) => {
    const title = sanitizeText(formTitle, 40);
    const imageUrl = sanitizeImageUrl(formImage);
    if (!title || !imageUrl) return;
    setPhotos((prev) =>
      prev.map((p) =>
        p.id === photoId
          ? {
              ...p,
              title,
              location: sanitizeText(formLocation, 28) || "Archive",
              albumId: formAlbumId || p.albumId,
              imageUrl,
            }
          : p
      )
    );
    setIsDirty(true);
    setModal(null);
  };

  const savePhoto = () => {
    if (photos.length >= MAX_VISION_PHOTOS) return;
    const title = sanitizeText(formTitle, 40);
    const imageUrl = sanitizeImageUrl(formImage);
    if (!title || !imageUrl) {
      showToast("Add a photo title and image first.");
      return;
    }
    let targetAlbumId = formAlbumId || albums[0]?.id;
    if (!targetAlbumId) {
      targetAlbumId = uid("alb");
      setAlbums([{ id: targetAlbumId, name: "Highlights" }]);
    }
    const tiltDeg = Number((((photos.length * 17) % 7) - 3).toFixed(1));
    setPhotos((prev) => [
      {
        id: uid("ph"),
        title,
        location: sanitizeText(formLocation, 28) || "Archive",
        albumId: targetAlbumId,
        imageUrl,
        bookmarked: false,
        tiltDeg,
      },
      ...prev,
    ]);
    setIsDirty(true);
    setModal(null);
  };

  const handleToggleFollow = async () => {
    if (!ownerId) return;
    const res = await fetch("/api/follows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId: ownerId }),
    });
    const d = (await res.json()) as {
      ok: boolean;
      following?: boolean;
      followers?: number;
    };
    if (d.ok) {
      const nowFollowing = Boolean(d.following);
      setIsFollowingProfile(nowFollowing);
      if (typeof d.followers === "number") {
        setProfile((prev) => ({ ...prev, followersCount: String(d.followers) }));
      }
      // Re-fetch profile if following unlocked a private profile
      if (nowFollowing && isPrivateLocked && targetHandle) {
        const unlocked = await fetch(`/api/profile?handle=${encodeURIComponent(targetHandle)}`).then((r) =>
          r.json()
        );
        if (unlocked?.ok) {
          setIsPrivateLocked(Boolean(unlocked.isPrivateLocked));
          setPostcards(Array.isArray(unlocked.postcards) ? unlocked.postcards : []);
          setTracks(Array.isArray(unlocked.tracks) ? unlocked.tracks : []);
          setNote(unlocked.note ?? null);
          setHighlights(Array.isArray(unlocked.highlights) ? unlocked.highlights : []);
          setAlbums(Array.isArray(unlocked.albums) ? unlocked.albums : []);
          setPhotos(Array.isArray(unlocked.photos) ? unlocked.photos : []);
        }
      }
    }
  };

  const handleMessageOwner = async () => {
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "createChannel",
        kind: "dm",
        name: profile.name,
        subtitle: profile.handle,
      }),
    });
    if (res.status === 401) {
      router.push("/login");
      return;
    }
    const data = (await res.json()) as { ok: boolean; id?: string };
    if (data.ok && data.id) {
      router.push(`/messaging-community?channel=${encodeURIComponent(data.id)}`);
    } else {
      router.push("/messaging-community");
    }
  };

  const profileHeaderControls =
    hydrated && !notFound && !isServerOwner ? (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleToggleFollow}
          className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] transition ${
            isFollowingProfile
              ? "border border-white/20 bg-white/10 text-white"
              : "bg-[var(--accent)] text-[#0b0c10]"
          }`}
        >
          <UserPlus className="h-3.5 w-3.5" />
          {isFollowingProfile ? "Following" : "Follow"}
        </button>
        <button
          type="button"
          onClick={handleMessageOwner}
          className="flex items-center gap-1.5 rounded-full border border-white/20 bg-white/8 px-4 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-white hover:border-[var(--accent)]"
        >
          <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
          Message
        </button>
      </div>
    ) : undefined;

  return (
    <PrivacyShield
      enabled={hydrated && profile.protectedMode && viewMode === "visitor"}
      ownerHandle={profile.handle}
    >
      <AppShell headerRight={profileHeaderControls}>
        {!hydrated ? (
          <div className="flex min-h-[60vh] items-center justify-center">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-neutral-400">
              Loading archive...
            </p>
          </div>
        ) : notFound ? (
          <div className="glass-panel mx-auto max-w-lg rounded-3xl p-10 text-center">
            <p className="font-serif text-3xl text-white">Profile not found</p>
            <p className="mt-2 text-sm text-neutral-400">
              No creator matches <span className="text-white">{targetHandle}</span>.
            </p>
          </div>
        ) : isPrivateLocked ? (
          <div className="space-y-8">
            <div className="glass-panel flex flex-col items-center gap-4 rounded-3xl p-10 text-center">
              {profile.avatarUrl && (
                <img
                  src={profile.avatarUrl}
                  alt={profile.name}
                  className="h-24 w-24 rounded-full border-2 border-white/15 object-cover"
                />
              )}
              <div>
                <h1 className="font-serif text-4xl text-white">{profile.name}</h1>
                <p className="mt-1 font-mono text-xs uppercase tracking-[0.18em] text-[var(--accent)]">
                  {profile.handle} · {profile.role}
                </p>
              </div>
              {profile.bio && (
                <p className="max-w-md text-sm text-neutral-300">{profile.bio}</p>
              )}
              <div className="mt-2 flex items-center gap-2 rounded-full border border-white/15 bg-black/40 px-4 py-2 font-mono text-xs uppercase tracking-wider text-neutral-200">
                <Lock className="h-3.5 w-3.5 text-[var(--accent)]" />
                This Archive is Private · Follow {profile.handle} to view postcards &amp; Vision Board
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-10">
            {/* Desktop Two-Column Hero */}
            <section className="grid items-center gap-12 lg:grid-cols-[1.08fr_0.92fr]">
              <ProfileHero
                profile={profile}
                viewMode={viewMode}
                activeNote={note}
                tracks={tracks}
                currentTrackId={currentTrackId}
                isPlaying={isPlaying}
                onSelectTrack={(id) => {
                  setCurrentTrackId(id);
                  setIsPlaying(true);
                }}
                onTogglePlay={() => setIsPlaying((v) => !v)}
                onOpenAddMusic={openAddMusic}
                onDeleteTrack={(id) => {
                  setTracks((prev) => prev.filter((t) => t.id !== id));
                  setIsDirty(true);
                }}
                onOpenEditProfile={openEditProfile}
                onQuickChangeAvatar={handleQuickChangeAvatar}
                onOpenAddNoteOrStory={openAddNoteOrStory}
                onClearNote={() => {
                  setNote(null);
                  setIsDirty(true);
                }}
              />

              <PostcardDeck
                postcards={displayedPostcards}
                activeIndex={safeCardIdx}
                viewMode={viewMode}
                onChangeIndex={setActiveCardIndex}
                onEditActivePostcard={openEditPostcard}
              />
            </section>

            {/* Horizontal Scrollable Story Highlights Bar */}
            <StoryBar
              highlights={highlights}
              viewMode={viewMode}
              onAddStory={() => {
                setFormNoteMode("story");
                setFormTitle("");
                setFormLocation("");
                setFormImage("");
                setModal({ type: "addNoteOrStory" });
              }}
              onSelectHighlight={(highlight) =>
                setModal({ type: "viewHighlight", highlight })
              }
              onDeleteHighlight={(id) => {
                setHighlights((prev) => prev.filter((h) => h.id !== id));
                setIsDirty(true);
              }}
            />

            {/* Archival Table / Vision Board (max 30 photos) */}
            <ArchivalTable
              id="archival-table"
              ownerHandle={profile.handle}
              albums={albums}
              activeAlbumId={activeAlbumId}
              photos={filteredPhotos}
              totalPhotoCount={photos.length}
              layoutMode={layoutMode}
              driftEnabled={driftEnabled}
              driftTheme={driftTheme}
              protectedMode={profile.protectedMode}
              showWatermark={showWatermark}
              viewMode={viewMode}
              onSelectAlbum={setActiveAlbumId}
              onOpenAddAlbum={() => {
                setFormTitle("");
                setModal({ type: "addAlbum" });
              }}
              onRenameAlbum={(album) => {
                setFormTitle(album.name);
                setModal({ type: "renameAlbum", album });
              }}
              onSetLayoutMode={handleSetLayoutMode}
              onToggleDrift={handleToggleDrift}
              onSetDriftTheme={handleSetDriftTheme}
              onOpenAddPhoto={openAddPhoto}
              onEditPhoto={handleOpenEditPhoto}
              onClearAllPhotos={handleClearAllPhotos}
              onToggleBookmark={handleToggleBookmark}
              onDeletePhoto={handleDeletePhoto}
            />
          </div>
        )}

        {/* Modals */}
        <Modal
          open={modal?.type === "editProfile"}
          title="Edit Profile"
          onClose={() => setModal(null)}
        >
          <div className="space-y-4">
            <label className="block text-xs text-neutral-400">
              Display name
              <input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Role
              <input
                value={formRole}
                onChange={(e) => setFormRole(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Bio
              <textarea
                rows={3}
                value={formBio}
                onChange={(e) => setFormBio(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <div className="flex items-center gap-4">
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full border border-white/15 bg-black/50">
                {formAvatar && (
                  <img
                    src={formAvatar}
                    alt="Avatar preview"
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
              <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/25 bg-white/5 px-3 py-3 text-xs font-medium text-white transition hover:border-[var(--accent)] hover:text-[var(--accent)]">
                <Upload className="h-4 w-4" />
                Upload avatar image (JPG, PNG, WebP)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleFilePick(e, setFormAvatar)}
                  className="hidden"
                />
              </label>
            </div>
            <label className="block text-xs text-neutral-400">
              Or paste avatar image URL
              <input
                value={formAvatar}
                onChange={(e) => setFormAvatar(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <button
              type="button"
              onClick={saveProfile}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Save Profile
            </button>
          </div>
        </Modal>

        <Modal
          open={modal?.type === "editPostcard"}
          title="Edit Postcard & Theme Color"
          onClose={() => setModal(null)}
        >
          <div className="space-y-4">
            <label className="block text-xs text-neutral-400">
              Card title
              <input
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Location / label
              <input
                value={formLocation}
                onChange={(e) => setFormLocation(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <div className="flex items-center gap-4">
              <div className="h-20 w-16 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-black/50">
                {formImage && (
                  <img
                    src={formImage}
                    alt="Postcard preview"
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
              <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/25 bg-white/5 px-3 py-4 text-xs font-medium text-white transition hover:border-[var(--accent)] hover:text-[var(--accent)]">
                <Upload className="h-4 w-4" />
                Upload postcard photo from computer
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleFilePick(e, setFormImage)}
                  className="hidden"
                />
              </label>
            </div>
            <label className="block text-xs text-neutral-400">
              Or paste image URL
              <input
                value={formImage}
                onChange={(e) => setFormImage(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <div>
              <p className="mb-2 text-xs text-neutral-400">
                Choose any theme color for this postcard (visitors can preview
                it, only you can save it):
              </p>
              <div className="flex flex-wrap items-center gap-2.5">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setFormColor(hex)}
                    aria-label={`Select color ${hex}`}
                    className={`h-8 w-8 rounded-full border-2 transition ${
                      formColor.toLowerCase() === hex
                        ? "scale-110 border-white"
                        : "border-transparent"
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
                <input
                  type="color"
                  value={formColor}
                  onChange={(e) => setFormColor(e.target.value)}
                  aria-label="Custom color picker"
                  className="h-8 w-10 cursor-pointer rounded border border-white/20 bg-transparent"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={savePostcard}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
              style={{ backgroundColor: formColor }}
            >
              Publish Postcard Theme
            </button>
            <div className="flex items-center gap-2.5 pt-1">
              {postcards.length < 12 && (
                <button
                  type="button"
                  onClick={addNewPostcard}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-white/15 bg-white/5 py-2 text-xs font-medium text-neutral-200 transition hover:border-[var(--accent)] hover:text-white"
                >
                  <Plus className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Save as New Card ({postcards.length}/12)
                </button>
              )}
              {postcards.length > 1 && (
                <button
                  type="button"
                  onClick={deleteActivePostcard}
                  className="flex items-center justify-center gap-1.5 rounded-full border border-red-400/35 bg-red-500/10 px-4 py-2 text-xs font-medium text-red-200 transition hover:bg-red-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove Card
                </button>
              )}
            </div>
          </div>
        </Modal>

        <Modal
          open={modal?.type === "addMusic"}
          title="Add Music (Spotify)"
          onClose={() => setModal(null)}
        >
          <div className="space-y-4">
            <p className="text-xs text-neutral-400">
              Enter a song title and optional Spotify track link to embed an playable track preview on your profile and 24-hour notes.
            </p>
            <label className="block text-xs text-neutral-400">
              Track title
              <input
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="e.g., Sunsetz"
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Artist
              <input
                value={formArtist}
                onChange={(e) => setFormArtist(e.target.value)}
                placeholder="e.g., Cigarettes After Sex"
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Spotify Track URL (optional)
              <input
                value={formTrackUrl}
                onChange={(e) => setFormTrackUrl(e.target.value)}
                placeholder="https://open.spotify.com/track/..."
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <button
              type="button"
              onClick={saveMusic}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Add to Music Bar
            </button>
          </div>
        </Modal>

        <Modal
          open={modal?.type === "addNoteOrStory"}
          title={
            formNoteMode === "note"
              ? "Add 24-Hour Note"
              : "Add Story Highlight"
          }
          onClose={() => setModal(null)}
        >
          <div className="space-y-4">
            <div className="flex rounded-full border border-white/10 bg-black/40 p-1">
              <button
                type="button"
                onClick={() => setFormNoteMode("note")}
                className={`flex-1 rounded-full py-1.5 text-xs font-semibold transition ${
                  formNoteMode === "note"
                    ? "bg-[var(--accent)] text-[#0b0c10]"
                    : "text-neutral-300"
                }`}
              >
                24h Note Cloud
              </button>
              <button
                type="button"
                onClick={() => setFormNoteMode("story")}
                className={`flex-1 rounded-full py-1.5 text-xs font-semibold transition ${
                  formNoteMode === "story"
                    ? "bg-[var(--accent)] text-[#0b0c10]"
                    : "text-neutral-300"
                }`}
              >
                Story Highlight
              </button>
            </div>

            {formNoteMode === "note" ? (
              <label className="block text-xs text-neutral-400">
                Short note (expires automatically in 24 hours, paired with
                your active music track)
                <input
                  maxLength={80}
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="What's playing in your mind?"
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>
            ) : (
              <>
                <label className="block text-xs text-neutral-400">
                  Highlight label
                  <input
                    maxLength={20}
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="e.g., France"
                    className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <label className="block text-xs text-neutral-400">
                  Caption (optional)
                  <input
                    value={formLocation}
                    onChange={(e) => setFormLocation(e.target.value)}
                    placeholder="A short memory caption"
                    className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <label className="block text-xs text-neutral-400">
                  Cover image URL or upload
                  <input
                    value={formImage}
                    onChange={(e) => setFormImage(e.target.value)}
                    placeholder="https://..."
                    className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                  />
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleFilePick(e, setFormImage)}
                    className="mt-2 block w-full text-xs text-neutral-400"
                  />
                </label>
              </>
            )}

            <button
              type="button"
              onClick={saveNoteOrStory}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              {formNoteMode === "note" ? "Post 24h Note" : "Pin Highlight"}
            </button>
          </div>
        </Modal>

        <Modal
          open={modal?.type === "viewHighlight"}
          title={
            modal?.type === "viewHighlight" ? modal.highlight.label : "Story"
          }
          onClose={() => setModal(null)}
        >
          {modal?.type === "viewHighlight" && (
            <div className="space-y-3">
              <div className="aspect-[4/5] w-full overflow-hidden rounded-2xl bg-black">
                <img
                  src={modal.highlight.imageUrl}
                  alt={modal.highlight.label}
                  draggable={false}
                  className="h-full w-full object-cover"
                />
              </div>
              {modal.highlight.caption && (
                <p className="text-center text-sm text-neutral-300">
                  {modal.highlight.caption}
                </p>
              )}
            </div>
          )}
        </Modal>

        <Modal
          open={modal?.type === "addAlbum"}
          title="Create New Album"
          onClose={() => setModal(null)}
        >
          <div className="space-y-4">
            <label className="block text-xs text-neutral-400">
              Album name (e.g., Adventure, France, Film Rolls)
              <input
                maxLength={24}
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <button
              type="button"
              onClick={saveAlbum}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Create Album
            </button>
          </div>
        </Modal>

        <Modal
          open={modal?.type === "renameAlbum"}
          title="Rename Album"
          onClose={() => setModal(null)}
        >
          {modal?.type === "renameAlbum" && (
            <div className="space-y-4">
              <label className="block text-xs text-neutral-400">
                New album name
                <input
                  maxLength={24}
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => saveRenameAlbum(modal.album.id)}
                  className="flex-1 rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  Save Name
                </button>
                {albums.length > 1 && (
                  <button
                    type="button"
                    onClick={() => deleteAlbum(modal.album.id)}
                    className="rounded-full border border-red-400/40 bg-red-500/15 px-4 py-2.5 text-sm font-medium text-red-200 transition hover:bg-red-500/25"
                  >
                    Delete Album
                  </button>
                )}
              </div>
            </div>
          )}
        </Modal>

        <Modal
          open={modal?.type === "addPhoto"}
          title={`Add Photo (${photos.length}/${MAX_VISION_PHOTOS})`}
          onClose={() => setModal(null)}
        >
          <div className="space-y-4">
            <label className="block text-xs text-neutral-400">
              Photo title
              <input
                maxLength={40}
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="e.g., Seine at Dusk"
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Location
              <input
                maxLength={28}
                value={formLocation}
                onChange={(e) => setFormLocation(e.target.value)}
                placeholder="e.g., Paris"
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Album
              <select
                value={formAlbumId}
                onChange={(e) => setFormAlbumId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-[#14161d] px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              >
                {albums.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-4">
              <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-black/50">
                {formImage && (
                  <img
                    src={formImage}
                    alt="New photo preview"
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
              <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/25 bg-white/5 px-3 py-4 text-xs font-medium text-white transition hover:border-[var(--accent)] hover:text-[var(--accent)]">
                <Upload className="h-4 w-4" />
                Upload photo from computer (max 10 MB)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleFilePick(e, setFormImage)}
                  className="hidden"
                />
              </label>
            </div>
            <label className="block text-xs text-neutral-400">
              Or paste image URL
              <input
                value={formImage}
                onChange={(e) => setFormImage(e.target.value)}
                placeholder="https://..."
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <button
              type="button"
              onClick={savePhoto}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Add to Vision Board
            </button>
          </div>
        </Modal>

        <Modal
          open={modal?.type === "editPhoto"}
          title="Edit / Replace Vision Board Photo"
          onClose={() => setModal(null)}
        >
          {modal?.type === "editPhoto" && (
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-black/50">
                  {formImage && (
                    <img
                      src={formImage}
                      alt="Photo preview"
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
                <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/25 bg-white/5 px-3 py-4 text-xs font-medium text-white transition hover:border-[var(--accent)] hover:text-[var(--accent)]">
                  <Upload className="h-4 w-4" />
                  Replace with photo from computer
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleFilePick(e, setFormImage)}
                    className="hidden"
                  />
                </label>
              </div>
              <label className="block text-xs text-neutral-400">
                Or paste image URL
                <input
                  value={formImage}
                  onChange={(e) => setFormImage(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="block text-xs text-neutral-400">
                Photo title
                <input
                  maxLength={40}
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="block text-xs text-neutral-400">
                Location
                <input
                  maxLength={28}
                  value={formLocation}
                  onChange={(e) => setFormLocation(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="block text-xs text-neutral-400">
                Album
                <select
                  value={formAlbumId}
                  onChange={(e) => setFormAlbumId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-[#14161d] px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                >
                  {albums.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => saveEditedPhoto(modal.photo.id)}
                  className="flex-1 rounded-full py-2.5 text-sm font-semibold text-[#0b0c10]"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleDeletePhoto(modal.photo.id);
                    setModal(null);
                  }}
                  className="rounded-full border border-red-400/40 bg-red-500/15 px-4 py-2.5 text-sm font-medium text-red-200 transition hover:bg-red-500/25"
                >
                  Delete
                </button>
              </div>
            </div>
          )}
        </Modal>

        {toast && (
          <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/15 bg-[#121318]/95 px-4 py-2 font-mono text-xs text-white shadow-xl">
            {toast}
          </div>
        )}
      </AppShell>
    </PrivacyShield>
  );
}
