import type {
  Album,
  Postcard,
  ProfileInfo,
  ProfileNote,
  StoryHighlight,
  Track,
  VisionPhoto,
} from "./types";
import { NOTE_DURATION_MS } from "./security";

export const INITIAL_PROFILE: ProfileInfo = {
  name: "Julian Vance",
  handle: "@julian.vance",
  role: "ART DIRECTOR",
  bio: "Art director & analog collector. Every frame from my feed lives here permanently—arranged as a living table that shifts mood whenever you flip my featured deck.",
  avatarUrl:
    "https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=400&q=80",
  postsCount: 142,
  followersCount: "28.4K",
  followingCount: 418,
  protectedMode: true,
};

export const INITIAL_POSTCARDS: Postcard[] = [
  {
    id: "pc-1",
    title: "Crimson Dusk",
    location: "MARRAKESH",
    imageUrl:
      "https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=900&q=80",
    accentColor: "#eb6a52",
    glowColor: "#6e2920",
  },
  {
    id: "pc-2",
    title: "Cobalt Shore",
    location: "CRETE",
    imageUrl:
      "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80",
    accentColor: "#5a9ef5",
    glowColor: "#1d4473",
  },
  {
    id: "pc-3",
    title: "Emerald Glass",
    location: "KEW GARDENS",
    imageUrl:
      "https://images.unsplash.com/photo-1466692476868-aef1dfb1e735?auto=format&fit=crop&w=900&q=80",
    accentColor: "#38b27f",
    glowColor: "#17523b",
  },
  {
    id: "pc-4",
    title: "Amber Dune",
    location: "WADI RUM",
    imageUrl:
      "https://images.unsplash.com/photo-1509316785289-025f5b846b35?auto=format&fit=crop&w=900&q=80",
    accentColor: "#e2a24a",
    glowColor: "#664319",
  },
  {
    id: "pc-5",
    title: "Twilight Violet",
    location: "TOKYO",
    imageUrl:
      "https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=900&q=80",
    accentColor: "#9b7bf7",
    glowColor: "#402c78",
  },
  {
    id: "pc-6",
    title: "Olive Courtyard",
    location: "MALLORCA",
    imageUrl:
      "https://images.unsplash.com/photo-1523217582562-09d0def993a6?auto=format&fit=crop&w=900&q=80",
    accentColor: "#8da36a",
    glowColor: "#3d4a28",
  },
];

export const INITIAL_TRACKS: Track[] = [
  {
    id: "tr-1",
    title: "Cornfield Chase (Late Mix)",
    artist: "Hans Zimmer",
    spotifyId: "6pWgRkpqVfxnj3WuIcJ7WP",
  },
  {
    id: "tr-2",
    title: "Apocalypse",
    artist: "Cigarettes After Sex",
    spotifyId: "3AVrVz5rK8Hrqo9YGiVGN5",
  },
  {
    id: "tr-3",
    title: "Avril 14th",
    artist: "Aphex Twin",
    spotifyId: "2MZSXhq4XDJWu6coGoXX1V",
  },
];

export const INITIAL_NOTE: ProfileNote = {
  id: "note-1",
  text: "Color-grading Marrakech film rolls tonight.",
  track: INITIAL_TRACKS[1],
  createdAt: Date.now(),
  expiresAt: Date.now() + NOTE_DURATION_MS,
};

export const INITIAL_HIGHLIGHTS: StoryHighlight[] = [
  {
    id: "hl-1",
    label: "Marrakesh",
    imageUrl:
      "https://images.unsplash.com/photo-1489749798305-4fea3ae63d43?auto=format&fit=crop&w=400&q=80",
    caption: "Warm clay walls & sunset courtyards",
  },
  {
    id: "hl-2",
    label: "Studio",
    imageUrl:
      "https://images.unsplash.com/photo-1513364776144-60967b0f800f?auto=format&fit=crop&w=400&q=80",
    caption: "Prints, light tables & darkroom notes",
  },
  {
    id: "hl-3",
    label: "Coast",
    imageUrl:
      "https://images.unsplash.com/photo-1505118380757-91f5f5632de0?auto=format&fit=crop&w=400&q=80",
    caption: "Blue hour along the Mediterranean",
  },
];

export const INITIAL_ALBUMS: Album[] = [
  { id: "alb-arch", name: "Architecture" },
  { id: "alb-port", name: "Portraits" },
  { id: "alb-still", name: "Still Life" },
  { id: "alb-night", name: "Night" },
];

export const INITIAL_PHOTOS: VisionPhoto[] = [
  {
    id: "ph-1",
    title: "Courtyard Shadow",
    location: "Marrakesh",
    albumId: "alb-arch",
    imageUrl:
      "https://images.unsplash.com/photo-1518684079-3c830dcef090?auto=format&fit=crop&w=700&q=80",
    bookmarked: true,
    tiltDeg: -3,
  },
  {
    id: "ph-2",
    title: "Concrete Horizon",
    location: "Crete",
    albumId: "alb-arch",
    imageUrl:
      "https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=700&q=80",
    bookmarked: true,
    tiltDeg: 2.5,
  },
  {
    id: "ph-3",
    title: "Glasshouse Light",
    location: "Kew Gardens",
    albumId: "alb-still",
    imageUrl:
      "https://images.unsplash.com/photo-1470058869958-2a77ade41c02?auto=format&fit=crop&w=700&q=80",
    bookmarked: true,
    tiltDeg: -1.8,
  },
  {
    id: "ph-4",
    title: "Window Study",
    location: "Lisbon",
    albumId: "alb-port",
    imageUrl:
      "https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=700&q=80",
    bookmarked: true,
    tiltDeg: 3.2,
  },
  {
    id: "ph-5",
    title: "Rain Neon",
    location: "Tokyo",
    albumId: "alb-night",
    imageUrl:
      "https://images.unsplash.com/photo-1513407030348-c983a97b98d8?auto=format&fit=crop&w=700&q=80",
    bookmarked: true,
    tiltDeg: -2.4,
  },
  {
    id: "ph-6",
    title: "Ceramic Morning",
    location: "Kyoto",
    albumId: "alb-still",
    imageUrl:
      "https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=700&q=80",
    bookmarked: false,
    tiltDeg: 1.6,
  },
  {
    id: "ph-7",
    title: "Midnight Crossing",
    location: "Berlin",
    albumId: "alb-night",
    imageUrl:
      "https://images.unsplash.com/photo-1519501025264-65ba15a82390?auto=format&fit=crop&w=700&q=80",
    bookmarked: false,
    tiltDeg: -3.5,
  },
  {
    id: "ph-8",
    title: "Quiet Stairs",
    location: "Paris",
    albumId: "alb-arch",
    imageUrl:
      "https://images.unsplash.com/photo-1499856871958-5b9627545d1a?auto=format&fit=crop&w=700&q=80",
    bookmarked: true,
    tiltDeg: 2.1,
  },
  {
    id: "ph-9",
    title: "Dusk Silhouette",
    location: "Atacama",
    albumId: "alb-port",
    imageUrl:
      "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=700&q=80",
    bookmarked: false,
    tiltDeg: -1.4,
  },
  {
    id: "ph-10",
    title: "Harbor Lamps",
    location: "Lofoten",
    albumId: "alb-night",
    imageUrl:
      "https://images.unsplash.com/photo-1477959858617-67f85cf4f1df?auto=format&fit=crop&w=700&q=80",
    bookmarked: false,
    tiltDeg: 2.9,
  },
  {
    id: "ph-11",
    title: "Sunlit Linen",
    location: "Mallorca",
    albumId: "alb-still",
    imageUrl:
      "https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=700&q=80",
    bookmarked: false,
    tiltDeg: -2.9,
  },
  {
    id: "ph-12",
    title: "Studio Gaze",
    location: "Milan",
    albumId: "alb-port",
    imageUrl:
      "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=700&q=80",
    bookmarked: false,
    tiltDeg: 1.9,
  },
];
