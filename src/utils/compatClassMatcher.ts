export interface ResolvedSteamClasses {
  compatBadgeClasses: string[];
  matchedKeys: string[];
}

const STRONG_COMPAT_KEY_RE =
  /(?:deckverified|steamdeckcompat|steamoscompat|deckcompat|compatbadge|compatibilitybadge|compatibilityicon|compatcategory|steamosverified|steamosicon|steamdeckicon|svgicon_steamdeck|portraitcompat)/i;

const CONTEXTUAL_COMPAT_KEY_RE =
  /(?:^compat(?:icon|badge|container|wrapper|indicator)?$|(?:verified|playable|unsupported|steamos)(?:badge|icon|compat|indicator))/i;

const PORTRAIT_CONTEXT_KEY_RE =
  /(?:libraryassetimage|appportrait|portraitimage|capsule|deckverified|steamdeckcompat|steamoscompat|compatbadge|compatibilityicon)/i;

const EXCLUDED_KEY_RE =
  /(?:tooltip|modal|dialog|popup|detailspage|header|banner|hero|background|blur|button|label|text|title|description|link)/i;

const VALID_CSS_CLASS_RE = /^[A-Za-z_-][A-Za-z0-9_-]{1,120}$/;

function isLikelyCssClassModule(mod: unknown): mod is Record<string, unknown> {
  if (!mod || typeof mod !== "object" || Array.isArray(mod)) return false;
  const entries = Object.entries(mod as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 500) return false;
  let stringCount = 0;
  let fnCount = 0;
  for (const [, val] of entries) {
    if (typeof val === "string") stringCount += 1;
    else if (typeof val === "function") fnCount += 1;
  }
  return stringCount > 0 && fnCount === 0 && stringCount >= entries.length * 0.7;
}

export function isStrongCompatModule(mod: unknown): boolean {
  if (!isLikelyCssClassModule(mod)) return false;
  for (const key of Object.keys(mod)) {
    if (STRONG_COMPAT_KEY_RE.test(key) && !EXCLUDED_KEY_RE.test(key)) {
      return true;
    }
  }
  return false;
}

export function escapeCssClassToken(token: string): string {
  return token.replace(/([^A-Za-z0-9_-])/g, "\\$1");
}

export function extractCompatClassesFromModules(
  modules: Iterable<unknown>
): ResolvedSteamClasses {
  const classes = new Set<string>();
  const matchedKeys = new Set<string>();

  for (const rawMod of modules) {
    if (!isLikelyCssClassModule(rawMod)) continue;
    const keys = Object.keys(rawMod);
    const hasPortraitContext = keys.some((k) => PORTRAIT_CONTEXT_KEY_RE.test(k));

    for (const key of keys) {
      if (EXCLUDED_KEY_RE.test(key)) continue;
      const isStrong = STRONG_COMPAT_KEY_RE.test(key);
      const isContextual = !isStrong && hasPortraitContext && CONTEXTUAL_COMPAT_KEY_RE.test(key);
      if (!isStrong && !isContextual) continue;

      const rawVal = rawMod[key];
      if (typeof rawVal !== "string") continue;
      const tokens = rawVal.trim().split(/\s+/);
      let addedAny = false;
      for (const token of tokens) {
        if (VALID_CSS_CLASS_RE.test(token)) {
          classes.add(token);
          addedAny = true;
        }
      }
      if (addedAny) {
        matchedKeys.add(key);
      }
    }
  }

  return {
    compatBadgeClasses: Array.from(classes).sort(),
    matchedKeys: Array.from(matchedKeys).sort(),
  };
}
