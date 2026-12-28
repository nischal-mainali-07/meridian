export type ViewMode = "owner" | "visitor";
export type LayoutMode = "fixed" | "messy";
export type DriftTheme = "calm" | "water" | "desert" | "snow";
export type MediaKind = "image" | "video";
export type TrackEmbedKind = "track" | "playlist" | "album" | "audio";

export interface Track {
  id: string;
  title: string;
  artist: string;
  spotifyId?: string;
  embedKind?: TrackEmbedKind;
  audioUrl?: string;
  previewUrl?: string;
}

export interface ProfileInfo {
  name: string;
  handle: string;
  role: string;
  bio: string;
  avatarUrl: string;
  postsCount: number;
  followersCount: string;
  followingCount: number;
  protectedMode: boolean;
}

export interface Postcard {
  id: string;
  title: string;
  location: string;
  imageUrl: string;
  accentColor: string;
  glowColor: string;
}

export interface ProfileNote {
  id: string;
  text: string;
  track?: Track;
  createdAt: number;
  expiresAt: number;
}

export interface StoryHighlight {
  id: string;
  label: string;
  imageUrl: string;
  mediaKind?: MediaKind;
  caption: string;
}

export interface Album {
  id: string;
  name: string;
}

export interface VisionPhoto {
  id: string;
  title: string;
  location: string;
  albumId: string;
  imageUrl: string;
  bookmarked: boolean;
  tiltDeg: number;
}
