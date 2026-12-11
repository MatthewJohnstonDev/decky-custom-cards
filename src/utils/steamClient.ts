import { findSP, getFocusNavController, Router } from "@decky/ui";
import type { AchievementProgress, LocalAppData } from "../types";
import { isNonSteamAppId } from "./appIdExtractor";
import { extractCompatCategories } from "./cardHelpers";

function getWindowStore(): any {
  try {
    const steamUIStore = (globalThis as unknown as { SteamUIStore?: any }).SteamUIStore;
    if (steamUIStore?.WindowStore) {
      return steamUIStore.WindowStore;
    }
    const routerAny = Router as unknown as { WindowStore?: any };
    if (routerAny?.WindowStore) {
      return routerAny.WindowStore;
    }
  } catch {
    // Ignore
  }
  return null;
}

function getMainWindowInstance(): any {
  try {
    const windowStore = getWindowStore();
    if (windowStore?.GamepadUIMainWindowInstance) {
      return windowStore.GamepadUIMainWindowInstance;
    }
    const windows = windowStore?.SteamUIWindows;
    if (Array.isArray(windows)) {
      const mainWin =
        windows.find((w: any) => w?.IsMainGamepadUIWindow?.()) ||
        windows.find((w: any) => w?.BrowserWindow?.document?.title === "SP") ||
        windows.find(
          (w: any) =>
            w?.BrowserWindow?.document?.title &&
            w.BrowserWindow.document.title !== "SharedJSContext"
        );
      if (mainWin) return mainWin;
    }

    const steamUIStore = (globalThis as unknown as { SteamUIStore?: any }).SteamUIStore;
    if (steamUIStore?.GetFocusedWindowInstance) {
      return steamUIStore.GetFocusedWindowInstance();
    }
  } catch {
    // Ignore
  }
  return null;
}

export function resolveSPWindow(fallbackDoc?: Document | null): Window | null {
  try {
    const mainWinInst = getMainWindowInstance();
    const browserWin = mainWinInst?.BrowserWindow || mainWinInst?.m_BrowserWindow;
    if (browserWin && browserWin.document && browserWin.document.body) {
      return browserWin;
    }
  } catch {
    // Ignore
  }

  try {
    const windowStore = getWindowStore();
    const windows = windowStore?.SteamUIWindows;
    if (Array.isArray(windows)) {
      for (const winInst of windows) {
        const bw = winInst?.BrowserWindow || winInst?.m_BrowserWindow;
        if (bw?.document?.body && bw.document.title !== "SharedJSContext") {
          return bw;
        }
      }
    }
  } catch {
    // Ignore
  }

  try {
    const sp = findSP();
    if (sp && sp.document && sp.document.body) {
      return sp;
    }
  } catch {
    // Ignore
  }

  if (
    fallbackDoc &&
    fallbackDoc.defaultView &&
    fallbackDoc.title !== "SharedJSContext" &&
    fallbackDoc.body
  ) {
    return fallbackDoc.defaultView;
  }

  return null;
}

export function getCurrentPathname(spWin?: Window | null): string {
  try {
    const mainWinInst = getMainWindowInstance();
    const routerPath =
      mainWinInst?.m_locationPathname ||
      mainWinInst?.LocationPathName ||
      mainWinInst?.m_history?.location?.pathname ||
      mainWinInst?.Navigator?.m_location?.pathname;
    if (typeof routerPath === "string" && routerPath.length > 0) {
      return routerPath;
    }
  } catch {
    // Ignore
  }

  try {
    const hash = spWin?.location?.hash || "";
    if (hash.startsWith("#/")) {
      return hash.slice(1);
    }
    const locPath = spWin?.location?.pathname || "";
    if (locPath && locPath !== "/index.html" && locPath !== "/blank") {
      return locPath;
    }
  } catch {
    // Ignore
  }

  return "";
}

export function getFocusedGamepadElement(): Element | null {
  try {
    const focusNav = getFocusNavController();
    const ctx =
      focusNav?.GetActiveContext?.() ||
      focusNav?.m_ActiveContext ||
      focusNav?.m_LastActiveContext;
    const activeTree =
      ctx?.FindNavTreeInFocusedWindow?.() ||
      ctx?.m_LastActiveFocusNavTree ||
      ctx?.m_LastActiveNavTree;
    const node = activeTree?.GetLastFocusedNode?.() || activeTree?.m_lastFocusNode;
    return node?.Element || node?.m_element || null;
  } catch {
    return null;
  }
}

export function getLocalAppData(appId: number): LocalAppData | null {
  try {
    const g = globalThis as unknown as {
      appStore?: {
        GetAppOverviewByAppID?: (id: number) => any;
        GetAppOverviewByGameID?: (id: string) => any;
      };
    };
    const store = g.appStore;
    if (!store) return null;

    const overview =
      store.GetAppOverviewByAppID?.(appId) ??
      store.GetAppOverviewByGameID?.(String(appId));
    if (!overview) return null;

    const displayName = String(overview.display_name || overview.strDisplayName || "").trim();
    const isNonSteam =
      Boolean(overview.BIsShortcut?.() || overview.BIsModOrShortcut?.()) ||
      isNonSteamAppId(appId);

    const perClient = overview.local_per_client_data ?? overview.GetPerClientData?.("local");
    const isInstalled = perClient?.installed === true;
    const minutesPlayedForever = Number(
      overview.minutes_playtime_forever ?? overview.nPlaytimeForever ?? 0
    );
    const lastPlayedRaw = Number(
      overview.rt_last_time_played ?? overview.GetLastTimePlayed?.() ?? 0
    );

    const rawPercent = Number(
      overview.review_percentage_without_bombs || overview.review_percentage_with_bombs || 0
    );
    const reviewPercent =
      Number.isFinite(rawPercent) && rawPercent > 0 ? Math.round(rawPercent) : null;

    const sizeRaw = Number(overview.size_on_disk ?? perClient?.bytes_total ?? 0);
    const sizeOnDiskBytes = Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : 0;
    const { deckCategory, steamOsCompatCategory } = extractCompatCategories(overview);

    let releaseYear: number | null = null;
    const relEpoch = Number(
      overview.rt_original_release_date || overview.rt_steam_release_date || 0
    );
    if (Number.isFinite(relEpoch) && relEpoch > 0) {
      const year = new Date(relEpoch * 1000).getUTCFullYear();
      if (year >= 1980 && year <= 2100) {
        releaseYear = year;
      }
    }

    return {
      appId,
      displayName: displayName || `App ${appId}`,
      isNonSteam,
      isInstalled,
      minutesPlayedForever: Number.isFinite(minutesPlayedForever) ? minutesPlayedForever : 0,
      lastPlayedTimestamp: lastPlayedRaw > 0 ? lastPlayedRaw : null,
      reviewPercent,
      sizeOnDiskBytes,
      deckCategory,
      steamOsCompatCategory,
      releaseYear,
    };
  } catch {
    return null;
  }
}

export async function fetchLocalAchievements(appId: number): Promise<AchievementProgress | null> {
  if (appId <= 0 || isNonSteamAppId(appId)) return null;
  try {
    const g = globalThis as unknown as {
      appAchievementProgressCache?: {
        m_mapAchievementProgress?: Map<number, any>;
        GetAchievementProgress?: (id: number) => any;
      };
      SteamClient?: {
        Apps?: {
          GetMyAchievementsForApp?: (id: number) => Promise<any>;
        };
      };
    };

    const cache = g.appAchievementProgressCache;
    if (cache) {
      const entry =
        cache.GetAchievementProgress?.(appId) ??
        cache.m_mapAchievementProgress?.get?.(appId);
      if (entry && typeof entry === "object") {
        const achieved = Number(entry.nAchieved ?? entry.unlocked ?? 0);
        const total = Number(entry.nTotal ?? entry.total ?? 0);
        if (Number.isFinite(total) && total > 0) {
          const safeAchieved = Math.max(0, Math.min(total, Math.floor(achieved)));
          return {
            achieved: safeAchieved,
            total: Math.floor(total),
            percent: Math.round((safeAchieved / total) * 100),
          };
        }
      }
    }

    const res = await g.SteamClient?.Apps?.GetMyAchievementsForApp?.(appId);
    const achievements = res?.data?.rgAchievements ?? res?.rgAchievements;
    if (Array.isArray(achievements) && achievements.length > 0) {
      const total = achievements.length;
      const achieved = achievements.filter((a: any) => Boolean(a?.bAchieved)).length;
      return {
        achieved,
        total,
        percent: Math.round((achieved / total) * 100),
      };
    }
  } catch {
    // Ignore achievement lookup failures
  }
  return null;
}
