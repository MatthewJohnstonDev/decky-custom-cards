import { classMap, findAllModules, findClassModule, findModule } from "@decky/ui";
import {
  extractCompatClassesFromModules,
  isStrongCompatModule,
  type ResolvedSteamClasses,
} from "./compatClassMatcher";

export type { ResolvedSteamClasses };
export { escapeCssClassToken, extractCompatClassesFromModules } from "./compatClassMatcher";

const PROBE_KEYS = [
  "DeckVerified",
  "SteamDeckCompat",
  "SteamOSCompat",
  "CompatBadge",
  "CompatibilityIcon",
  "DeckCompatBadge",
];

let cachedResolution: ResolvedSteamClasses | null = null;

export function resolveSteamCompatClasses(forceRefresh = false): ResolvedSteamClasses {
  if (!forceRefresh && cachedResolution && cachedResolution.compatBadgeClasses.length > 0) {
    return cachedResolution;
  }

  const candidateModules = new Set<unknown>();

  try {
    if (Array.isArray(classMap)) {
      for (const mod of classMap) {
        if (mod && typeof mod === "object") {
          candidateModules.add(mod);
        }
      }
    }
  } catch {
    // Ignore webpack classMap lookup failures
  }

  try {
    const matched = findAllModules?.((mod) => isStrongCompatModule(mod));
    if (Array.isArray(matched)) {
      for (const mod of matched) {
        if (mod) candidateModules.add(mod);
      }
    }
  } catch {
    // Ignore findAllModules lookup failures
  }

  for (const key of PROBE_KEYS) {
    try {
      const byClassMod = findClassModule?.((mod) => Boolean(mod && typeof mod === "object" && key in mod));
      if (byClassMod) candidateModules.add(byClassMod);
    } catch {
      // Ignore
    }
    try {
      const byMod = findModule?.((mod) => Boolean(mod && typeof mod === "object" && key in mod));
      if (byMod) candidateModules.add(byMod);
    } catch {
      // Ignore
    }
  }

  cachedResolution = extractCompatClassesFromModules(candidateModules);
  return cachedResolution;
}

export function getResolvedCompatClassesCount(): number {
  return cachedResolution?.compatBadgeClasses.length ?? 0;
}
