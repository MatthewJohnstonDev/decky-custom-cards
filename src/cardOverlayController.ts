import { call } from "@decky/api";
import {
  DEFAULT_SETTINGS,
  type AchievementProgress,
  type CardCorner,
  type CardMetric,
  type CardSlotLayout,
  type HltbData,
  type LocalAppData,
  type PluginSettings,
  type RouteSurface,
} from "./types";
import { buildOverlayStyles, STYLE_ELEMENT_ID } from "./styles/cardOverlayStyles";
import {
  findCardElementFromNode,
  isNonSteamAppId,
  resolveCardScopeElement,
} from "./utils/appIdExtractor";
import {
  classifyRectCorner,
  detectRouteSurface,
  formatDiskSize,
  formatHltbShort,
  formatPlaytime,
  formatRelativeLastPlayed,
  getDeckBadgeInfo,
  getProtonDbBadgeInfo,
  resolveEffectiveLayout,
} from "./utils/cardHelpers";
import {
  escapeCssClassToken,
  resolveSteamCompatClasses,
} from "./utils/steamClassResolver";
import {
  getCurrentPathname,
  getFocusedGamepadElement,
  getLocalAppData,
  fetchLocalAchievements,
  resolveSPWindow,
} from "./utils/steamClient";

const SCAN_INTERVAL_MS = 2000;
const SCAN_THROTTLE_MS = 150;
const RETRY_MS = 120_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const FALLBACK_COMPAT_BADGE_SELECTOR = [
  '[class*="DeckVerified"]',
  '[class*="SteamDeckCompat"]',
  '[class*="SteamOSCompat"]',
  '[class*="DeckCompatBadge"]',
  '[class*="CompatBadge"]',
  '[class*="CompatibilityIcon"]',
  '[class*="SVGIcon_SteamDeck"]',
  '[aria-label*="Deck Verified" i]',
  '[aria-label*="Deck Playable" i]',
  '[aria-label*="SteamOS Compatible" i]',
].join(", ");

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface NativeBadgeDetection {
  occupiedCorners: Set<CardCorner>;
  hasNativeCompatBadge: boolean;
}

type SettingsListener = (settings: PluginSettings) => void;
type DiagnosticsListener = (diag: DiagnosticsSnapshot) => void;

export interface DiagnosticsSnapshot {
  spAttached: boolean;
  pathname: string;
  surface: RouteSurface;
  imgsScanned: number;
  cardsMatched: number;
  overlaysRendered: number;
  sampleAppIds: number[];
  nativeBadgeClassesResolved: number;
}

export class CardOverlayController {
  private spWin: Window | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private observer: MutationObserver | null = null;
  private imageObserver: IntersectionObserver | null = null;
  private nearbyImages = new Set<HTMLImageElement>();
  private focusIntervalId: number | null = null;
  private scanTimeoutId: number | null = null;
  private attachedBody: HTMLElement | null = null;
  private lifecycle = 0;
  private cacheGeneration = 0;
  private sweepIntervalId: number | null = null;
  private running = false;
  private lastSurface: RouteSurface = "other";

  private resolvedCompatClasses: string[] = [];
  private resolvedCompatSelector = FALLBACK_COMPAT_BADGE_SELECTOR;

  private settings: PluginSettings = {
    ...DEFAULT_SETTINGS,
    libraryLayout: { ...DEFAULT_SETTINGS.libraryLayout },
    homeLayout: { ...DEFAULT_SETTINGS.homeLayout },
  };
  private listeners = new Set<SettingsListener>();
  private diagnosticsListeners = new Set<DiagnosticsListener>();
  private diagnostics: DiagnosticsSnapshot = {
    spAttached: false,
    pathname: "",
    surface: "other",
    imgsScanned: 0,
    cardsMatched: 0,
    overlaysRendered: 0,
    sampleAppIds: [],
    nativeBadgeClassesResolved: 0,
  };

  private activeCards = new Map<HTMLElement, number>();
  private cardScopes = new Map<HTMLElement, HTMLElement>();
  private renderStates = new WeakMap<HTMLElement, {
    key: string;
    overlay: HTMLElement | null;
  }>();
  private focusedCard: HTMLElement | null = null;

  private protonCache = new Map<number, CacheEntry<string | null>>();
  private protonInflight = false;
  private hltbCache = new Map<number, CacheEntry<HltbData | null>>();
  private hltbInflight = false;
  private achCache = new Map<number, CacheEntry<AchievementProgress | null>>();
  private achInflight = new Set<number>();

  private onViewportChange = () => this.scheduleScan();

  private onFocusInBound = (ev: Event) => {
    const target = ev.target as Element | null;
    this.updateFocusedFromElement(target);
  };

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const lifecycle = ++this.lifecycle;

    this.refreshResolvedSteamClasses();

    const initialSettings = this.settings;
    try {
      const loaded = await call<[], PluginSettings>("get_settings");
      if (loaded && lifecycle === this.lifecycle && this.settings === initialSettings) {
        this.settings = loaded;
        this.notifyListeners();
      }
    } catch {
      // Keep default settings
    }

    if (lifecycle !== this.lifecycle) return;
    this.attachToWindow();
    this.sweepIntervalId = window.setInterval(() => {
      if (this.resolvedCompatClasses.length === 0) {
        this.refreshResolvedSteamClasses();
      }
      this.attachToWindow();
      this.scanVisibleCards();
    }, SCAN_INTERVAL_MS);
    this.focusIntervalId = window.setInterval(() => {
      if (this.activeCards.size && this.settings.visibilityMode !== "always") {
        this.syncGamepadFocus();
      }
    }, 250);
  }

  stop(): void {
    this.running = false;
    this.lifecycle += 1;
    this.cancelScheduledScan();
    if (this.sweepIntervalId !== null) {
      window.clearInterval(this.sweepIntervalId);
      this.sweepIntervalId = null;
    }
    if (this.focusIntervalId !== null) {
      window.clearInterval(this.focusIntervalId);
      this.focusIntervalId = null;
    }
    this.detachListeners();
    this.clearAllOverlays();
    if (this.styleEl?.parentNode) {
      this.styleEl.parentNode.removeChild(this.styleEl);
    }
    this.styleEl = null;
    this.spWin = null;
  }

  getSettings(): PluginSettings {
    return this.settings;
  }

  getDiagnostics(): DiagnosticsSnapshot {
    return this.diagnostics;
  }

  subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeDiagnostics(listener: DiagnosticsListener): () => void {
    this.diagnosticsListeners.add(listener);
    listener(this.diagnostics);
    return () => {
      this.diagnosticsListeners.delete(listener);
    };
  }

  forceRescan(): DiagnosticsSnapshot {
    this.refreshResolvedSteamClasses(true);
    this.attachToWindow();
    this.applyStyles();
    this.scanVisibleCards(true);
    return this.diagnostics;
  }

  private refreshResolvedSteamClasses(force = false): void {
    try {
      const resolved = resolveSteamCompatClasses(force);
      const prevCount = this.resolvedCompatClasses.length;
      this.resolvedCompatClasses = resolved.compatBadgeClasses;
      const runtimePart = this.resolvedCompatClasses.map(
        (cls) => `.${escapeCssClassToken(cls)}`
      );
      this.resolvedCompatSelector =
        runtimePart.length > 0
          ? `${runtimePart.join(", ")}, ${FALLBACK_COMPAT_BADGE_SELECTOR}`
          : FALLBACK_COMPAT_BADGE_SELECTOR;
      if (this.resolvedCompatClasses.length !== prevCount && this.spWin) {
        this.applyStyles();
      }
    } catch {
      // Keep fallback selectors
    }
  }

  private notifyDiagnostics(next: DiagnosticsSnapshot): void {
    const same =
      this.diagnostics.spAttached === next.spAttached &&
      this.diagnostics.pathname === next.pathname &&
      this.diagnostics.surface === next.surface &&
      this.diagnostics.imgsScanned === next.imgsScanned &&
      this.diagnostics.cardsMatched === next.cardsMatched &&
      this.diagnostics.overlaysRendered === next.overlaysRendered &&
      this.diagnostics.nativeBadgeClassesResolved === next.nativeBadgeClassesResolved &&
      this.diagnostics.sampleAppIds.length === next.sampleAppIds.length &&
      this.diagnostics.sampleAppIds.every((id, index) => id === next.sampleAppIds[index]);
    this.diagnostics = next;
    if (same) return;
    for (const listener of this.diagnosticsListeners) {
      try {
        listener(this.diagnostics);
      } catch {
        // Ignore
      }
    }
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.settings);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  async updateSettings(partial: Partial<PluginSettings>): Promise<PluginSettings> {
    const prev = this.settings;
    const optimistic: PluginSettings = {
      ...prev,
      ...partial,
      libraryLayout: partial.libraryLayout ?? prev.libraryLayout,
      homeLayout: partial.homeLayout ?? prev.homeLayout,
    };
    this.settings = optimistic;
    this.notifyListeners();
    this.applyStyles();
    this.refreshExistingAndScan();

    try {
      const saved = await call<[Partial<PluginSettings>], PluginSettings>(
        "save_settings",
        partial
      );
      if (saved) {
        this.settings = saved;
        this.notifyListeners();
        this.applyStyles();
        this.refreshExistingAndScan();
      }
    } catch {
      // Retain optimistic settings locally
    }
    return this.settings;
  }

  async resetSettings(): Promise<PluginSettings> {
    try {
      const reset = await call<[], PluginSettings>("reset_settings");
      if (reset) {
        this.settings = reset;
        this.notifyListeners();
        this.applyStyles();
        this.refreshExistingAndScan();
      }
    } catch {
      this.settings = {
        ...DEFAULT_SETTINGS,
        libraryLayout: { ...DEFAULT_SETTINGS.libraryLayout },
        homeLayout: { ...DEFAULT_SETTINGS.homeLayout },
      };
      this.notifyListeners();
      this.applyStyles();
      this.refreshExistingAndScan();
    }
    return this.settings;
  }

  clearClientCaches(): void {
    this.cacheGeneration += 1;
    this.protonCache.clear();
    this.hltbCache.clear();
    this.achCache.clear();
    this.refreshExistingAndScan();
  }

  private attachToWindow(): void {
    const win = resolveSPWindow(this.spWin?.document);
    if (!win || !win.document?.head || !win.document?.body) return;
    if (this.spWin === win && this.attachedBody === win.document.body) return;

    this.detachListeners();
    this.clearAllOverlays();
    this.styleEl?.remove();
    this.styleEl = null;
    this.spWin = win;
    if (this.resolvedCompatClasses.length === 0) {
      this.refreshResolvedSteamClasses();
    }
    this.applyStyles();

    const doc = win.document;
    this.attachedBody = doc.body;
    doc.addEventListener("focusin", this.onFocusInBound, true);
    doc.addEventListener("load", this.onViewportChange, true);
    win.addEventListener("resize", this.onViewportChange);
    win.addEventListener("hashchange", this.onViewportChange);
    win.addEventListener("popstate", this.onViewportChange);

    const IntersectionObserverCtor = (win as Window & typeof globalThis).IntersectionObserver;
    if (IntersectionObserverCtor) {
      const imageObserver = new IntersectionObserverCtor((entries) => {
        if (this.imageObserver !== imageObserver) return;
        for (const entry of entries) {
          const img = entry.target as HTMLImageElement;
          if (entry.isIntersecting && doc.body?.contains(img)) this.nearbyImages.add(img);
          else this.nearbyImages.delete(img);
        }
        this.scheduleScan();
      }, { rootMargin: "120px" });
      this.imageObserver = imageObserver;
      doc.body.querySelectorAll("img").forEach((img) => imageObserver.observe(img));
    } else {
      doc.addEventListener("scroll", this.onViewportChange, { capture: true, passive: true });
    }

    const ObserverCtor = (win as Window & typeof globalThis).MutationObserver ?? MutationObserver;
    const observer = new ObserverCtor((records) => {
      let affectsCards = false;
      for (const record of records) {
        if ((record.target as Element).closest?.(".dcc-overlay")) continue;
        if (record.type === "attributes") {
          affectsCards = true;
          continue;
        }
        for (const node of Array.from(record.removedNodes)) {
          affectsCards = this.trackImagesIn(node, doc.body) || affectsCards;
        }
        for (const node of Array.from(record.addedNodes)) {
          affectsCards = this.trackImagesIn(node, doc.body) || affectsCards;
        }
      }
      if (affectsCards) this.scheduleScan();
    });
    observer.observe(doc.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "srcset", "data-appid", "data-app-id", "data-dcc-ignore"],
    });
    this.observer = observer;

    this.scheduleScan();
  }

  private trackImagesIn(node: Node, body: HTMLElement): boolean {
    if (node.nodeType !== 1) return false;
    const element = node as Element;
    if (element.classList.contains("dcc-overlay")) return false;
    const observer = this.imageObserver;
    if (observer) {
      const track = (img: HTMLImageElement) => {
        if (body.contains(img)) observer.observe(img);
        else {
          observer.unobserve(img);
          this.nearbyImages.delete(img);
        }
      };
      if (element.tagName === "IMG") track(element as HTMLImageElement);
      else element.querySelectorAll("img").forEach(track);
    }
    return true;
  }

  private detachListeners(): void {
    this.imageObserver?.disconnect();
    this.imageObserver = null;
    this.nearbyImages.clear();
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    const doc = this.attachedBody?.ownerDocument;
    const win = this.spWin;
    doc?.removeEventListener("focusin", this.onFocusInBound, true);
    doc?.removeEventListener("scroll", this.onViewportChange, true);
    doc?.removeEventListener("load", this.onViewportChange, true);
    win?.removeEventListener("resize", this.onViewportChange);
    win?.removeEventListener("hashchange", this.onViewportChange);
    win?.removeEventListener("popstate", this.onViewportChange);
    this.attachedBody = null;
  }

  private applyStyles(): void {
    const doc = this.spWin?.document;
    if (!doc?.head) return;
    let style = doc.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
    if (!style) {
      style = doc.createElement("style");
      style.id = STYLE_ELEMENT_ID;
      doc.head.appendChild(style);
    }
    const css = buildOverlayStyles(this.settings, this.resolvedCompatClasses);
    if (style.textContent !== css) style.textContent = css;
    this.styleEl = style;
  }

  private cancelScheduledScan(): void {
    if (this.scanTimeoutId === null) return;
    window.clearTimeout(this.scanTimeoutId);
    this.scanTimeoutId = null;
  }

  private scheduleScan(): void {
    if (this.scanTimeoutId !== null || !this.spWin || !this.running || !this.settings.enabled) return;
    this.scanTimeoutId = window.setTimeout(() => {
      this.scanTimeoutId = null;
      this.scanVisibleCards();
    }, SCAN_THROTTLE_MS);
  }

  private updateFocusedFromElement(target: Element | null): void {
    if (!target || !this.settings.enabled || this.settings.visibilityMode === "always") {
      this.setFocusedCard(null);
      return;
    }
    let wrapperMatch: HTMLElement | null = null;
    let ambiguousWrapper = false;
    for (const [card] of this.activeCards) {
      if (card.contains(target)) {
        this.setFocusedCard(card);
        return;
      }
      const scope = this.cardScopes.get(card);
      if (scope?.contains(target) && target.contains(card)) {
        ambiguousWrapper ||= wrapperMatch !== null;
        wrapperMatch = card;
      }
    }
    this.setFocusedCard(ambiguousWrapper ? null : wrapperMatch);
  }

  private syncGamepadFocus(): void {
    const doc = this.spWin?.document;
    const gamepadFocus = this.settings.visibilityMode === "always" ? null : getFocusedGamepadElement();
    const focused = gamepadFocus?.isConnected && gamepadFocus.ownerDocument === doc
      ? gamepadFocus
      : doc?.activeElement ?? null;
    this.updateFocusedFromElement(focused);
  }

  private setFocusedCard(cardEl: HTMLElement | null): void {
    if (this.focusedCard === cardEl) return;
    if (this.focusedCard) {
      this.focusedCard.classList.remove("dcc-card-focused");
    }
    this.focusedCard = cardEl;
    if (this.focusedCard) {
      this.focusedCard.classList.add("dcc-card-focused");
    }
  }

  private refreshExistingAndScan(): void {
    if (!this.settings.enabled) {
      this.clearAllOverlays();
      return;
    }
    this.scheduleScan();
  }

  private clearAllOverlays(): void {
    for (const [card] of this.activeCards) {
      this.removeOverlayFromCard(card);
    }
    this.activeCards.clear();
    this.cardScopes.clear();
    if (this.focusedCard) {
      this.focusedCard.classList.remove("dcc-card-focused");
      this.focusedCard = null;
    }
  }

  private removeOverlayFromCard(card: HTMLElement): void {
    try {
      const existing = card.querySelector(":scope > .dcc-overlay");
      if (existing) existing.remove();
      if (card.getAttribute("data-dcc-positioned") === "1") {
        card.style.position = "";
        card.removeAttribute("data-dcc-positioned");
      }
      card.classList.remove("dcc-card-focused");
      card.classList.remove("dcc-card-scope");
      this.renderStates.delete(card);

      const scope = this.cardScopes.get(card);
      if (scope) {
        scope.classList.remove("dcc-card-scope");
        this.cardScopes.delete(card);
      }
    } catch {
      // Card already detached
    }
  }

  private isElementVisible(el: Element): boolean {
    const style = this.spWin?.getComputedStyle?.(el);
    if (style) {
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        Number.parseFloat(style.opacity || "1") <= 0.05
      ) {
        return false;
      }
    }
    return true;
  }

  private detectNativeBadgesOnCard(
    card: HTMLElement,
    scopeEl: HTMLElement
  ): NativeBadgeDetection {
    const occupiedCorners = new Set<CardCorner>();
    let hasNativeCompatBadge = false;

    if (this.settings.nativeBadgeMode !== "keep_dodge") {
      return { occupiedCorners, hasNativeCompatBadge };
    }

    if (typeof card.getBoundingClientRect !== "function") {
      return { occupiedCorners, hasNativeCompatBadge };
    }
    const cardRect = card.getBoundingClientRect();
    if (cardRect.width <= 0 || cardRect.height <= 0) {
      return { occupiedCorners, hasNativeCompatBadge };
    }

    const inspectCandidate = (el: Element, isCompatCandidate: boolean) => {
      if (el === card || el === scopeEl) return;
      if (el.closest?.(".dcc-overlay")) return;
      if (String(el.tagName || "").toLowerCase() === "img") return;
      if (typeof el.querySelector === "function" && el.querySelector("img, .dcc-overlay")) {
        return;
      }
      if (!this.isElementVisible(el)) return;
      if (typeof (el as HTMLElement).getBoundingClientRect !== "function") return;
      const rect = (el as HTMLElement).getBoundingClientRect();
      const corner = classifyRectCorner(cardRect, rect);
      if (corner) {
        occupiedCorners.add(corner);
        if (isCompatCandidate) {
          hasNativeCompatBadge = true;
        }
      }
    };

    try {
      const compatMatches = scopeEl.querySelectorAll(this.resolvedCompatSelector);
      for (let i = 0; i < compatMatches.length; i += 1) {
        inspectCandidate(compatMatches[i], true);
      }
    } catch {
      // Ignore invalid selector fallback
    }

    try {
      const svgs = scopeEl.querySelectorAll("svg");
      for (let i = 0; i < svgs.length; i += 1) {
        inspectCandidate(svgs[i], false);
      }
    } catch {
      // Ignore
    }

    return { occupiedCorners, hasNativeCompatBadge };
  }

  private scanVisibleCards(force = false): void {
    this.cancelScheduledScan();
    if (!this.spWin?.document?.body) {
      this.notifyDiagnostics({
        spAttached: false,
        pathname: "",
        surface: "other",
        imgsScanned: 0,
        cardsMatched: 0,
        overlaysRendered: 0,
        sampleAppIds: [],
        nativeBadgeClassesResolved: this.resolvedCompatClasses.length,
      });
      return;
    }

    const pathname = getCurrentPathname(this.spWin);
    const surface = detectRouteSurface(pathname);
    this.lastSurface = surface;

    const surfaceEnabled =
      this.settings.enabled &&
      ((surface === "home" && this.settings.showOnHome) ||
        (surface === "library" && this.settings.showOnLibrary));

    if (!surfaceEnabled) {
      if (this.activeCards.size > 0) {
        this.clearAllOverlays();
      }
      this.notifyDiagnostics({
        spAttached: true,
        pathname,
        surface,
        imgsScanned: 0,
        cardsMatched: 0,
        overlaysRendered: 0,
        sampleAppIds: [],
        nativeBadgeClassesResolved: this.resolvedCompatClasses.length,
      });
      return;
    }

    const doc = this.spWin.document;
    const imgs = this.imageObserver && !force
      ? this.nearbyImages
      : Array.from(doc.body.querySelectorAll("img"));
    const discovered = new Map<HTMLElement, number>();
    const vw = this.spWin.innerWidth || 1280;
    const vh = this.spWin.innerHeight || 800;
    let visibleImgs = 0;

    for (const img of imgs) {
      if (typeof img.getBoundingClientRect !== "function") continue;
      const rect = img.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 60) continue;
      if (rect.bottom < -120 || rect.top > vh + 120 || rect.right < -120 || rect.left > vw + 120) {
        continue;
      }

      const style = this.spWin.getComputedStyle?.(img);
      if (
        style &&
        (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")
      ) {
        continue;
      }

      visibleImgs += 1;
      const match = findCardElementFromNode(img);
      if (match) {
        discovered.set(match.element, match.appId);
      }
    }

    const needsScope =
      this.settings.nativeBadgeMode !== "keep_both" ||
      this.settings.visibilityMode !== "always";
    const scopes = new Map<HTMLElement, HTMLElement>();
    if (needsScope) {
      for (const [card] of discovered) scopes.set(card, resolveCardScopeElement(card));
    }

    // Prune detached or invisible recycled cards
    for (const [card] of this.activeCards) {
      if (!card.isConnected || !discovered.has(card)) {
        this.removeOverlayFromCard(card);
        this.activeCards.delete(card);
      }
    }

    const layout = resolveEffectiveLayout(this.lastSurface, this.settings);
    const activeMetrics = new Set(Object.values(layout));
    const now = Date.now();
    const localById = new Map<number, LocalAppData | null>();
    const missingProton = new Set<number>();
    const missingHltb = new Map<number, string>();
    const missingAch = new Set<number>();
    let overlaysRendered = 0;

    for (const [card, appId] of discovered) {
      this.activeCards.set(card, appId);
      const scopeEl = scopes.get(card) ?? card;
      const previousScope = this.cardScopes.get(card);
      if (previousScope !== scopeEl) {
        previousScope?.classList.remove("dcc-card-scope");
        this.cardScopes.set(card, scopeEl);
      }
      if (this.settings.nativeBadgeMode === "replace") scopeEl.classList.add("dcc-card-scope");
      else scopeEl.classList.remove("dcc-card-scope");

      if (!localById.has(appId)) localById.set(appId, getLocalAppData(appId));
      const local = localById.get(appId) ?? null;
      const nativeDetection = this.detectNativeBadgesOnCard(card, scopeEl);
      this.renderCardOverlay(card, appId, local, layout, nativeDetection);
      if (this.renderStates.get(card)?.overlay) {
        overlaysRendered += 1;
      }

      // HLTB works for both Steam and Non-Steam games as long as we have a real display name
      if (
        activeMetrics.has("hltb") &&
        local?.displayName &&
        local.displayName !== `App ${appId}` &&
        !this.hltbInflight &&
        (this.hltbCache.get(appId)?.expiresAt ?? 0) <= now
      ) {
        missingHltb.set(appId, local.displayName);
      }

      // ProtonDB and Achievements apply only to Steam AppIDs
      if (!isNonSteamAppId(appId)) {
        if (
          activeMetrics.has("protondb") &&
          !this.protonInflight &&
          (this.protonCache.get(appId)?.expiresAt ?? 0) <= now
        ) {
          missingProton.add(appId);
        }
        if (
          activeMetrics.has("achievements") &&
          (this.achCache.get(appId)?.expiresAt ?? 0) <= now &&
          !this.achInflight.has(appId)
        ) {
          missingAch.add(appId);
        }
      }
    }

    this.notifyDiagnostics({
      spAttached: true,
      pathname,
      surface,
      imgsScanned: visibleImgs,
      cardsMatched: discovered.size,
      overlaysRendered,
      sampleAppIds: Array.from(discovered.values()).slice(0, 4),
      nativeBadgeClassesResolved: this.resolvedCompatClasses.length,
    });

    this.syncGamepadFocus();
    if (missingProton.size > 0) this.queueProtonDb(Array.from(missingProton).slice(0, 16));
    if (missingHltb.size > 0) {
      const games = Array.from(missingHltb).slice(0, 8).map(([appId, name]) => ({ appId, name }));
      this.queueHltb(games);
    }
    if (missingAch.size > 0) {
      this.queueAchievements(Array.from(missingAch).slice(0, 6 - this.achInflight.size));
    }
  }

  private async queueProtonDb(batch: number[]): Promise<void> {
    this.protonInflight = true;
    const generation = this.cacheGeneration;
    let results: Record<string, string | null> = {};
    try {
      results = (await call<[number[]], { results: Record<string, string | null> }>(
        "fetch_protondb_batch", batch
      ))?.results ?? {};
    } catch {
      // Retry after the cooldown below.
    } finally {
      this.protonInflight = false;
    }

    if (generation === this.cacheGeneration) {
      const now = Date.now();
      for (const id of batch) {
        const tier = results[id];
        this.protonCache.set(id, {
          value: tier === undefined ? this.protonCache.get(id)?.value ?? null : tier,
          expiresAt: now + (tier ? 7 * DAY_MS : tier === null ? DAY_MS : RETRY_MS),
        });
      }
    }
    this.scheduleScan();
  }

  private async queueHltb(batch: Array<{ appId: number; name: string }>): Promise<void> {
    this.hltbInflight = true;
    const generation = this.cacheGeneration;
    let results: Record<string, HltbData> = {};
    try {
      results = (await call<[typeof batch], { results: Record<string, HltbData> }>(
        "fetch_hltb_batch", batch
      ))?.results ?? {};
    } catch {
      // Retry after the cooldown below.
    } finally {
      this.hltbInflight = false;
    }

    if (generation === this.cacheGeneration) {
      const now = Date.now();
      for (const { appId } of batch) {
        const entry = results[appId];
        const usable = entry && entry.status !== "error";
        this.hltbCache.set(appId, {
          value: usable ? entry : this.hltbCache.get(appId)?.value ?? null,
          expiresAt: now + (usable ? 14 * DAY_MS : entry ? 6 * HOUR_MS : RETRY_MS),
        });
      }
    }
    this.scheduleScan();
  }

  private queueAchievements(appIds: number[]): void {
    const generation = this.cacheGeneration;
    for (const id of appIds) {
      this.achInflight.add(id);
      fetchLocalAchievements(id).then((value) => {
        if (generation === this.cacheGeneration) {
          this.achCache.set(id, { value, expiresAt: Date.now() + 300_000 });
        }
      }).finally(() => {
        this.achInflight.delete(id);
        this.scheduleScan();
      });
    }
  }

  private renderCardOverlay(
    card: HTMLElement,
    appId: number,
    local: LocalAppData | null,
    layout: CardSlotLayout,
    nativeDetection: NativeBadgeDetection
  ): void {
    const doc = card.ownerDocument;
    if (!doc) return;

    const dodgeEnabled = this.settings.nativeBadgeMode === "keep_dodge";
    const occupiedKey = dodgeEnabled
      ? Array.from(nativeDetection.occupiedCorners).sort().join(",")
      : "";
    const skipDuplicateCompat = dodgeEnabled && nativeDetection.hasNativeCompatBadge;
    const hltbShort = formatHltbShort(
      this.hltbCache.get(appId)?.value,
      this.settings.hltbMetric
    );

    const key = JSON.stringify([
      appId,
      layout,
      this.settings.nativeBadgeMode,
      this.settings.hltbMetric,
      occupiedKey,
      skipDuplicateCompat,
      local?.isInstalled,
      local?.isNonSteam,
      local?.deckCategory,
      local?.steamOsCompatCategory,
      local?.minutesPlayedForever,
      local?.sizeOnDiskBytes,
      local?.reviewPercent,
      local?.releaseYear,
      formatRelativeLastPlayed(local?.lastPlayedTimestamp),
      this.protonCache.get(appId)?.value,
      hltbShort,
      this.achCache.get(appId)?.value?.percent,
    ]);
    const previous = this.renderStates.get(card);
    if (previous?.key === key && (!previous.overlay || previous.overlay.parentElement === card)) {
      return;
    }

    const renderSlot = (metric: CardMetric) => {
      if (skipDuplicateCompat && metric === "deck_verified") return null;
      return this.renderMetricElement(doc, metric, appId, local);
    };

    const tl = renderSlot(layout.topLeft);
    const tr = renderSlot(layout.topRight);
    const bl = renderSlot(layout.bottomLeft);
    const br = renderSlot(layout.bottomRight);
    const barLeft = renderSlot(layout.bottomBarLeft);
    const barRight = renderSlot(layout.bottomBarRight);
    const hasBar = Boolean(barLeft || barRight);

    let overlay = previous?.overlay;
    if (!tl && !tr && !bl && !br && !hasBar) {
      overlay?.remove();
      this.renderStates.set(card, { key, overlay: null });
      return;
    }

    if (this.spWin?.getComputedStyle?.(card)?.position === "static") {
      card.style.position = "relative";
      card.setAttribute("data-dcc-positioned", "1");
    }

    if (overlay?.parentElement !== card) overlay = null;
    if (!overlay) {
      overlay = doc.createElement("div");
      card.appendChild(overlay);
    }

    overlay.className = hasBar ? "dcc-overlay dcc-overlay-has-bar" : "dcc-overlay";
    this.renderStates.set(card, { key, overlay });
    overlay.textContent = "";

    const appendCorner = (cls: string, corner: CardCorner, node: HTMLElement | null) => {
      if (!node) return;
      const slot = doc.createElement("div");
      const dodged = dodgeEnabled && nativeDetection.occupiedCorners.has(corner);
      slot.className = dodged ? `dcc-slot ${cls} dcc-slot-dodged` : `dcc-slot ${cls}`;
      slot.appendChild(node);
      overlay!.appendChild(slot);
    };

    appendCorner("dcc-slot-tl", "topLeft", tl);
    appendCorner("dcc-slot-tr", "topRight", tr);
    appendCorner("dcc-slot-bl", "bottomLeft", bl);
    appendCorner("dcc-slot-br", "bottomRight", br);

    if (hasBar) {
      const bar = doc.createElement("div");
      const barClasses = ["dcc-bottom-bar"];
      if (dodgeEnabled && nativeDetection.occupiedCorners.has("bottomLeft")) {
        barClasses.push("dcc-bar-dodge-bl");
      }
      if (dodgeEnabled && nativeDetection.occupiedCorners.has("bottomRight")) {
        barClasses.push("dcc-bar-dodge-br");
      }
      bar.className = barClasses.join(" ");

      const leftCell = doc.createElement("span");
      leftCell.className = "dcc-bar-cell";
      if (barLeft) leftCell.appendChild(barLeft);

      const rightCell = doc.createElement("span");
      rightCell.className = "dcc-bar-cell";
      if (barRight) rightCell.appendChild(barRight);

      bar.appendChild(leftCell);
      bar.appendChild(rightCell);
      overlay.appendChild(bar);
    }
  }

  private renderMetricElement(
    doc: Document,
    metric: CardMetric,
    appId: number,
    local: LocalAppData | null
  ): HTMLElement | null {
    if (metric === "none") return null;

    if (metric === "deck_verified") {
      const info = getDeckBadgeInfo(local?.deckCategory, local?.steamOsCompatCategory);
      if (!info) return null;
      const badge = doc.createElement("span");
      badge.className = `dcc-deck-circle dcc-deck-${info.tone}`;
      badge.setAttribute("aria-label", info.label);

      const svgNs = "http://www.w3.org/2000/svg";
      const svg = doc.createElementNS(svgNs, "svg");
      svg.setAttribute("viewBox", "0 0 24 24");

      if (info.tone === "verified") {
        const path = doc.createElementNS(svgNs, "path");
        path.setAttribute("d", "M6.5 12.4 L10.2 16 L17.6 8.4");
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "#ffffff");
        path.setAttribute("stroke-width", "2.8");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        svg.appendChild(path);
      } else if (info.tone === "playable") {
        const dot = doc.createElementNS(svgNs, "circle");
        dot.setAttribute("cx", "12");
        dot.setAttribute("cy", "7.2");
        dot.setAttribute("r", "1.7");
        dot.setAttribute("fill", "#12161c");
        const bar = doc.createElementNS(svgNs, "rect");
        bar.setAttribute("x", "10.5");
        bar.setAttribute("y", "10.6");
        bar.setAttribute("width", "3");
        bar.setAttribute("height", "7.4");
        bar.setAttribute("rx", "1.3");
        bar.setAttribute("fill", "#12161c");
        svg.appendChild(dot);
        svg.appendChild(bar);
      } else {
        const ring = doc.createElementNS(svgNs, "circle");
        ring.setAttribute("cx", "12");
        ring.setAttribute("cy", "12");
        ring.setAttribute("r", "6.5");
        ring.setAttribute("fill", "none");
        ring.setAttribute("stroke", "#d8dfe6");
        ring.setAttribute("stroke-width", "2.2");
        const slash = doc.createElementNS(svgNs, "line");
        slash.setAttribute("x1", "7.4");
        slash.setAttribute("y1", "16.6");
        slash.setAttribute("x2", "16.6");
        slash.setAttribute("y2", "7.4");
        slash.setAttribute("stroke", "#d8dfe6");
        slash.setAttribute("stroke-width", "2.2");
        slash.setAttribute("stroke-linecap", "round");
        svg.appendChild(ring);
        svg.appendChild(slash);
      }

      badge.appendChild(svg);
      return badge;
    }

    if (metric === "protondb") {
      if (isNonSteamAppId(appId)) return null;
      const info = getProtonDbBadgeInfo(this.protonCache.get(appId)?.value);
      if (!info) return null;
      const pill = doc.createElement("span");
      pill.className = `dcc-pill dcc-proton-${info.tier}`;
      pill.textContent = info.label;
      return pill;
    }

    if (metric === "playtime") {
      const text = formatPlaytime(local?.minutesPlayedForever);
      if (!text) return null;
      const pill = doc.createElement("span");
      pill.className = "dcc-pill";
      pill.textContent = text;
      return pill;
    }

    if (metric === "disk_size") {
      if (!local?.isInstalled) return null;
      const text = formatDiskSize(local.sizeOnDiskBytes);
      if (!text) return null;
      const pill = doc.createElement("span");
      pill.className = "dcc-pill";
      pill.textContent = text;
      return pill;
    }

    if (metric === "installed") {
      if (!local?.isInstalled) return null;
      const pill = doc.createElement("span");
      pill.className = "dcc-pill";
      const dot = doc.createElement("span");
      dot.className = "dcc-installed-dot";
      pill.appendChild(dot);
      pill.appendChild(doc.createTextNode("Installed"));
      return pill;
    }

    if (metric === "steam_reviews") {
      const pct = local?.reviewPercent;
      if (pct === null || pct === undefined) return null;
      const pill = doc.createElement("span");
      const cls =
        pct >= 70 ? "dcc-review-pos" : pct >= 40 ? "dcc-review-mix" : "dcc-review-neg";
      pill.className = `dcc-pill ${cls}`;
      pill.textContent = `${pct}%`;
      return pill;
    }

    if (metric === "last_played") {
      const rel = formatRelativeLastPlayed(local?.lastPlayedTimestamp);
      if (!rel) return null;
      const pill = doc.createElement("span");
      pill.className = "dcc-pill";
      pill.textContent = rel;
      return pill;
    }

    if (metric === "release_year") {
      if (!local?.releaseYear) return null;
      const pill = doc.createElement("span");
      pill.className = "dcc-pill";
      pill.textContent = String(local.releaseYear);
      return pill;
    }

    if (metric === "achievements") {
      const ach = this.achCache.get(appId)?.value;
      if (!ach) return null;
      const pill = doc.createElement("span");
      pill.className = "dcc-pill";
      pill.textContent = `${ach.percent}% Ach`;
      return pill;
    }

    if (metric === "hltb") {
      const short = formatHltbShort(
        this.hltbCache.get(appId)?.value,
        this.settings.hltbMetric
      );
      if (!short) return null;
      const pill = doc.createElement("span");
      pill.className = "dcc-pill";
      pill.textContent = `⏱ ${short}`;
      return pill;
    }

    if (metric === "non_steam") {
      if (!local?.isNonSteam && !isNonSteamAppId(appId)) return null;
      const pill = doc.createElement("span");
      pill.className = "dcc-pill";
      pill.textContent = "Non-Steam";
      return pill;
    }

    return null;
  }
}

export const cardOverlayController = new CardOverlayController();
