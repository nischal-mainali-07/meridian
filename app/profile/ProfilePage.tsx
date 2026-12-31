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
import Link from "next/link";
import {
  Ban,
  Bookmark,
  Clapperboard,
  Grid3X3,
  Heart,
  ImagePlus,
  ListMusic,
  Lock,
  MessageCircle,
  MessageSquare,
  Music,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Video,
  X,
} from "lucide-react";
import { AppShell } from "@/shared/components/AppShell";
import { useMoodTheme } from "@/shared/context/ThemeContext";
import { useMusicPlayer } from "@/shared/context/MusicContext";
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
  MediaKind,
  Postcard,
  ProfileInfo,
  ProfileNote,
  StoryHighlight,
  Track,
  TrackEmbedKind,
  ViewMode,
  VisionPhoto,
} from "@/shared/utils/types";
import { parseSpotifyUrl } from "@/services/spotify/spotify-helper";
import { uploadClientMedia } from "@/shared/utils/uploadMedia";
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
  | { type: "editPhoto"; photo: VisionPhoto }
  | { type: "followList"; tab: "followers" | "following" };

interface FollowListUser {
  id: string;
  name: string;
  handle: string;
  role: string;
  avatarUrl: string;
  isMe: boolean;
  isFollowing: boolean;
  followsMe: boolean;
}

interface FollowChangedDetail {
  targetUserId?: string;
  following?: boolean;
  removedFollower?: boolean;
  followers?: number;
  targetFollowing?: number;
  myFollowers?: number;
  myFollowing?: number;
}

interface SavedPostItem {
  id: string;
  imageUrl: string;
  caption: string;
  location: string;
  album: string;
  authorHandle: string;
  authorName: string;
  authorAvatar: string;
  likesCount: number;
  commentsCount: number;
}

interface SavedReelItem {
  id: string;
  mediaUrl: string;
  mediaKind: "video" | "image";
  caption: string;
  location: string;
  durationSec: number;
  authorHandle: string;
  authorAvatar: string;
  likesCount: number;
  commentsCount: number;
}

function uid(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function ProfilePage({
  targetHandle,
  initialTab = "board",
}: {
  targetHandle?: string;
  initialTab?: "board" | "saved";
} = {}) {
  const router = useRouter();
  const { setMoodTheme, restorePersistedTheme } = useMoodTheme();
  const { playTrack, updateActivePlaylist } = useMusicPlayer();

  const [viewMode, setViewMode] = useState<ViewMode>("visitor");
  const [isFollowingProfile, setIsFollowingProfile] = useState(false);
  const [isPrivateLocked, setIsPrivateLocked] = useState(false);
  const [showWatermark, setShowWatermark] = useState(true);
  const [profile, setProfile] = useState<ProfileInfo>(EMPTY_PROFILE);
  const [postcards, setPostcards] = useState<Postcard[]>([]);
  const [activeCardIndex, setActiveCardIndex] = useState(0);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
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
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  // Followers / Following Modal states
  const [followListUsers, setFollowListUsers] = useState<FollowListUser[]>([]);
  const [followListLoading, setFollowListLoading] = useState(false);
  const [followListLocked, setFollowListLocked] = useState(false);
  const [followListSearch, setFollowListSearch] = useState("");

  // Private Owner Saved Collection states
  const [profileSection, setProfileSection] = useState<"board" | "saved">(
    targetHandle ? "board" : initialTab
  );
  const [savedFilter, setSavedFilter] = useState<"all" | "posts" | "reels" | "frames">("all");
  const [savedPosts, setSavedPosts] = useState<SavedPostItem[]>([]);
  const [savedReels, setSavedReels] = useState<SavedReelItem[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);

  const pendingSavePayloadRef = useRef<Record<string, unknown> | null>(null);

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
      if (pendingSavePayloadRef.current && isServerOwnerRef.current) {
        const snapshot = pendingSavePayloadRef.current;
        pendingSavePayloadRef.current = null;
        fetch("/api/profile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(snapshot),
          keepalive: true,
        }).catch(() => {});
      }
      if (!isServerOwnerRef.current) {
        restorePersistedTheme();
      }
    };
  }, [restorePersistedTheme]);

  useEffect(() => {
    setProfileSection(targetHandle ? "board" : initialTab);
  }, [targetHandle, initialTab]);

  const loadSavedItems = useCallback(() => {
    setSavedLoading(true);
    fetch("/api/saved")
      .then((r) => r.json())
      .then((d: { ok: boolean; posts?: SavedPostItem[]; reels?: SavedReelItem[] }) => {
        if (d.ok) {
          setSavedPosts(Array.isArray(d.posts) ? d.posts : []);
          setSavedReels(Array.isArray(d.reels) ? d.reels : []);
        }
      })
      .catch(() => {})
      .finally(() => setSavedLoading(false));
  }, []);

  useEffect(() => {
    if (hydrated && isServerOwner) {
      loadSavedItems();
    }
  }, [hydrated, isServerOwner, profileSection, loadSavedItems]);

  const handleUnsavePost = async (postId: string) => {
    const res = await fetch("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save", postId }),
    });
    if (res.ok) {
      setSavedPosts((prev) => prev.filter((p) => p.id !== postId));
      showToast("Removed post from Saved");
    }
  };

  const handleUnsaveReel = async (reelId: string) => {
    const res = await fetch("/api/reels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save", reelId }),
    });
    if (res.ok) {
      setSavedReels((prev) => prev.filter((r) => r.id !== reelId));
      showToast("Removed reel from Saved");
    }
  };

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

  // Keep global playlist queue synced if owner edits tracks while listening
  useEffect(() => {
    if (hydrated && profile.handle) {
      updateActivePlaylist(tracks, profile.handle);
    }
  }, [hydrated, tracks, profile.handle, updateActivePlaylist]);

  // Save changes to SQLite ONLY after the owner actually edits state (`isDirty === true`)
  useEffect(() => {
    if (!hydrated || !isDirty || !isServerOwner || viewMode !== "owner") {
      pendingSavePayloadRef.current = null;
      return;
    }
    const payload = {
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
    };
    pendingSavePayloadRef.current = payload;

    const timer = window.setTimeout(() => {
      pendingSavePayloadRef.current = null;
      fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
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

  // Local form states
  const [formName, setFormName] = useState("");
  const [formBio, setFormBio] = useState("");
  const [formRole, setFormRole] = useState("");
  const [formAvatar, setFormAvatar] = useState("");
  const [formTitle, setFormTitle] = useState("");
  const [formLocation, setFormLocation] = useState("");
  const [formImage, setFormImage] = useState("");
  const [formMediaKind, setFormMediaKind] = useState<MediaKind>("image");
  const [formColor, setFormColor] = useState("#eb6a52");

  // Music & Playlist modal form states (Official Spotify Links Only)
  const [formTrackUrl, setFormTrackUrl] = useState("");
  const [formArtist, setFormArtist] = useState("");
  const [formPlaylistUrl, setFormPlaylistUrl] = useState("");
  const [formPlaylistTitle, setFormPlaylistTitle] = useState("");
  const [resolvingMusic, setResolvingMusic] = useState(false);

  // Note & Story modal states
  const [formNoteMode, setFormNoteMode] = useState<"note" | "story">("note");
  const [formNoteTrackId, setFormNoteTrackId] = useState<string>("active");
  const [formAlbumId, setFormAlbumId] = useState("");

  const displayedPostcards = postcards.length > 0 ? postcards : [FALLBACK_POSTCARD];
  const safeCardIdx = Math.min(activeCardIndex, displayedPostcards.length - 1);
  const activeCard = displayedPostcards[safeCardIdx] ?? FALLBACK_POSTCARD;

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

  const uploadMediaFile = useCallback(
    async (
      file: File,
      allowedKinds: Array<"image" | "video">
    ): Promise<{ url: string; kind: "image" | "video" } | null> => {
      setUploadingMedia(true);
      setUploadProgress(1);
      try {
        const res = await uploadClientMedia(file, {
          allowedKinds,
          onProgress: (pct) => setUploadProgress(pct),
        });
        if (res.ok) {
          return { url: res.url, kind: res.kind };
        }
        showToast(res.message);
        return null;
      } finally {
        setUploadingMedia(false);
        setUploadProgress(0);
      }
    },
    [showToast]
  );

  const handleQuickChangeAvatar = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      if (viewMode !== "owner") return;
      const file = e.target.files?.[0];
      if (!file) return;
      uploadMediaFile(file, ["image"]).then((res) => {
        if (res) {
          setProfile((prev) => ({ ...prev, avatarUrl: res.url }));
          setIsDirty(true);
          showToast("Avatar updated");
        }
      });
      e.target.value = "";
    },
    [viewMode, uploadMediaFile, showToast]
  );

  const handleImagePick = (
    e: ChangeEvent<HTMLInputElement>,
    onDone: (url: string) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadMediaFile(file, ["image"]).then((res) => {
      if (res) onDone(res.url);
    });
    e.target.value = "";
  };

  const handleStoryMediaPick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadMediaFile(file, ["image", "video"]).then((res) => {
      if (res) {
        setFormImage(res.url);
        setFormMediaKind(res.kind);
      }
    });
    e.target.value = "";
  };

  // Auto-resolve Spotify track or playlist title via oEmbed when user pastes URL
  const autoResolveSpotifyUrl = async (
    rawUrl: string,
    kind: "song" | "playlist"
  ) => {
    const parsed = parseSpotifyUrl(rawUrl);
    if (!parsed) return;
    setResolvingMusic(true);
    try {
      const res = await fetch(`/api/music/resolve?url=${encodeURIComponent(rawUrl)}`);
      const d = (await res.json()) as {
        ok: boolean;
        title?: string;
        artist?: string;
      };
      if (d.ok && d.title) {
        if (kind === "song") {
          setFormTitle((cur) => cur.trim() || d.title!);
          setFormArtist((cur) => cur.trim() || d.artist || "Spotify");
        } else {
          setFormPlaylistTitle((cur) => cur.trim() || d.title!);
        }
      }
    } catch {
      // Ignore offline lookup error
    } finally {
      setResolvingMusic(false);
    }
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
    setFormPlaylistUrl("");
    setFormPlaylistTitle("");
    setModal({ type: "addMusic" });
  };

  const openAddNoteOrStory = (initialTab: "note" | "story" = "note") => {
    if (viewMode !== "owner") return;
    setFormNoteMode(initialTab);
    setFormTitle("");
    setFormLocation("");
    setFormImage("");
    setFormMediaKind("image");
    setFormNoteTrackId("active");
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
    const nextTitle = sanitizeText(formTitle, 32);
    const nextLocation = sanitizeText(formLocation, 24).toUpperCase();
    if (postcards.length === 0) {
      setPostcards([
        {
          id: uid("pc"),
          title: nextTitle,
          location: nextLocation,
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
                title: nextTitle,
                location: nextLocation,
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
      title: sanitizeText(formTitle, 32),
      location: sanitizeText(formLocation, 24).toUpperCase(),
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

    if (formTrackUrl.trim() && !parseSpotifyUrl(formTrackUrl)) {
      showToast("Paste a valid Spotify song URL (https://open.spotify.com/track/...).");
      return;
    }
    if (formPlaylistUrl.trim() && !parseSpotifyUrl(formPlaylistUrl)) {
      showToast("Paste a valid Spotify playlist URL (https://open.spotify.com/playlist/...).");
      return;
    }

    const addedItems: Track[] = [];
    const parsedPrimary = parseSpotifyUrl(formTrackUrl);

    if (parsedPrimary) {
      const embedKind: TrackEmbedKind = parsedPrimary.kind;
      const fallbackTitle =
        embedKind === "playlist"
          ? "Featured Playlist"
          : embedKind === "album"
          ? "Featured Album"
          : "Featured Song";
      addedItems.push({
        id: uid("tr"),
        title: sanitizeText(formTitle, 48) || fallbackTitle,
        artist:
          sanitizeText(formArtist, 40) ||
          (embedKind === "playlist" ? "Spotify Playlist" : "Spotify"),
        spotifyId: parsedPrimary.id,
        embedKind,
      });
    }

    const parsedPlaylist = parseSpotifyUrl(formPlaylistUrl);
    if (parsedPlaylist) {
      addedItems.push({
        id: uid("tr"),
        title: sanitizeText(formPlaylistTitle, 48) || "My Spotify Playlist",
        artist:
          parsedPlaylist.kind === "album" ? "Spotify Album" : "Spotify Playlist",
        spotifyId: parsedPlaylist.id,
        embedKind: parsedPlaylist.kind,
      });
    }

    if (addedItems.length === 0) {
      showToast("Paste an official Spotify song or playlist link.");
      return;
    }

    const updatedTracks = [...addedItems, ...tracks];
    setTracks(updatedTracks);
    setCurrentTrackId(addedItems[0].id);
    playTrack(addedItems[0], updatedTracks, profile.handle);
    setIsDirty(true);
    setModal(null);
    showToast(
      addedItems.length > 1
        ? "Profile song & playlist added and playing!"
        : "Added to profile & playlist!"
    );
  };

  const saveNoteOrStory = () => {
    if (formNoteMode === "note") {
      const text = sanitizeText(formTitle, 80);
      if (!text) {
        showToast("Write a short 24h note first.");
        return;
      }
      const now = Date.now();
      let matchedTrack: Track | undefined;
      if (formNoteTrackId === "none") {
        matchedTrack = undefined;
      } else if (formNoteTrackId === "active") {
        matchedTrack = tracks.find((t) => t.id === currentTrackId) ?? tracks[0];
      } else {
        matchedTrack = tracks.find((t) => t.id === formNoteTrackId);
      }

      setNote({
        id: uid("note"),
        text,
        track: matchedTrack,
        createdAt: now,
        expiresAt: now + NOTE_DURATION_MS,
      });
      setIsDirty(true);
      setModal(null);
      showToast("24h note posted");
    } else {
      if (!formImage) {
        showToast("Upload a photo or video first.");
        return;
      }
      const label = sanitizeText(formTitle, 20);
      setHighlights((prev) => [
        ...prev,
        {
          id: uid("hl"),
          label,
          imageUrl: formImage,
          mediaKind: formMediaKind,
          caption: sanitizeText(formLocation, 80),
        },
      ]);
      setIsDirty(true);
      setModal(null);
      showToast("Story highlight pinned!");
    }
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
    const imageUrl = sanitizeImageUrl(formImage);
    if (!imageUrl) {
      showToast("Please upload a valid photo.");
      return;
    }
    const title = sanitizeText(formTitle, 40);
    const location = sanitizeText(formLocation, 28);
    setPhotos((prev) =>
      prev.map((p) =>
        p.id === photoId
          ? {
              ...p,
              title,
              location,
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
    const imageUrl = sanitizeImageUrl(formImage);
    if (!imageUrl) {
      showToast("Upload a photo from your computer first.");
      return;
    }
    const title = sanitizeText(formTitle, 40);
    const location = sanitizeText(formLocation, 28);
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
        location,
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
      targetUserId?: string;
      following?: boolean;
      followers?: number;
      targetFollowing?: number;
      myFollowers?: number;
      myFollowing?: number;
    };
    if (d.ok) {
      const nowFollowing = Boolean(d.following);
      setIsFollowingProfile(nowFollowing);
      if (typeof d.followers === "number") {
        setProfile((prev) => ({
          ...prev,
          followersCount: String(d.followers),
          ...(typeof d.targetFollowing === "number"
            ? { followingCount: d.targetFollowing }
            : {}),
        }));
      }
      window.dispatchEvent(new CustomEvent("meridian:follow-changed", { detail: d }));
      if (nowFollowing && isPrivateLocked && targetHandle) {
        const unlocked = await fetch(
          `/api/profile?handle=${encodeURIComponent(targetHandle)}`
        ).then((r) => r.json());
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

  const fetchFollowList = useCallback(
    async (tab: "followers" | "following") => {
      if (!ownerId) return;
      setFollowListLoading(true);
      try {
        const res = await fetch(
          `/api/follows?list=${encodeURIComponent(tab)}&userId=${encodeURIComponent(ownerId)}`
        );
        const d = (await res.json()) as {
          ok: boolean;
          locked?: boolean;
          followersCount?: number;
          followingCount?: number;
          users?: FollowListUser[];
        };
        if (d.ok) {
          setFollowListLocked(Boolean(d.locked));
          setFollowListUsers(Array.isArray(d.users) ? d.users : []);
          setProfile((prev) => ({
            ...prev,
            ...(typeof d.followersCount === "number"
              ? { followersCount: String(d.followersCount) }
              : {}),
            ...(typeof d.followingCount === "number"
              ? { followingCount: d.followingCount }
              : {}),
          }));
        }
      } catch {
        // Ignore network failure
      } finally {
        setFollowListLoading(false);
      }
    },
    [ownerId]
  );

  const openFollowListModal = useCallback(
    (tab: "followers" | "following") => {
      setFollowListSearch("");
      setModal({ type: "followList", tab });
      fetchFollowList(tab);
    },
    [fetchFollowList]
  );

  const handleToggleFollowInModal = async (targetUser: FollowListUser) => {
    const res = await fetch("/api/follows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId: targetUser.id }),
    });
    const d = (await res.json()) as {
      ok: boolean;
      targetUserId?: string;
      following?: boolean;
      followers?: number;
      targetFollowing?: number;
      myFollowers?: number;
      myFollowing?: number;
    };
    if (d.ok) {
      setFollowListUsers((prev) =>
        prev.map((u) =>
          u.id === targetUser.id ? { ...u, isFollowing: Boolean(d.following) } : u
        )
      );
      window.dispatchEvent(new CustomEvent("meridian:follow-changed", { detail: d }));
    }
  };

  const handleRemoveFollowerInModal = async (followerUser: FollowListUser) => {
    const res = await fetch("/api/follows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "removeFollower", targetUserId: followerUser.id }),
    });
    const d = (await res.json()) as {
      ok: boolean;
      targetUserId?: string;
      removedFollower?: boolean;
      myFollowers?: number;
      myFollowing?: number;
    };
    if (d.ok) {
      setFollowListUsers((prev) => prev.filter((u) => u.id !== followerUser.id));
      showToast(`Removed ${followerUser.handle} from followers`);
      window.dispatchEvent(new CustomEvent("meridian:follow-changed", { detail: d }));
    }
  };

  // Live sync whenever Follow / Unfollow happens anywhere (e.g. Notifications drawer or Modal)
  useEffect(() => {
    const onFollowChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<FollowChangedDetail>).detail;
      if (!detail) return;

      if (isServerOwner) {
        setProfile((prev) => ({
          ...prev,
          ...(typeof detail.myFollowers === "number"
            ? { followersCount: String(detail.myFollowers) }
            : {}),
          ...(typeof detail.myFollowing === "number"
            ? { followingCount: detail.myFollowing }
            : {}),
        }));
        if (modal?.type === "followList") {
          fetchFollowList(modal.tab);
        }
      } else if (ownerId && detail.targetUserId === ownerId) {
        if (typeof detail.following === "boolean") {
          setIsFollowingProfile(detail.following);
        }
        setProfile((prev) => ({
          ...prev,
          ...(typeof detail.followers === "number"
            ? { followersCount: String(detail.followers) }
            : {}),
          ...(typeof detail.targetFollowing === "number"
            ? { followingCount: detail.targetFollowing }
            : {}),
        }));
      }
    };

    window.addEventListener("meridian:follow-changed", onFollowChanged);
    return () => window.removeEventListener("meridian:follow-changed", onFollowChanged);
  }, [isServerOwner, ownerId, modal, fetchFollowList]);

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
    const data = (await res.json()) as { ok: boolean; id?: string; message?: string };
    if (data.ok && data.id) {
      router.push(`/messaging-community?channel=${encodeURIComponent(data.id)}`);
    } else {
      showToast(data.message ?? "Cannot message this account due to privacy settings.");
    }
  };

  const handleBlockVisitor = async () => {
    if (!profile.handle) return;
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "block", handle: profile.handle }),
    });
    if (res.ok) {
      showToast(`Blocked ${profile.handle}`);
      router.push("/home");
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
        <button
          type="button"
          onClick={handleBlockVisitor}
          title={`Block ${profile.handle}`}
          className="flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-neutral-300 transition hover:border-red-400/50 hover:text-red-200"
        >
          <Ban className="h-3.5 w-3.5" />
          Block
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
            <p className="font-serif text-3xl text-white">Profile unavailable</p>
            <p className="mt-2 text-sm text-neutral-400">
              No accessible creator matches <span className="text-white">{targetHandle}</span>.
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
              <div className="flex items-center gap-6 text-sm text-neutral-300">
                <span>
                  <strong className="font-semibold text-white">{profile.postsCount}</strong>{" "}
                  {profile.postsCount === 1 ? "post" : "posts"}
                </span>
                <span>
                  <strong className="font-semibold text-white">{profile.followersCount}</strong>{" "}
                  {String(profile.followersCount) === "1" ? "follower" : "followers"}
                </span>
                <span>
                  <strong className="font-semibold text-white">{profile.followingCount}</strong>{" "}
                  following
                </span>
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
                onSelectTrack={(id) => setCurrentTrackId(id)}
                onOpenAddMusic={openAddMusic}
                onDeleteTrack={(id) => {
                  setTracks((prev) => prev.filter((t) => t.id !== id));
                  setIsDirty(true);
                }}
                onOpenEditProfile={openEditProfile}
                onQuickChangeAvatar={handleQuickChangeAvatar}
                onOpenAddNoteOrStory={() => openAddNoteOrStory("note")}
                onClearNote={() => {
                  setNote(null);
                  setIsDirty(true);
                }}
                onOpenFollowList={openFollowListModal}
              />

              <PostcardDeck
                postcards={displayedPostcards}
                activeIndex={safeCardIdx}
                viewMode={viewMode}
                onChangeIndex={setActiveCardIndex}
                onEditActivePostcard={openEditPostcard}
              />
            </section>

            {/* Horizontal Scrollable Story Highlights Bar (Photos & Videos!) */}
            <StoryBar
              highlights={highlights}
              viewMode={viewMode}
              onAddStory={() => openAddNoteOrStory("story")}
              onSelectHighlight={(highlight) =>
                setModal({ type: "viewHighlight", highlight })
              }
              onDeleteHighlight={(id) => {
                setHighlights((prev) => prev.filter((h) => h.id !== id));
                setIsDirty(true);
              }}
            />

            {/* Owner-Only Switcher: Vision Board | Saved (Private to Owner, Like Instagram) */}
            {isServerOwner && viewMode === "owner" && (
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setProfileSection("board")}
                    className={`flex items-center gap-2 rounded-full px-5 py-2 font-mono text-xs uppercase tracking-[0.14em] transition ${
                      profileSection === "board"
                        ? "bg-[var(--accent)] font-semibold text-[#0b0c10]"
                        : "border border-white/12 bg-white/5 text-neutral-300 hover:text-white"
                    }`}
                  >
                    <Grid3X3 className="h-3.5 w-3.5" />
                    Vision Board ({photos.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setProfileSection("saved")}
                    className={`flex items-center gap-2 rounded-full px-5 py-2 font-mono text-xs uppercase tracking-[0.14em] transition ${
                      profileSection === "saved"
                        ? "bg-[var(--accent)] font-semibold text-[#0b0c10]"
                        : "border border-white/12 bg-white/5 text-neutral-300 hover:text-white"
                    }`}
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    Saved ({savedPosts.length + savedReels.length + photos.filter((p) => p.bookmarked).length})
                  </button>
                </div>
                {profileSection === "saved" && (
                  <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                    <Lock className="h-3 w-3 text-[var(--accent)]" />
                    Only you can see what you&apos;ve saved
                  </span>
                )}
              </div>
            )}

            {isServerOwner && viewMode === "owner" && profileSection === "saved" ? (
              <section className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-serif text-4xl text-white">Saved Collection</h2>
                    <p className="mt-1 text-sm text-neutral-400">
                      Every post, reel, and bookmarked Vision Board frame you save appears here privately.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(
                      [
                        {
                          id: "all",
                          label: `All (${savedPosts.length + savedReels.length + photos.filter((p) => p.bookmarked).length})`,
                        },
                        { id: "posts", label: `Posts (${savedPosts.length})` },
                        { id: "reels", label: `Reels (${savedReels.length})` },
                        {
                          id: "frames",
                          label: `Vision Frames (${photos.filter((p) => p.bookmarked).length})`,
                        },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSavedFilter(tab.id)}
                        className={`rounded-full px-4 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] transition ${
                          savedFilter === tab.id
                            ? "bg-[var(--accent)] font-semibold text-[#0b0c10]"
                            : "border border-white/10 bg-white/5 text-neutral-300 hover:text-white"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="glass-panel min-h-[320px] rounded-[28px] p-7">
                  {savedLoading &&
                  savedPosts.length === 0 &&
                  savedReels.length === 0 ? (
                    <div className="flex h-56 items-center justify-center">
                      <p className="font-mono text-xs uppercase tracking-widest text-neutral-400">
                        Loading saved archive...
                      </p>
                    </div>
                  ) : (() => {
                      const bookmarkedFrames = photos.filter((p) => p.bookmarked);
                      const showPosts = savedFilter === "all" || savedFilter === "posts";
                      const showReels = savedFilter === "all" || savedFilter === "reels";
                      const showFrames = savedFilter === "all" || savedFilter === "frames";
                      const totalShown =
                        (showPosts ? savedPosts.length : 0) +
                        (showReels ? savedReels.length : 0) +
                        (showFrames ? bookmarkedFrames.length : 0);

                      if (totalShown === 0) {
                        return (
                          <div className="flex h-56 flex-col items-center justify-center gap-2 text-center">
                            <Bookmark className="h-9 w-9 text-neutral-500" />
                            <p className="font-serif text-2xl text-neutral-200">
                              Nothing saved here yet
                            </p>
                            <p className="max-w-md text-xs text-neutral-400">
                              Tap the bookmark icon on any Home Feed post, Reel, or Vision Board frame to save it privately to your collection.
                            </p>
                          </div>
                        );
                      }

                      return (
                        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                          {showPosts &&
                            savedPosts.map((post) => (
                              <article
                                key={`sp-${post.id}`}
                                className="group relative overflow-hidden rounded-2xl border border-white/12 bg-[#12141b]/95 shadow-lg transition hover:border-white/30"
                              >
                                <Link
                                  href={`/home#post-${encodeURIComponent(post.id)}`}
                                  className="block aspect-square overflow-hidden bg-black"
                                >
                                  <img
                                    src={post.imageUrl}
                                    alt={post.caption || post.authorHandle}
                                    loading="lazy"
                                    className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                                  />
                                </Link>
                                <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-full bg-black/75 px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-neutral-200">
                                  Post
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleUnsavePost(post.id)}
                                  title="Remove from Saved"
                                  aria-label="Remove post from Saved"
                                  className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full text-[#0b0c10] shadow transition hover:scale-105"
                                  style={{ backgroundColor: "var(--accent)" }}
                                >
                                  <Bookmark className="h-3.5 w-3.5 fill-current" />
                                </button>
                                <div className="space-y-1 p-3">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <Link
                                      href={`/profile?handle=${encodeURIComponent(post.authorHandle)}`}
                                      className="truncate font-semibold text-white hover:underline"
                                    >
                                      {post.authorHandle}
                                    </Link>
                                    <span className="flex shrink-0 items-center gap-2 text-[11px] text-neutral-400">
                                      <span className="inline-flex items-center gap-0.5">
                                        <Heart className="h-3 w-3" />
                                        {post.likesCount}
                                      </span>
                                      <span className="inline-flex items-center gap-0.5">
                                        <MessageCircle className="h-3 w-3" />
                                        {post.commentsCount}
                                      </span>
                                    </span>
                                  </div>
                                  {post.caption && (
                                    <p className="truncate text-xs text-neutral-400">
                                      {post.caption}
                                    </p>
                                  )}
                                </div>
                              </article>
                            ))}

                          {showReels &&
                            savedReels.map((reel) => (
                              <article
                                key={`sr-${reel.id}`}
                                className="group relative overflow-hidden rounded-2xl border border-white/12 bg-[#12141b]/95 shadow-lg transition hover:border-white/30"
                              >
                                <Link
                                  href={`/feed?reel=${encodeURIComponent(reel.id)}`}
                                  className="relative block aspect-square overflow-hidden bg-black"
                                >
                                  {reel.mediaKind === "video" ? (
                                    <video
                                      src={reel.mediaUrl}
                                      muted
                                      playsInline
                                      preload="metadata"
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <img
                                      src={reel.mediaUrl}
                                      alt={reel.caption || reel.authorHandle}
                                      loading="lazy"
                                      className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                                    />
                                  )}
                                  <span className="pointer-events-none absolute bottom-2.5 left-2.5 flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 font-mono text-[9px] text-white">
                                    <Play className="h-2.5 w-2.5 fill-current text-[var(--accent)]" />
                                    {reel.durationSec}s
                                  </span>
                                </Link>
                                <span className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1 rounded-full bg-black/75 px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-neutral-200">
                                  <Clapperboard className="h-2.5 w-2.5 text-[var(--accent)]" />
                                  Reel
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleUnsaveReel(reel.id)}
                                  title="Remove reel from Saved"
                                  aria-label="Remove reel from Saved"
                                  className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full text-[#0b0c10] shadow transition hover:scale-105"
                                  style={{ backgroundColor: "var(--accent)" }}
                                >
                                  <Bookmark className="h-3.5 w-3.5 fill-current" />
                                </button>
                                <div className="space-y-1 p-3">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <Link
                                      href={`/profile?handle=${encodeURIComponent(reel.authorHandle)}`}
                                      className="truncate font-semibold text-white hover:underline"
                                    >
                                      {reel.authorHandle}
                                    </Link>
                                    <span className="flex shrink-0 items-center gap-2 text-[11px] text-neutral-400">
                                      <span className="inline-flex items-center gap-0.5">
                                        <Heart className="h-3 w-3" />
                                        {reel.likesCount}
                                      </span>
                                      <span className="inline-flex items-center gap-0.5">
                                        <MessageCircle className="h-3 w-3" />
                                        {reel.commentsCount}
                                      </span>
                                    </span>
                                  </div>
                                  {reel.caption && (
                                    <p className="truncate text-xs text-neutral-400">
                                      {reel.caption}
                                    </p>
                                  )}
                                </div>
                              </article>
                            ))}

                          {showFrames &&
                            bookmarkedFrames.map((frame) => (
                              <article
                                key={`sf-${frame.id}`}
                                className="group relative overflow-hidden rounded-2xl border border-white/12 bg-[#12141b]/95 shadow-lg transition hover:border-white/30"
                              >
                                <button
                                  type="button"
                                  onClick={() => setProfileSection("board")}
                                  className="block aspect-square w-full overflow-hidden bg-black text-left"
                                >
                                  <img
                                    src={frame.imageUrl}
                                    alt={frame.title || "Saved vision frame"}
                                    loading="lazy"
                                    className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                                  />
                                </button>
                                <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-full bg-black/75 px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-neutral-200">
                                  Vision Frame
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleToggleBookmark(frame.id)}
                                  title="Remove bookmark"
                                  aria-label="Remove vision frame bookmark"
                                  className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full text-[#0b0c10] shadow transition hover:scale-105"
                                  style={{ backgroundColor: "var(--accent)" }}
                                >
                                  <Bookmark className="h-3.5 w-3.5 fill-current" />
                                </button>
                                {(frame.title || frame.location) && (
                                  <div className="space-y-0.5 p-3">
                                    {frame.title && (
                                      <p className="truncate font-serif text-sm text-white">
                                        {frame.title}
                                      </p>
                                    )}
                                    {frame.location && (
                                      <p className="truncate font-mono text-[9px] uppercase tracking-wider text-neutral-400">
                                        {frame.location}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </article>
                            ))}
                        </div>
                      );
                    })()}
                </div>
              </section>
            ) : (
              /* Archival Table / Vision Board (max 30 photos) */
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
            )}
          </div>
        )}

        {/* Edit Profile Modal */}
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
                {uploadingMedia ? "Uploading..." : "Upload avatar image (JPG, PNG, WebP)"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleImagePick(e, setFormAvatar)}
                  className="hidden"
                />
              </label>
            </div>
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

        {/* Edit Postcard Modal */}
        <Modal
          open={modal?.type === "editPostcard"}
          title="Edit Postcard & Theme Color"
          onClose={() => setModal(null)}
        >
          <div className="space-y-4">
            <label className="block text-xs text-neutral-400">
              Card title (optional)
              <input
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="Optional title"
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Location / label (optional)
              <input
                value={formLocation}
                onChange={(e) => setFormLocation(e.target.value)}
                placeholder="Optional location"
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
                {uploadingMedia ? "Uploading..." : "Upload postcard photo from computer"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleImagePick(e, setFormImage)}
                  className="hidden"
                />
              </label>
            </div>
            <div>
              <p className="mb-2 text-xs text-neutral-400">
                Choose any theme color for this postcard:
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

        {/* ADD PROFILE MUSIC + USER PLAYLIST MODAL (OFFICIAL SPOTIFY LINKS ONLY) */}
        <Modal
          open={modal?.type === "addMusic"}
          title="Add Profile Music & Playlist"
          onClose={() => setModal(null)}
        >
          <div className="space-y-4">
            <p className="text-xs text-neutral-300">
              Attach an official Spotify song <strong>and</strong> your Spotify playlist at the same time. Music keeps playing even when you switch tabs (click <strong>×</strong> anytime to stop).
            </p>

            {/* 1. Profile Song (Official Spotify Link Only) */}
            <div className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
              <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--accent)]">
                <Music className="h-3.5 w-3.5" />
                1. Featured Profile Song (Spotify)
              </p>

              <input
                value={formTrackUrl}
                onChange={(e) => {
                  setFormTrackUrl(e.target.value);
                  autoResolveSpotifyUrl(e.target.value, "song");
                }}
                placeholder="Paste Spotify song URL (https://open.spotify.com/track/...)"
                className="w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-xs text-white outline-none focus:border-[var(--accent)]"
              />

              <div className="grid grid-cols-2 gap-2.5">
                <input
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder={resolvingMusic ? "Fetching title..." : "Song title (auto-filled)"}
                  className="rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-xs text-white outline-none focus:border-[var(--accent)]"
                />
                <input
                  value={formArtist}
                  onChange={(e) => setFormArtist(e.target.value)}
                  placeholder="Artist name (optional)"
                  className="rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-xs text-white outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            {/* 2. Simultaneous Spotify Playlist Attachment */}
            <div className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
              <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--accent)]">
                <ListMusic className="h-3.5 w-3.5" />
                2. Attach Your Spotify Playlist (Optional — added simultaneously)
              </p>
              <input
                value={formPlaylistUrl}
                onChange={(e) => {
                  setFormPlaylistUrl(e.target.value);
                  autoResolveSpotifyUrl(e.target.value, "playlist");
                }}
                placeholder="https://open.spotify.com/playlist/..."
                className="w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-xs text-white outline-none focus:border-[var(--accent)]"
              />
              {formPlaylistUrl.trim() && (
                <input
                  value={formPlaylistTitle}
                  onChange={(e) => setFormPlaylistTitle(e.target.value)}
                  placeholder="Playlist title (e.g. Late Night Vibes)"
                  className="w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-xs text-white outline-none focus:border-[var(--accent)]"
                />
              )}
            </div>

            <button
              type="button"
              disabled={uploadingMedia}
              onClick={saveMusic}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10] disabled:opacity-50"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Save to Profile &amp; Playlist
            </button>
          </div>
        </Modal>

        {/* ADD 24H NOTE OR STORY HIGHLIGHT (WITH DIRECT PHOTO / VIDEO FILE UPLOAD!) */}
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
              <div className="space-y-3">
                <label className="block text-xs text-neutral-400">
                  Short note (expires automatically in 24 hours)
                  <input
                    maxLength={80}
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="What's on your mind?"
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <label className="block text-xs text-neutral-400">
                  Attach song from your playlist
                  <select
                    value={formNoteTrackId}
                    onChange={(e) => setFormNoteTrackId(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#14161d] px-3 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
                  >
                    <option value="active">
                      {tracks.length > 0
                        ? `Active song (${(tracks.find((t) => t.id === currentTrackId) ?? tracks[0]).title})`
                        : "No song"}
                    </option>
                    <option value="none">No song (text note only)</option>
                    {tracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title} — {t.artist}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : (
              <div className="space-y-3.5">
                {formImage ? (
                  <div className="relative aspect-[4/5] max-h-64 w-full overflow-hidden rounded-2xl bg-black">
                    {formMediaKind === "video" ? (
                      <video
                        src={formImage}
                        controls
                        playsInline
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <img
                        src={formImage}
                        alt="Story preview"
                        className="h-full w-full object-cover"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setFormImage("")}
                      className="absolute right-2.5 top-2.5 rounded-full bg-black/75 p-1.5 text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex h-48 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/25 bg-white/5 p-4 text-center transition hover:border-[var(--accent)]">
                    <div className="flex items-center gap-2 text-neutral-300">
                      <ImagePlus className="h-8 w-8" />
                      <Video className="h-8 w-8" />
                    </div>
                    <span className="text-xs text-neutral-300">
                      {uploadingMedia
                        ? `Uploading media... ${uploadProgress}%`
                        : "Choose a Photo (up to 15 MB) or Video (up to 200 MB)"}
                    </span>
                    <span
                      className="flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-[#0b0c10]"
                      style={{ backgroundColor: "var(--accent)" }}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Select Photo or Video
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,video/*"
                      onChange={handleStoryMediaPick}
                      className="hidden"
                    />
                  </label>
                )}

                <label className="block text-xs text-neutral-400">
                  Highlight label (optional)
                  <input
                    maxLength={20}
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="Optional label (e.g., Campus, Travel)"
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
              </div>
            )}

            <button
              type="button"
              disabled={uploadingMedia}
              onClick={saveNoteOrStory}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10] disabled:opacity-50"
              style={{ backgroundColor: "var(--accent)" }}
            >
              {formNoteMode === "note" ? "Post 24h Note" : "Pin Story Highlight"}
            </button>
          </div>
        </Modal>

        {/* View Story Highlight Modal (Supports Both Photo & Video!) */}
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
                {modal.highlight.mediaKind === "video" ? (
                  <video
                    src={modal.highlight.imageUrl}
                    controls
                    autoPlay
                    playsInline
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <img
                    src={modal.highlight.imageUrl}
                    alt={modal.highlight.label}
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
              {modal.highlight.caption && (
                <p className="text-center text-sm text-neutral-300">
                  {modal.highlight.caption}
                </p>
              )}
            </div>
          )}
        </Modal>

        {/* Create Album Modal */}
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

        {/* Rename / Delete Album Modal */}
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

        {/* Add Vision Photo Modal (Title & Location 100% Optional) */}
        <Modal
          open={modal?.type === "addPhoto"}
          title={`Add Photo (${photos.length}/${MAX_VISION_PHOTOS})`}
          onClose={() => setModal(null)}
        >
          <div className="space-y-4">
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
                {uploadingMedia
                  ? `Uploading... ${uploadProgress}%`
                  : formImage
                  ? "Replace selected photo (max 15 MB)"
                  : "Upload photo from computer (max 15 MB)"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleImagePick(e, setFormImage)}
                  className="hidden"
                />
              </label>
            </div>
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
            <label className="block text-xs text-neutral-400">
              Photo title (optional)
              <input
                maxLength={40}
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="Optional title"
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block text-xs text-neutral-400">
              Location (optional)
              <input
                maxLength={28}
                value={formLocation}
                onChange={(e) => setFormLocation(e.target.value)}
                placeholder="Optional location"
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
              />
            </label>
            <button
              type="button"
              disabled={uploadingMedia || !formImage}
              onClick={savePhoto}
              className="w-full rounded-full py-2.5 text-sm font-semibold text-[#0b0c10] disabled:opacity-50"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Add to Vision Board
            </button>
          </div>
        </Modal>

        {/* Edit Vision Photo Modal */}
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
                  {uploadingMedia
                    ? `Uploading... ${uploadProgress}%`
                    : "Replace with photo from computer"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleImagePick(e, setFormImage)}
                    className="hidden"
                  />
                </label>
              </div>
              <label className="block text-xs text-neutral-400">
                Photo title (optional)
                <input
                  maxLength={40}
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="Optional title"
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="block text-xs text-neutral-400">
                Location (optional)
                <input
                  maxLength={28}
                  value={formLocation}
                  onChange={(e) => setFormLocation(e.target.value)}
                  placeholder="Optional location"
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

        {/* INSTAGRAM-STYLE FOLLOWERS & FOLLOWING MODAL */}
        <Modal
          open={modal?.type === "followList"}
          title={
            modal?.type === "followList"
              ? `${profile.handle} · ${modal.tab === "followers" ? "Followers" : "Following"}`
              : "Connections"
          }
          onClose={() => setModal(null)}
        >
          {modal?.type === "followList" && (
            <div className="space-y-4">
              {/* Followers | Following Tab Switcher */}
              <div className="flex rounded-full border border-white/10 bg-black/45 p-1">
                <button
                  type="button"
                  onClick={() => openFollowListModal("followers")}
                  className={`flex-1 rounded-full py-1.5 text-xs font-semibold transition ${
                    modal.tab === "followers"
                      ? "bg-[var(--accent)] text-[#0b0c10]"
                      : "text-neutral-300 hover:text-white"
                  }`}
                >
                  Followers ({profile.followersCount})
                </button>
                <button
                  type="button"
                  onClick={() => openFollowListModal("following")}
                  className={`flex-1 rounded-full py-1.5 text-xs font-semibold transition ${
                    modal.tab === "following"
                      ? "bg-[var(--accent)] text-[#0b0c10]"
                      : "text-neutral-300 hover:text-white"
                  }`}
                >
                  Following ({profile.followingCount})
                </button>
              </div>

              {/* Search within Followers / Following */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-neutral-400" />
                <input
                  value={followListSearch}
                  onChange={(e) => setFollowListSearch(e.target.value)}
                  placeholder={`Search ${modal.tab}...`}
                  className="w-full rounded-full border border-white/12 bg-black/45 py-2 pl-10 pr-4 text-xs text-white outline-none focus:border-[var(--accent)]"
                />
              </div>

              {followListLoading ? (
                <p className="py-10 text-center font-mono text-xs uppercase tracking-widest text-neutral-400">
                  Loading {modal.tab}...
                </p>
              ) : followListLocked ? (
                <div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-center text-xs text-neutral-300">
                  <Lock className="mx-auto mb-2 h-5 w-5 text-[var(--accent)]" />
                  Follow <strong className="text-white">{profile.handle}</strong> to view their{" "}
                  {modal.tab}.
                </div>
              ) : (
                <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                  {(() => {
                    const q = followListSearch.trim().toLowerCase();
                    const visible = q
                      ? followListUsers.filter(
                          (u) =>
                            u.handle.toLowerCase().includes(q) ||
                            u.name.toLowerCase().includes(q)
                        )
                      : followListUsers;

                    if (visible.length === 0) {
                      return (
                        <p className="py-10 text-center text-xs text-neutral-400">
                          {q
                            ? `No matching ${modal.tab} found.`
                            : modal.tab === "followers"
                            ? "No followers yet."
                            : "Not following anyone yet."}
                        </p>
                      );
                    }

                    return visible.map((u) => (
                      <div
                        key={u.id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-white/8 bg-white/[0.04] px-3.5 py-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setModal(null);
                            if (u.isMe) router.push("/profile");
                            else router.push(`/profile?handle=${encodeURIComponent(u.handle)}`);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <img
                            src={u.avatarUrl}
                            alt={u.name}
                            className="h-10 w-10 shrink-0 rounded-full border border-white/15 object-cover"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-white hover:underline">
                              {u.handle}
                            </p>
                            <p className="truncate text-xs text-neutral-400">{u.name}</p>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {!u.isMe && (
                            <button
                              type="button"
                              onClick={() => handleToggleFollowInModal(u)}
                              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                                u.isFollowing
                                  ? "border border-white/20 bg-white/10 text-white hover:border-red-400/50 hover:text-red-200"
                                  : "text-[#0b0c10] hover:brightness-110"
                              }`}
                              style={
                                u.isFollowing
                                  ? undefined
                                  : { backgroundColor: "var(--accent)" }
                              }
                            >
                              {u.isFollowing
                                ? "Following"
                                : u.followsMe
                                ? "Follow back"
                                : "Follow"}
                            </button>
                          )}

                          {isServerOwner && modal.tab === "followers" && !u.isMe && (
                            <button
                              type="button"
                              onClick={() => handleRemoveFollowerInModal(u)}
                              title={`Remove ${u.handle} from your followers`}
                              className="rounded-full border border-white/12 bg-white/5 px-2.5 py-1.5 text-[11px] text-neutral-300 transition hover:border-red-400/45 hover:bg-red-500/15 hover:text-red-200"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    ));
                  })()}
                </div>
              )}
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
