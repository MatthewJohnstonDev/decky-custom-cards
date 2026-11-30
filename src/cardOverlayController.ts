import { call } from "@decky/api";
import {
  DEFAULT_SETTINGS,
  type AchievementProgress,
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
  collectActiveMetrics,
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
  getCurrentPathname,
  getFocusedGamepadElement,
  getLocalAppData,
  fetchLocalAchievements,
  resolveSPWindow,
} from "./utils/steamClient";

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
}

export class CardOverlayController {
  private spWin: Window | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private observer: MutationObserver | null = null;
  private rafScheduled = false;
  private sweepIntervalId: number | null = null;
  private running = false;
  private lastSurface: RouteSurface = "other";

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
  };

  private activeCards = new Map<HTMLElement, number>();
  private cardScopes = new Map<HTMLElement, HTMLElement>();
  private focusedCard: HTMLElement | null = null;

  private protonCache = new Map<number, string | null>();
  private protonInflight = new Set<number>();
  private hltbCache = new Map<number, HltbData>();
  private hltbInflight = new Set<number>();
  private achCache = new Map<number, AchievementProgress | null>();
  private achInflight = new Set<number>();

  private onFocusInBound = (ev: Event) => {
    const target = ev.target as Element | null;
    this.updateFocusedFromElement(target);
  };

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    try {
      const loaded = await call<[], PluginSettings>("get_settings");
      if (loaded) {
        this.settings = loaded;
        this.notifyListeners();
      }
    } catch {
      // Keep default settings
    }

    this.attachToWindow();
    this.sweepIntervalId = window.setInterval(() => {
      if (!this.running) return;
      if (!this.spWin || !this.spWin.document?.body) {
        this.attachToWindow();
      }
      this.syncGamepadFocus();
      this.scanVisibleCards();
    }, 750);
  }

  stop(): void {
    this.running = false;
    if (this.sweepIntervalId !== null) {
      window.clearInterval(this.sweepIntervalId);
      this.sweepIntervalId = null;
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
    this.attachToWindow();
    this.applyStyles();
    this.syncGamepadFocus();
    this.scanVisibleCards();
    return this.diagnostics;
  }

  private notifyDiagnostics(next: DiagnosticsSnapshot): void {
    const same =
      this.diagnostics.spAttached === next.spAttached &&
      this.diagnostics.pathname === next.pathname &&
      this.diagnostics.surface === next.surface &&
      this.diagnostics.imgsScanned === next.imgsScanned &&
      this.diagnostics.cardsMatched === next.cardsMatched &&
      this.diagnostics.overlaysRendered === next.overlaysRendered;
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
    this.protonCache.clear();
    this.hltbCache.clear();
    this.achCache.clear();
    this.refreshExistingAndScan();
  }

  private attachToWindow(): void {
    const win = resolveSPWindow(this.spWin?.document);
    if (!win || !win.document?.head || !win.document?.body) return;
    if (this.spWin === win && this.observer) return;

    this.detachListeners();
    this.spWin = win;
    this.applyStyles();

    const doc = win.document;
    doc.addEventListener("focusin", this.onFocusInBound, true);

    const ObserverCtor =
      (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver ??
      MutationObserver;
    const observer = new ObserverCtor(() => {
      this.scheduleScan();
    });
    observer.observe(doc.body, {
      childList: true,
      subtree: true,
    });
    this.observer = observer;

    this.scheduleScan();
  }

  private detachListeners(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.spWin?.document) {
      this.spWin.document.removeEventListener("focusin", this.onFocusInBound, true);
    }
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
    style.textContent = buildOverlayStyles(this.settings);
    this.styleEl = style;
  }

  private scheduleScan(): void {
    if (this.rafScheduled || !this.spWin) return;
    this.rafScheduled = true;
    this.spWin.requestAnimationFrame(() => {
      this.rafScheduled = false;
      if (this.running) {
        this.scanVisibleCards();
      }
    });
  }

  private updateFocusedFromElement(target: Element | null): void {
    if (!target) {
      this.setFocusedCard(null);
      return;
    }
    for (const [card] of this.activeCards) {
      if (card === target || target.contains(card) || card.contains(target)) {
        this.setFocusedCard(card);
        return;
      }
    }
    const match = findCardElementFromNode(target);
    this.setFocusedCard(match?.element ?? null);
  }

  private syncGamepadFocus(): void {
    const focused = getFocusedGamepadElement() ?? this.spWin?.document?.activeElement ?? null;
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
    this.scanVisibleCards();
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

  private restoreNativeBadgesIn(root: Element | null | undefined): void {
    if (!root || typeof root.querySelectorAll !== "function") return;
    const tagged = root.querySelectorAll('[data-dcc-hidden-native="1"]');
    for (let i = 0; i < tagged.length; i += 1) {
      tagged[i].removeAttribute("data-dcc-hidden-native");
    }
  }

  private syncNativeBadgeVisibility(scopeEl: HTMLElement, card: HTMLElement): void {
    if (!this.settings.hideNativeDeckBadge) {
      this.restoreNativeBadgesIn(scopeEl);
      return;
    }

    const nativeSelector =
      '[class*="libraryassetimage_DeckVerified"], [class*="SteamDeckCompat"], [class*="DeckCompatBadge"], [class*="CompatCategory"], [class*="compatcategory_"], [class*="CompatIcon"], [class*="SVGIcon_SteamDeck"], [aria-label*="Steam Deck" i], [aria-label*="Deck Verified" i]';

    const bySelector = scopeEl.querySelectorAll(nativeSelector);
    for (let i = 0; i < bySelector.length; i += 1) {
      const node = bySelector[i] as HTMLElement;
      if (node.closest?.(".dcc-overlay")) continue;
      if (node.querySelector?.("img")) continue;
      node.setAttribute("data-dcc-hidden-native", "1");
    }

    const cardRect =
      typeof card.getBoundingClientRect === "function" ? card.getBoundingClientRect() : null;
    if (!cardRect || cardRect.width <= 0 || cardRect.height <= 0) return;

    const svgs = scopeEl.querySelectorAll("svg");
    for (let i = 0; i < svgs.length; i += 1) {
      const svg = svgs[i];
      if (svg.closest?.(".dcc-overlay")) continue;
      if (svg.getAttribute("data-dcc-hidden-native") === "1") continue;
      if (svg.closest?.('[data-dcc-hidden-native="1"]')) continue;

      const sRect = svg.getBoundingClientRect();
      if (sRect.width <= 0 || sRect.height <= 0) continue;
      if (sRect.width > 40 || sRect.height > 40) continue;

      const inBottomRightCorner =
        sRect.right >= cardRect.right - 46 && sRect.bottom >= cardRect.bottom - 46;
      const inBottomLeftCorner =
        sRect.left <= cardRect.left + 46 && sRect.bottom >= cardRect.bottom - 46;
      const inTopCorner = sRect.top <= cardRect.top + 46;

      if (!inBottomRightCorner && !inBottomLeftCorner && !inTopCorner) continue;

      // Also avoid hiding generic game-title/video overlays in the top corners; focus bottom corners for Verified icon
      if (!inBottomRightCorner && !inBottomLeftCorner) continue;

      let target: Element = svg;
      const parent = svg.parentElement;
      if (parent && parent !== card && parent !== scopeEl) {
        const pRect = parent.getBoundingClientRect();
        if (
          pRect.width <= 46 &&
          pRect.height <= 46 &&
          !parent.querySelector("img") &&
          !parent.querySelector(".dcc-overlay")
        ) {
          target = parent;
        }
      }
      target.setAttribute("data-dcc-hidden-native", "1");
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
      this.restoreNativeBadgesIn(card);

      const scope = this.cardScopes.get(card);
      if (scope) {
        this.restoreNativeBadgesIn(scope);
        scope.classList.remove("dcc-card-scope");
        this.cardScopes.delete(card);
      }
    } catch {
      // Card already detached
    }
  }

  private scanVisibleCards(): void {
    if (!this.spWin?.document?.body) {
      this.notifyDiagnostics({
        spAttached: false,
        pathname: "",
        surface: "other",
        imgsScanned: 0,
        cardsMatched: 0,
        overlaysRendered: 0,
        sampleAppIds: [],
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
      });
      return;
    }

    const doc = this.spWin.document;
    const imgs = doc.body.querySelectorAll("img");
    const discovered = new Map<HTMLElement, number>();
    const vw = this.spWin.innerWidth || 1280;
    const vh = this.spWin.innerHeight || 800;
    let visibleImgs = 0;

    for (let i = 0; i < imgs.length; i += 1) {
      const img = imgs[i];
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

    // Prune detached or invisible recycled cards
    for (const [card] of this.activeCards) {
      if (!card.isConnected || !discovered.has(card)) {
        this.removeOverlayFromCard(card);
        this.activeCards.delete(card);
      }
    }

    const layout = resolveEffectiveLayout(this.lastSurface, this.settings);
    const activeMetrics = collectActiveMetrics(this.settings);
    const missingProton: number[] = [];
    const missingHltb: Array<{ appId: number; name: string }> = [];
    const missingAch: number[] = [];
    let overlaysRendered = 0;

    for (const [card, appId] of discovered) {
      this.activeCards.set(card, appId);
      const scopeEl = resolveCardScopeElement(card);
      this.cardScopes.set(card, scopeEl);
      card.classList.add("dcc-card-scope");
      scopeEl.classList.add("dcc-card-scope");
      this.syncNativeBadgeVisibility(scopeEl, card);

      const local = getLocalAppData(appId);
      this.renderCardOverlay(card, appId, local, layout);
      if (card.querySelector(":scope > .dcc-overlay")) {
        overlaysRendered += 1;
      }

      if (!isNonSteamAppId(appId)) {
        if (
          activeMetrics.has("protondb") &&
          !this.protonCache.has(appId) &&
          !this.protonInflight.has(appId)
        ) {
          missingProton.push(appId);
        }
        if (
          activeMetrics.has("hltb") &&
          local?.displayName &&
          !this.hltbCache.has(appId) &&
          !this.hltbInflight.has(appId)
        ) {
          missingHltb.push({ appId, name: local.displayName });
        }
        if (
          activeMetrics.has("achievements") &&
          !this.achCache.has(appId) &&
          !this.achInflight.has(appId)
        ) {
          missingAch.push(appId);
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
    });

    if (missingProton.length > 0) this.queueProtonDb(missingProton);
    if (missingHltb.length > 0) this.queueHltb(missingHltb);
    if (missingAch.length > 0) this.queueAchievements(missingAch);
  }

  private queueProtonDb(appIds: number[]): void {
    const batch = appIds.slice(0, 16);
    batch.forEach((id) => this.protonInflight.add(id));
    call<[number[]], { results: Record<string, string | null> }>("fetch_protondb_batch", batch)
      .then((res) => {
        if (res?.results) {
          for (const id of batch) {
            const val = res.results[String(id)];
            this.protonCache.set(id, val ?? null);
          }
          this.rerenderMatchingCards(new Set(batch));
        }
      })
      .catch(() => {})
      .finally(() => {
        batch.forEach((id) => this.protonInflight.delete(id));
      });
  }

  private queueHltb(games: Array<{ appId: number; name: string }>): void {
    const batch = games.slice(0, 8);
    batch.forEach((g) => this.hltbInflight.add(g.appId));
    call<[Array<{ appId: number; name: string }>], { results: Record<string, HltbData> }>(
      "fetch_hltb_batch",
      batch
    )
      .then((res) => {
        if (res?.results) {
          const updatedIds = new Set<number>();
          for (const g of batch) {
            const entry = res.results[String(g.appId)];
            if (entry) {
              this.hltbCache.set(g.appId, entry);
              updatedIds.add(g.appId);
            }
          }
          if (updatedIds.size > 0) {
            this.rerenderMatchingCards(updatedIds);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        batch.forEach((g) => this.hltbInflight.delete(g.appId));
      });
  }

  private queueAchievements(appIds: number[]): void {
    for (const id of appIds.slice(0, 6)) {
      this.achInflight.add(id);
      fetchLocalAchievements(id)
        .then((prog) => {
          this.achCache.set(id, prog);
          if (prog) {
            this.rerenderMatchingCards(new Set([id]));
          }
        })
        .catch(() => {
          this.achCache.set(id, null);
        })
        .finally(() => {
          this.achInflight.delete(id);
        });
    }
  }

  private rerenderMatchingCards(appIds: Set<number>): void {
    const layout = resolveEffectiveLayout(this.lastSurface, this.settings);
    for (const [card, aid] of this.activeCards) {
      if (card.isConnected && appIds.has(aid)) {
        this.renderCardOverlay(card, aid, getLocalAppData(aid), layout);
      }
    }
  }

  private renderCardOverlay(
    card: HTMLElement,
    appId: number,
    local: LocalAppData | null,
    layout: CardSlotLayout
  ): void {
    const doc = card.ownerDocument;
    if (!doc) return;

    const computedPos = this.spWin?.getComputedStyle?.(card)?.position;
    if (computedPos === "static") {
      card.style.position = "relative";
      card.setAttribute("data-dcc-positioned", "1");
    }

    const tl = this.renderMetricElement(doc, layout.topLeft, appId, local);
    const tr = this.renderMetricElement(doc, layout.topRight, appId, local);
    const bl = this.renderMetricElement(doc, layout.bottomLeft, appId, local);
    const br = this.renderMetricElement(doc, layout.bottomRight, appId, local);
    const barLeft = this.renderMetricElement(doc, layout.bottomBarLeft, appId, local);
    const barRight = this.renderMetricElement(doc, layout.bottomBarRight, appId, local);
    const hasBar = Boolean(barLeft || barRight);

    let overlay = card.querySelector(":scope > .dcc-overlay") as HTMLDivElement | null;
    if (!tl && !tr && !bl && !br && !hasBar) {
      if (overlay) overlay.remove();
      return;
    }

    const signature = [
      layout.topLeft,
      layout.topRight,
      layout.bottomLeft,
      layout.bottomRight,
      layout.bottomBarLeft,
      layout.bottomBarRight,
      tl?.textContent ?? tl?.getAttribute("aria-label") ?? "",
      tr?.textContent ?? tr?.getAttribute("aria-label") ?? "",
      bl?.textContent ?? bl?.getAttribute("aria-label") ?? "",
      br?.textContent ?? br?.getAttribute("aria-label") ?? "",
      barLeft?.textContent ?? "",
      barRight?.textContent ?? "",
    ].join("|");

    if (overlay && overlay.getAttribute("data-dcc-sig") === signature) {
      return;
    }

    if (!overlay) {
      overlay = doc.createElement("div");
      card.appendChild(overlay);
    }

    overlay.className = hasBar ? "dcc-overlay dcc-overlay-has-bar" : "dcc-overlay";
    overlay.setAttribute("data-dcc-sig", signature);
    overlay.textContent = "";

    const appendCorner = (cls: string, node: HTMLElement | null) => {
      if (!node) return;
      const slot = doc.createElement("div");
      slot.className = `dcc-slot ${cls}`;
      slot.appendChild(node);
      overlay!.appendChild(slot);
    };

    appendCorner("dcc-slot-tl", tl);
    appendCorner("dcc-slot-tr", tr);
    appendCorner("dcc-slot-bl", bl);
    appendCorner("dcc-slot-br", br);

    if (hasBar) {
      const bar = doc.createElement("div");
      bar.className = "dcc-bottom-bar";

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
      const info = getDeckBadgeInfo(local?.deckCategory);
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
      const info = getProtonDbBadgeInfo(this.protonCache.get(appId));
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
      const ach = this.achCache.get(appId);
      if (!ach) return null;
      const pill = doc.createElement("span");
      pill.className = "dcc-pill";
      pill.textContent = `${ach.percent}% Ach`;
      return pill;
    }

    if (metric === "hltb") {
      const short = formatHltbShort(this.hltbCache.get(appId));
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
