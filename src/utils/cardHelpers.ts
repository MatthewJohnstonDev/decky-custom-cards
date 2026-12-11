import type {
  CardCorner,
  CardMetric,
  CardSlotLayout,
  HltbData,
  HltbMetric,
  PluginSettings,
  RouteSurface,
  VisibilityMode,
} from "../types";

export function formatPlaytime(minutes: number | null | undefined): string | null {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }
  if (minutes < 60) {
    return `${Math.round(minutes)}m`;
  }
  const hours = minutes / 60;
  return `${hours >= 100 ? Math.round(hours) : hours.toFixed(1)}h`;
}

export function formatDiskSize(bytes: number | null | undefined): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) {
    return `${Math.max(1, Math.round(mb))} MB`;
  }
  const gb = mb / 1024;
  if (gb < 1024) {
    return `${gb >= 100 ? Math.round(gb) : gb.toFixed(1)} GB`;
  }
  const tb = gb / 1024;
  return `${tb.toFixed(1)} TB`;
}

export function formatRelativeLastPlayed(
  epochSec: number | null | undefined,
  nowEpochSec?: number
): string | null {
  if (typeof epochSec !== "number" || !Number.isFinite(epochSec) || epochSec <= 0) {
    return null;
  }
  const now =
    typeof nowEpochSec === "number" && Number.isFinite(nowEpochSec)
      ? nowEpochSec
      : Math.floor(Date.now() / 1000);
  const diff = Math.max(0, now - epochSec);
  if (diff < 3600) return "Just now";
  if (diff < 86400) return `${Math.max(1, Math.floor(diff / 3600))}h ago`;
  const days = Math.floor(diff / 86400);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

export interface CompatBadgeInfo {
  label: string;
  tone: "verified" | "playable" | "unsupported";
}

export function extractCompatCategories(overview: Record<string, unknown> | null | undefined): {
  deckCategory: number;
  steamOsCompatCategory: number;
} {
  if (!overview || typeof overview !== "object") {
    return { deckCategory: 0, steamOsCompatCategory: 0 };
  }
  const deckRaw = Number(overview.steam_deck_compat_category || 0);
  const osRaw = Number(overview.steam_os_compat_category || 0);
  return {
    deckCategory: Number.isFinite(deckRaw) && deckRaw > 0 ? Math.floor(deckRaw) : 0,
    steamOsCompatCategory: Number.isFinite(osRaw) && osRaw > 0 ? Math.floor(osRaw) : 0,
  };
}

export function getDeckBadgeInfo(
  category: number | null | undefined,
  steamOsCompatCategory?: number | null
): CompatBadgeInfo | null {
  if (category === 3) return { label: "Deck Verified", tone: "verified" };
  if (category === 2) return { label: "Deck Playable", tone: "playable" };
  if (steamOsCompatCategory === 2) {
    return { label: "SteamOS Compatible", tone: "verified" };
  }
  if (category === 1) return { label: "Unsupported", tone: "unsupported" };
  if (steamOsCompatCategory === 1) {
    return { label: "SteamOS Unsupported", tone: "unsupported" };
  }
  return null;
}

const PROTON_LABELS: Record<string, string> = {
  platinum: "PLATINUM",
  gold: "GOLD",
  silver: "SILVER",
  bronze: "BRONZE",
  borked: "BORKED",
  native: "NATIVE",
};

export function getProtonDbBadgeInfo(
  tier: string | null | undefined
): { label: string; tier: string } | null {
  if (!tier) return null;
  const normalized = String(tier).trim().toLowerCase();
  const label = PROTON_LABELS[normalized];
  return label ? { label, tier: normalized } : null;
}

export function formatHltbShort(
  hltb: HltbData | null | undefined,
  metric: HltbMetric = "main"
): string | null {
  if (!hltb || hltb.status !== "ok") return null;
  let hours: number | null | undefined;
  if (metric === "main_extra") {
    hours = hltb.mainExtraHours ?? hltb.mainHours ?? hltb.allStylesHours;
  } else if (metric === "completionist") {
    hours =
      hltb.completionistHours ?? hltb.mainExtraHours ?? hltb.mainHours ?? hltb.allStylesHours;
  } else {
    hours = hltb.mainHours ?? hltb.mainExtraHours ?? hltb.allStylesHours;
  }
  if (typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0) {
    return null;
  }
  return `${hours >= 100 ? Math.round(hours) : hours.toFixed(hours % 1 === 0 ? 0 : 1)}h`;
}

export function detectRouteSurface(pathname: string | null | undefined): RouteSurface {
  const lower = String(pathname || "").toLowerCase().trim();
  if (!lower || lower === "/index.html") {
    return "home";
  }
  if (
    lower.includes("/library/app/") ||
    lower.includes("/steamweb") ||
    lower.includes("/settings") ||
    lower.includes("/zoo") ||
    lower.includes("/console") ||
    lower.includes("/login") ||
    lower.includes("/media") ||
    lower.includes("/chat") ||
    lower.includes("/downloads") ||
    lower.includes("/approperties") ||
    lower.includes("/wishlist-browser") ||
    lower.includes("/decky-") ||
    lower.includes("/store") ||
    lower.includes("/friends") ||
    lower.includes("/notifications") ||
    lower.includes("/search")
  ) {
    return "other";
  }
  if (lower === "/library/home" || lower === "/" || lower.endsWith("/home")) {
    return "home";
  }
  if (
    lower.startsWith("/library") ||
    lower.includes("collection") ||
    lower.includes("library") ||
    lower.includes("all-games") ||
    lower.includes("favorites") ||
    lower.includes("non-steam") ||
    lower.includes("installed")
  ) {
    return "library";
  }
  return "library";
}

export function resolveEffectiveLayout(
  surface: RouteSurface,
  settings: PluginSettings
): CardSlotLayout {
  if (surface === "home" && settings.separateHomeLayout) {
    return settings.homeLayout;
  }
  return settings.libraryLayout;
}

export function shouldShowSlot(
  slotKind: "corner" | "bar",
  visibilityMode: VisibilityMode,
  isFocused: boolean
): boolean {
  if (visibilityMode === "always") return true;
  if (visibilityMode === "focused_only") return isFocused;
  // bar_on_focus
  return slotKind === "corner" ? true : isFocused;
}

export function collectActiveMetrics(settings: PluginSettings): Set<CardMetric> {
  const active = new Set<CardMetric>();
  const addLayout = (layout: CardSlotLayout) => {
    for (const metric of Object.values(layout)) {
      if (metric && metric !== "none") {
        active.add(metric);
      }
    }
  };
  if (settings.showOnLibrary) {
    addLayout(settings.libraryLayout);
  }
  if (settings.showOnHome) {
    addLayout(settings.separateHomeLayout ? settings.homeLayout : settings.libraryLayout);
  }
  return active;
}

export interface RectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export function classifyRectCorner(
  cardRect: RectLike,
  badgeRect: RectLike
): CardCorner | null {
  if (
    cardRect.width <= 0 ||
    cardRect.height <= 0 ||
    badgeRect.width < 8 ||
    badgeRect.height < 8 ||
    badgeRect.width > Math.min(72, cardRect.width * 0.55) ||
    badgeRect.height > Math.min(72, cardRect.height * 0.55)
  ) {
    return null;
  }

  const cx = badgeRect.left + badgeRect.width / 2;
  const cy = badgeRect.top + badgeRect.height / 2;
  const tol = 8;
  if (
    cx < cardRect.left - tol ||
    cx > cardRect.right + tol ||
    cy < cardRect.top - tol ||
    cy > cardRect.bottom + tol
  ) {
    return null;
  }

  const nearTop = cy - cardRect.top <= cardRect.height * 0.36;
  const nearBottom = cardRect.bottom - cy <= cardRect.height * 0.36;
  const nearLeft = cx - cardRect.left <= cardRect.width * 0.45;
  const nearRight = cardRect.right - cx <= cardRect.width * 0.45;

  if (nearTop && nearLeft) return "topLeft";
  if (nearTop && nearRight) return "topRight";
  if (nearBottom && nearLeft) return "bottomLeft";
  if (nearBottom && nearRight) return "bottomRight";
  return null;
}
