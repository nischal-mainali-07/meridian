import type { DriftTheme } from "@/shared/utils/types";

export interface DriftPreset {
  id: DriftTheme;
  label: string;
  description: string;
}

export const DRIFT_PRESETS: DriftPreset[] = [
  {
    id: "calm",
    label: "Calm",
    description: "Subtle still atmosphere",
  },
  {
    id: "water",
    label: "Water",
    description: "Slow liquid ripples",
  },
  {
    id: "desert",
    label: "Desert",
    description: "Warm wind-swept haze",
  },
  {
    id: "snow",
    label: "Snow",
    description: "Gentle falling flecks",
  },
];

export const COLOR_SWATCHES = [
  "#eb6a52", // Crimson Coral
  "#5a9ef5", // Cobalt Sky
  "#38b27f", // Emerald Glass
  "#e2a24a", // Amber Dune
  "#9b7bf7", // Twilight Violet
  "#8da36a", // Olive Courtyard
  "#f06292", // Rose Dusk
];
