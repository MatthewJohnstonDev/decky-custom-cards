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
export type RouteSurface = "home" | "library" | "other";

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
  hideNativeDeckBadge: boolean;
  separateHomeLayout: boolean;
  libraryLayout: CardSlotLayout;
  homeLayout: CardSlotLayout;
}

export const DEFAULT_CARD_LAYOUT: CardSlotLayout = {
  topLeft: "deck_verified",
  topRight: "protondb",
  bottomLeft: "none",
  bottomRight: "none",
  bottomBarLeft: "playtime",
  bottomBarRight: "disk_size",
};

export const DEFAULT_SETTINGS: PluginSettings = {
  settingsVersion: 2,
  enabled: true,
  showOnHome: true,
  showOnLibrary: true,
  visibilityMode: "always",
  badgeScale: "normal",
  backgroundOpacity: 0.82,
  hideNativeDeckBadge: true,
  separateHomeLayout: false,
  libraryLayout: { ...DEFAULT_CARD_LAYOUT },
  homeLayout: { ...DEFAULT_CARD_LAYOUT },
};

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
