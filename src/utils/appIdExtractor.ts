const IMAGE_APPID_PATTERNS: RegExp[] = [
  /\/assets\/(\d+)(?:_|\/|\.|[?#]|$)/i,
  /\/customimages\/(\d+)(?:p|_|\/|\.|[?#]|$)/i,
  /\/store_item_assets\/steam\/apps\/(\d+)(?:\/|[?#]|$)/i,
  /\/steam\/apps\/(\d+)(?:\/|[?#]|$)/i,
  /\/librarycache\/(\d+)(?:_|\/|\.|[?#]|$)/i,
  /\/appicons\/(\d+)(?:\/|\.|[?#]|$)/i,
  /(\d+)_library_(?:600x900|hero|capsule)/i,
];

const VOID_OR_MEDIA_TAGS = new Set([
  "html",
  "body",
  "img",
  "picture",
  "source",
  "svg",
  "canvas",
  "video",
  "audio",
  "iframe",
  "input",
  "textarea",
  "select",
  "br",
  "hr",
]);

const IGNORED_CONTAINER_CLASSES = [
  "heroblur",
  "backgroundimage",
  "modaloverlay",
  "fullmodaloverlay",
];

const FOCUS_WRAPPER_CLASS_TOKENS = [
  "gpfocus",
  "gpfocuswithin",
  "focusable",
  "appportrait",
  "libraryasset",
];

const MIN_CARD_WIDTH = 70;
const MIN_CARD_HEIGHT = 70;
const MAX_CARD_WIDTH = 580;
const MAX_CARD_HEIGHT = 580;
const MAX_SCOPE_CLIMB = 4;

export function isNonContainerTag(el: Element | null | undefined): boolean {
  if (!el) return false;
  const tag = String((el as HTMLElement).tagName || "").toLowerCase();
  return VOID_OR_MEDIA_TAGS.has(tag);
}

function hasIgnoredClass(el: Element): boolean {
  const cls = typeof (el as HTMLElement).className === "string"
    ? (el as HTMLElement).className.toLowerCase()
    : "";
  if (!cls) return false;
  return IGNORED_CONTAINER_CLASSES.some((token) => cls.includes(token));
}

function hasDirectIgnoreAttribute(el: Element | null | undefined): boolean {
  if (!el || typeof el.getAttribute !== "function") return false;
  return el.getAttribute("data-dcc-ignore") === "true";
}

export function isIgnoredByAttribute(el: Element | null | undefined): boolean {
  if (!el) return false;
  if (typeof el.closest === "function") {
    try {
      if (el.closest('[data-dcc-ignore="true"]')) return true;
    } catch {
      // Fallback to manual parent walk
    }
  }
  let cur: Element | null | undefined = el;
  let depth = 0;
  while (cur && depth < 16) {
    if (hasDirectIgnoreAttribute(cur)) return true;
    cur = (cur as HTMLElement).parentElement ?? null;
    depth += 1;
  }
  return false;
}

function isFocusCardWrapper(el: Element): boolean {
  const cls = typeof (el as HTMLElement).className === "string"
    ? (el as HTMLElement).className.toLowerCase()
    : "";
  if (cls && FOCUS_WRAPPER_CLASS_TOKENS.some((token) => cls.includes(token))) {
    return true;
  }
  if (typeof el.getAttribute === "function") {
    const tabIndex = el.getAttribute("tabindex");
    if (tabIndex === "0" || tabIndex === "-1") {
      return true;
    }
  }
  return false;
}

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

  if (isNonContainerTag(el) || hasIgnoredClass(el) || hasDirectIgnoreAttribute(el)) {
    return false;
  }

  const rect = (el as HTMLElement).getBoundingClientRect();
  if (
    rect.width < MIN_CARD_WIDTH ||
    rect.height < MIN_CARD_HEIGHT ||
    rect.width > MAX_CARD_WIDTH ||
    rect.height > MAX_CARD_HEIGHT
  ) {
    return false;
  }

  const hasImg = typeof el.querySelector === "function" && el.querySelector("img") !== null;
  if (hasImg) return true;

  return extractAppIdFromElementFiber(el, 12) !== null;
}

function countDistinctImgAppIds(el: Element): number {
  if (typeof el.querySelectorAll !== "function") return 0;
  const imgs = el.querySelectorAll("img");
  const ids = new Set<number>();
  for (let i = 0; i < imgs.length && ids.size <= 2; i += 1) {
    const img = imgs[i];
    const src = img.getAttribute?.("src") || (img as HTMLImageElement).currentSrc || "";
    const id = extractAppIdFromImageUrl(src);
    if (id !== null) ids.add(id);
  }
  return ids.size;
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
      const src = img.getAttribute?.("src") || img.currentSrc || "";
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
  if (!node || isIgnoredByAttribute(node)) return null;

  if (isNonContainerTag(node)) {
    const imgRect =
      typeof (node as HTMLElement).getBoundingClientRect === "function"
        ? (node as HTMLElement).getBoundingClientRect()
        : null;
    const nodeAppId =
      extractDirectDataOrImgAppId(node) ?? extractAppIdFromElementFiber(node, 14);

    let fallback: FoundCardMatch | null = null;
    let cur: Element | null = (node as HTMLElement).parentElement ?? null;

    for (let i = 0; i < 7 && cur; i += 1) {
      if (hasDirectIgnoreAttribute(cur)) return null;
      if (hasIgnoredClass(cur)) break;
      const distinctCount = countDistinctImgAppIds(cur);
      if (distinctCount > 1) {
        // Reached a multi-card grid or shelf wrapper; stop climbing.
        break;
      }

      if (isLikelyCardElement(cur)) {
        const appId = nodeAppId ?? extractAppIdFromCard(cur);
        if (appId !== null) {
          if (!imgRect) {
            return { element: cur as HTMLElement, appId };
          }
          const rect = (cur as HTMLElement).getBoundingClientRect();
          const fitsTightly =
            rect.width <= Math.max(imgRect.width * 1.45, imgRect.width + 64) &&
            rect.height <= Math.max(imgRect.height * 1.65, imgRect.height + 90);
          if (fitsTightly) {
            return { element: cur as HTMLElement, appId };
          }
          if (!fallback) {
            fallback = { element: cur as HTMLElement, appId };
          }
        }
      }
      cur = (cur as HTMLElement).parentElement ?? null;
    }

    return fallback;
  }

  let cur: Element | null | undefined = node;
  for (let i = 0; i < 6 && cur; i += 1) {
    if (hasDirectIgnoreAttribute(cur)) return null;
    if (countDistinctImgAppIds(cur) > 1) break;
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

export function resolveCardScopeElement(card: HTMLElement): HTMLElement {
  const cardRect =
    typeof card.getBoundingClientRect === "function" ? card.getBoundingClientRect() : null;
  let scope: HTMLElement = card;
  let preferredFocusScope: HTMLElement | null = null;
  let parent = card.parentElement;

  for (let i = 0; i < MAX_SCOPE_CLIMB && parent; i += 1) {
    if (isNonContainerTag(parent) || hasIgnoredClass(parent) || hasDirectIgnoreAttribute(parent)) {
      break;
    }
    if (countDistinctImgAppIds(parent) > 1) break;
    if (typeof parent.getBoundingClientRect === "function") {
      const rect = parent.getBoundingClientRect();
      if (rect.width > MAX_CARD_WIDTH || rect.height > MAX_CARD_HEIGHT) {
        break;
      }
      if (
        cardRect &&
        cardRect.width > 0 &&
        cardRect.height > 0 &&
        (rect.width > Math.max(cardRect.width * 1.9, cardRect.width + 140) ||
          rect.height > Math.max(cardRect.height * 1.9, cardRect.height + 160))
      ) {
        break;
      }
    }
    scope = parent;
    if (isFocusCardWrapper(parent)) {
      preferredFocusScope = parent;
    }
    parent = parent.parentElement;
  }

  return preferredFocusScope ?? scope;
}
