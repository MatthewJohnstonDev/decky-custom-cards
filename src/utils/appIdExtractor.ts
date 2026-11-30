const IMAGE_APPID_PATTERNS: RegExp[] = [
  /\/assets\/(\d+)(?:_|\/|\.|[?#]|$)/i,
  /\/customimages\/(\d+)(?:p|_|\/|\.|[?#]|$)/i,
  /\/steam\/apps\/(\d+)(?:\/|[?#]|$)/i,
  /\/librarycache\/(\d+)(?:_|\/|\.|[?#]|$)/i,
  /\/appicons\/(\d+)(?:\/|\.|[?#]|$)/i,
  /(\d+)_library_(?:600x900|hero|capsule)/i,
];

const MIN_CARD_WIDTH = 70;
const MIN_CARD_HEIGHT = 70;

export function isNonSteamAppId(appId: number): boolean {
  return !Number.isFinite(appId) || appId <= 0 || appId >= 2147483648;
}

export function extractAppIdFromImageUrl(url: string | null | undefined): number | null {
  if (!url) return null;
  for (const pattern of IMAGE_APPID_PATTERNS) {
    const match = pattern.exec(url);
    if (match && match[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }
  return null;
}

function readNumericAppId(candidate: unknown): number | null {
  if (typeof candidate === "number" && Number.isInteger(candidate) && candidate > 0) {
    return candidate;
  }
  if (typeof candidate === "string" && /^\d+$/.test(candidate)) {
    const parsed = Number.parseInt(candidate, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

export function extractAppIdFromProps(props: unknown): number | null {
  if (!props || typeof props !== "object") return null;
  const p = props as Record<string, unknown>;

  const directKeys = ["appid", "appId", "unAppID", "nAppID", "gameid"];
  for (const key of directKeys) {
    const val = readNumericAppId(p[key]);
    if (val !== null) return val;
  }

  const nestedKeys = ["overview", "app", "appOverview", "game"];
  for (const key of nestedKeys) {
    const nested = p[key];
    if (nested && typeof nested === "object") {
      const n = nested as Record<string, unknown>;
      for (const idKey of directKeys) {
        const val = readNumericAppId(n[idKey]);
        if (val !== null) return val;
      }
    }
  }

  return null;
}

interface FiberLike {
  memoizedProps?: unknown;
  pendingProps?: unknown;
  return?: FiberLike | null;
}

export function extractAppIdFromElementFiber(el: Element, maxDepth = 20): number | null {
  const anyEl = el as unknown as Record<string, unknown>;
  const fiberKey = Object.keys(anyEl).find(
    (key) => key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")
  );

  if (fiberKey) {
    let fiber = anyEl[fiberKey] as FiberLike | null | undefined;
    let depth = 0;
    while (fiber && depth < maxDepth) {
      const fromMemo = extractAppIdFromProps(fiber.memoizedProps);
      if (fromMemo !== null) return fromMemo;

      const fromPending = extractAppIdFromProps(fiber.pendingProps);
      if (fromPending !== null) return fromPending;

      fiber = fiber.return;
      depth += 1;
    }
  }

  const propsKey = Object.keys(anyEl).find((key) => key.startsWith("__reactProps$"));
  if (propsKey) {
    const fromProps = extractAppIdFromProps(anyEl[propsKey]);
    if (fromProps !== null) return fromProps;
  }

  return null;
}

export function isLikelyCardElement(el: Element | null | undefined): boolean {
  if (
    !el ||
    el.nodeType !== 1 ||
    typeof (el as HTMLElement).getBoundingClientRect !== "function"
  ) {
    return false;
  }

  const tag = String((el as HTMLElement).tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") {
    return false;
  }

  const rect = (el as HTMLElement).getBoundingClientRect();
  const win = (el as HTMLElement).ownerDocument?.defaultView;
  const maxCardWidth = Math.max(700, (win?.innerWidth || 1280) * 0.75);
  const maxCardHeight = Math.max(700, (win?.innerHeight || 800) * 0.75);
  if (
    rect.width < MIN_CARD_WIDTH ||
    rect.height < MIN_CARD_HEIGHT ||
    rect.width > maxCardWidth ||
    rect.height > maxCardHeight
  ) {
    return false;
  }

  const hasImg =
    tag === "img" ||
    (typeof el.querySelector === "function" && el.querySelector("img") !== null);
  if (hasImg) return true;

  return extractAppIdFromElementFiber(el, 12) !== null;
}

function extractDirectDataOrImgAppId(el: Element): number | null {
  if (typeof el.getAttribute === "function") {
    const fromDataAttr = el.getAttribute("data-appid") ?? el.getAttribute("data-app-id");
    const parsedAttr = readNumericAppId(fromDataAttr);
    if (parsedAttr !== null) return parsedAttr;

    if (String(el.tagName || "").toLowerCase() === "img") {
      const src = el.getAttribute("src") || (el as HTMLImageElement).currentSrc || "";
      const fromSelfImg = extractAppIdFromImageUrl(src);
      if (fromSelfImg !== null) return fromSelfImg;
    }
  }

  if (typeof el.querySelectorAll === "function") {
    const imgs = el.querySelectorAll("img");
    for (let i = 0; i < imgs.length; i += 1) {
      const img = imgs[i];
      const src = img.getAttribute("src") || img.currentSrc || "";
      const fromSrc = extractAppIdFromImageUrl(src);
      if (fromSrc !== null) return fromSrc;
    }
  }

  return null;
}

export function extractAppIdFromCard(el: Element): number | null {
  const direct = extractDirectDataOrImgAppId(el);
  if (direct !== null) return direct;

  const fromFiber = extractAppIdFromElementFiber(el, 20);
  if (fromFiber !== null) return fromFiber;

  if (typeof el.querySelector === "function") {
    const firstImg = el.querySelector("img");
    if (firstImg) {
      const fromImgFiber = extractAppIdFromElementFiber(firstImg, 12);
      if (fromImgFiber !== null) return fromImgFiber;
    }
  }

  let parent: Element | null = (el as HTMLElement).parentElement ?? null;
  for (let i = 0; i < 3 && parent; i += 1) {
    const fromParentDirect = extractDirectDataOrImgAppId(parent);
    if (fromParentDirect !== null) return fromParentDirect;

    const fromParentFiber = extractAppIdFromElementFiber(parent, 12);
    if (fromParentFiber !== null) return fromParentFiber;

    parent = (parent as HTMLElement).parentElement ?? null;
  }

  return null;
}

export interface FoundCardMatch {
  element: HTMLElement;
  appId: number;
}

export function findCardElementFromNode(
  node: Element | null | undefined
): FoundCardMatch | null {
  let cur: Element | null | undefined = node;
  for (let i = 0; i < 6 && cur; i += 1) {
    if (isLikelyCardElement(cur)) {
      const appId = extractAppIdFromCard(cur);
      if (appId !== null) {
        return { element: cur as HTMLElement, appId };
      }
    }
    cur = (cur as HTMLElement).parentElement ?? null;
  }
  return null;
}
