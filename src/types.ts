export type CardMetric =
  | "none"
  | "deck_verified"
  | "protondb"
  | "playtime"
  | "disk_size"
  | "installed"
  | "steam_reviews"
  | "last_played"
  | "release_year"
  | "achievements"
  | "hltb"
  | "non_steam";

export type VisibilityMode = "always" | "focused_only" | "bar_on_focus";
export type BadgeScale = "compact" | "normal" | "large";
export type NativeBadgeMode = "keep_dodge" | "replace" | "keep_both";
export type HltbMetric = "main" | "main_extra" | "completionist";
export type RouteSurface = "home" | "library" | "other";
export type CardCorner = "topLeft" | "topRight" | "bottomLeft" | "bottomRight";

export interface CardSlotLayout {
  topLeft: CardMetric;
  topRight: CardMetric;
  bottomLeft: CardMetric;
  bottomRight: CardMetric;
  bottomBarLeft: CardMetric;
  bottomBarRight: CardMetric;
}

export interface PluginSettings {
  settingsVersion?: number;
  enabled: boolean;
  showOnHome: boolean;
  showOnLibrary: boolean;
  visibilityMode: VisibilityMode;
  badgeScale: BadgeScale;
  backgroundOpacity: number;
  nativeBadgeMode: NativeBadgeMode;
  hltbMetric: HltbMetric;
  separateHomeLayout: boolean;
  libraryLayout: CardSlotLayout;
  homeLayout: CardSlotLayout;
}

export interface LayoutPreset {
  id: string;
  name: string;
  description: string;
  layout: CardSlotLayout;
  visibilityMode?: VisibilityMode;
  nativeBadgeMode?: NativeBadgeMode;
}

export const DEFAULT_CARD_LAYOUT: CardSlotLayout = {
  topLeft: "steam_reviews",
  topRight: "protondb",
  bottomLeft: "none",
  bottomRight: "none",
  bottomBarLeft: "playtime",
  bottomBarRight: "disk_size",
};

export const DEFAULT_SETTINGS: PluginSettings = {
  settingsVersion: 3,
  enabled: true,
  showOnHome: true,
  showOnLibrary: true,
  visibilityMode: "always",
  badgeScale: "normal",
  backgroundOpacity: 0.82,
  nativeBadgeMode: "keep_dodge",
  hltbMetric: "main",
  separateHomeLayout: false,
  libraryLayout: { ...DEFAULT_CARD_LAYOUT },
  homeLayout: { ...DEFAULT_CARD_LAYOUT },
};

export const LAYOUT_PRESETS: LayoutPreset[] = [
  {
    id: "clean_native",
    name: "Clean Native",
    description: "Keeps Steam's native Deck badge, ProtonDB top-right, Playtime/Disk bar on focus.",
    layout: {
      topLeft: "none",
      topRight: "protondb",
      bottomLeft: "none",
      bottomRight: "none",
      bottomBarLeft: "playtime",
      bottomBarRight: "disk_size",
    },
    visibilityMode: "bar_on_focus",
    nativeBadgeMode: "keep_dodge",
  },
  {
    id: "backlog_hunter",
    name: "Backlog Hunter",
    description: "HLTB time, Steam Reviews, and Playtime to pick your next game.",
    layout: {
      topLeft: "steam_reviews",
      topRight: "hltb",
      bottomLeft: "none",
      bottomRight: "none",
      bottomBarLeft: "playtime",
      bottomBarRight: "protondb",
    },
  },
  {
    id: "storage_manager",
    name: "Storage Manager",
    description: "Installed indicator, Disk Size, and Last Played at a glance.",
    layout: {
      topLeft: "installed",
      topRight: "disk_size",
      bottomLeft: "none",
      bottomRight: "none",
      bottomBarLeft: "last_played",
      bottomBarRight: "playtime",
    },
  },
  {
    id: "minimal_focus",
    name: "Minimal (Focused Only)",
    description: "Clean cover art until focused, then shows ProtonDB + Playtime & HLTB.",
    layout: {
      topLeft: "none",
      topRight: "protondb",
      bottomLeft: "none",
      bottomRight: "none",
      bottomBarLeft: "playtime",
      bottomBarRight: "hltb",
    },
    visibilityMode: "focused_only",
  },
];

export interface LocalAppData {
  appId: number;
  displayName: string;
  isNonSteam: boolean;
  isInstalled: boolean;
  minutesPlayedForever: number;
  lastPlayedTimestamp: number | null;
  reviewPercent: number | null;
  sizeOnDiskBytes: number;
  deckCategory: number;
  steamOsCompatCategory: number;
  releaseYear: number | null;
}

export interface AchievementProgress {
  achieved: number;
  total: number;
  percent: number;
}

export interface HltbData {
  status: "ok" | "not_found" | "error";
  gameName: string | null;
  mainHours: number | null;
  mainExtraHours: number | null;
  completionistHours: number | null;
  allStylesHours: number | null;
  cached?: boolean;
}

export interface CacheStats {
  protondbCount: number;
  hltbCount: number;
  sizeBytes: number;
}
