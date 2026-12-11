import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyRectCorner,
  collectActiveMetrics,
  detectRouteSurface,
  extractCompatCategories,
  formatDiskSize,
  formatHltbShort,
  formatPlaytime,
  formatRelativeLastPlayed,
  getDeckBadgeInfo,
  getProtonDbBadgeInfo,
  resolveEffectiveLayout,
  shouldShowSlot,
} from "../src/utils/cardHelpers.ts";
import {
  extractAppIdFromImageUrl,
  extractAppIdFromProps,
  findCardElementFromNode,
  isLikelyCardElement,
  isNonSteamAppId,
  resolveCardScopeElement,
} from "../src/utils/appIdExtractor.ts";
import {
  extractCompatClassesFromModules,
} from "../src/utils/compatClassMatcher.ts";
import {
  buildOverlayStyles,
} from "../src/styles/cardOverlayStyles.ts";
import {
  DEFAULT_SETTINGS,
} from "../src/types.ts";

function makeNode(tagName, rect, className = "", attrs = {}) {
  return {
    nodeType: 1,
    tagName,
    className,
    parentElement: null,
    children: [],
    attrs: { ...attrs },
    getAttribute(k) {
      return this.attrs[k] ?? null;
    },
    getBoundingClientRect() {
      return rect;
    },
    querySelector(sel) {
      if (sel === "img") {
        return this.querySelectorAll("img")[0] ?? null;
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel !== "img") return [];
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (String(c.tagName).toLowerCase() === "img") out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  };
}

function appendChild(parent, child) {
  parent.children.push(child);
  child.parentElement = parent;
  return child;
}

test("formatting helpers for playtime, disk size, last played, and HLTB metrics", () => {
  assert.equal(formatPlaytime(0), null);
  assert.equal(formatPlaytime(45), "45m");
  assert.equal(formatPlaytime(150), "2.5h");
  assert.equal(formatPlaytime(7500), "125h");

  assert.equal(formatDiskSize(0), null);
  assert.equal(formatDiskSize(500 * 1024 * 1024), "500 MB");
  assert.equal(formatDiskSize(48.2 * 1024 * 1024 * 1024), "48.2 GB");

  const now = 1_750_000_000;
  assert.equal(formatRelativeLastPlayed(0, now), null);
  assert.equal(formatRelativeLastPlayed(now - 1800, now), "Just now");
  assert.equal(formatRelativeLastPlayed(now - 7200, now), "2h ago");
  assert.equal(formatRelativeLastPlayed(now - 5 * 86400, now), "5d ago");
  assert.equal(formatRelativeLastPlayed(now - 90 * 86400, now), "3mo ago");

  const sampleHltb = {
    status: "ok",
    gameName: "Hades",
    mainHours: 22.5,
    mainExtraHours: 47,
    completionistHours: 95,
    allStylesHours: 38,
  };
  assert.equal(formatHltbShort(sampleHltb, "main"), "22.5h");
  assert.equal(formatHltbShort(sampleHltb, "main_extra"), "47h");
  assert.equal(formatHltbShort(sampleHltb, "completionist"), "95h");
  assert.equal(formatHltbShort({ ...sampleHltb, status: "not_found" }, "main"), null);
  assert.equal(formatHltbShort(null), null);
});

test("Deck & SteamOS compat mapping, visibility rules, layout resolution, and route detection", () => {
  assert.deepEqual(getDeckBadgeInfo(3), { label: "Deck Verified", tone: "verified" });
  assert.deepEqual(getDeckBadgeInfo(2), { label: "Deck Playable", tone: "playable" });
  assert.deepEqual(getDeckBadgeInfo(1), { label: "Unsupported", tone: "unsupported" });
  assert.equal(getDeckBadgeInfo(0), null);

  // SteamOS Compatibility category mapping (Legion Go S, Bazzite, etc.)
  assert.deepEqual(
    extractCompatCategories({ steam_deck_compat_category: 0, steam_os_compat_category: 2 }),
    { deckCategory: 0, steamOsCompatCategory: 2 }
  );
  assert.deepEqual(getDeckBadgeInfo(0, 2), { label: "SteamOS Compatible", tone: "verified" });
  assert.deepEqual(getDeckBadgeInfo(1, 2), { label: "SteamOS Compatible", tone: "verified" });
  assert.deepEqual(getDeckBadgeInfo(0, 1), { label: "SteamOS Unsupported", tone: "unsupported" });
  assert.deepEqual(getDeckBadgeInfo(3, 2), { label: "Deck Verified", tone: "verified" });

  assert.deepEqual(getProtonDbBadgeInfo("Platinum"), { label: "PLATINUM", tier: "platinum" });
  assert.equal(getProtonDbBadgeInfo("unknown"), null);

  assert.equal(detectRouteSurface("/library/home"), "home");
  assert.equal(detectRouteSurface("/library/collection/favorites"), "library");
  assert.equal(detectRouteSurface("/library/app/413150"), "other");
  assert.equal(detectRouteSurface("/wishlist-browser"), "other");
  assert.equal(detectRouteSurface("/decky-sync/pull"), "other");
  assert.equal(detectRouteSurface("/favorites"), "library");

  assert.equal(shouldShowSlot("corner", "always", false), true);
  assert.equal(shouldShowSlot("bar", "bar_on_focus", false), false);
  assert.equal(shouldShowSlot("bar", "bar_on_focus", true), true);
  assert.equal(shouldShowSlot("corner", "focused_only", false), false);

  const settings = {
    ...DEFAULT_SETTINGS,
    separateHomeLayout: true,
    libraryLayout: {
      topLeft: "deck_verified",
      topRight: "protondb",
      bottomLeft: "none",
      bottomRight: "none",
      bottomBarLeft: "playtime",
      bottomBarRight: "disk_size",
    },
    homeLayout: {
      topLeft: "hltb",
      topRight: "none",
      bottomLeft: "none",
      bottomRight: "none",
      bottomBarLeft: "last_played",
      bottomBarRight: "none",
    },
  };

  assert.equal(resolveEffectiveLayout("library", settings).topLeft, "deck_verified");
  assert.equal(resolveEffectiveLayout("home", settings).topLeft, "hltb");

  const active = collectActiveMetrics(settings);
  assert.ok(active.has("deck_verified"));
  assert.ok(active.has("protondb"));
  assert.ok(active.has("hltb"));
  assert.ok(!active.has("achievements"));
});

test("appIdExtractor parses Steam assets, non-Steam IDs, and props", () => {
  assert.equal(
    extractAppIdFromImageUrl("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/library_600x900.jpg"),
    413150
  );
  assert.equal(
    extractAppIdFromImageUrl("https://steamloopback.host/assets/1245620_library_capsule.jpg?t=123"),
    1245620
  );
  assert.equal(extractAppIdFromProps({ overview: { appid: 620 } }), 620);
  assert.equal(isNonSteamAppId(413150), false);
  assert.equal(isNonSteamAppId(2500000000), true);
});

test("findCardElementFromNode respects data-dcc-ignore on node or ancestor", () => {
  const wishlistRoot = makeNode(
    "DIV",
    { width: 900, height: 600 },
    "wishlist_browser",
    { "data-dcc-ignore": "true" }
  );
  const card = appendChild(wishlistRoot, makeNode("DIV", { width: 180, height: 270 }, "card"));
  const img = appendChild(
    card,
    makeNode("IMG", { width: 180, height: 270 }, "", {
      src: "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/library_600x900.jpg",
    })
  );

  // Ancestor has data-dcc-ignore="true" -> ignored
  assert.equal(findCardElementFromNode(img), null);
  assert.equal(findCardElementFromNode(card), null);

  // Direct data-dcc-ignore="true" on card -> ignored
  const normalShelf = makeNode("DIV", { width: 1200, height: 320 });
  const ignoredCard = appendChild(
    normalShelf,
    makeNode("DIV", { width: 180, height: 270 }, "card", { "data-dcc-ignore": "true" })
  );
  const img2 = appendChild(
    ignoredCard,
    makeNode("IMG", { width: 180, height: 270 }, "", {
      src: "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/620/library_600x900.jpg",
    })
  );
  assert.equal(findCardElementFromNode(img2), null);
});

test("findCardElementFromNode & deeper resolveCardScopeElement (up to 4 levels + focus root preference)", () => {
  const shelf = makeNode("DIV", { width: 1200, height: 320 });
  const card = makeNode("DIV", { width: 180, height: 270 }, "library_card");
  const img = appendChild(
    card,
    makeNode("IMG", { width: 180, height: 270 }, "", {
      src: "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145360/library_600x900.jpg",
    })
  );
  appendChild(shelf, card);

  assert.equal(isLikelyCardElement(img), false);
  assert.equal(isLikelyCardElement(card), true);
  assert.equal(isLikelyCardElement(shelf), false);

  const match = findCardElementFromNode(img);
  assert.ok(match);
  assert.equal(match.element, card);
  assert.equal(match.appId, 1145360);

  // Outer shelf > 580px so scope stays tight on single card
  assert.equal(resolveCardScopeElement(card), card);

  // 4-level Steam Home / Library DOM where native badge layer is a sibling 3 levels up
  const gridRow = makeNode("DIV", { width: 1200, height: 320 }, "grid_row");
  const outerNonFocusCell = appendChild(gridRow, makeNode("DIV", { width: 196, height: 300 }, "grid_cell"));
  const focusCardRoot = appendChild(
    outerNonFocusCell,
    makeNode("DIV", { width: 192, height: 294 }, "gpfocus appportrait_root", { tabindex: "0" })
  );
  // Sibling badge layer 3 levels above card
  appendChild(focusCardRoot, makeNode("DIV", { width: 24, height: 24 }, "_3xBadgeLayer"));
  const level2Wrap = appendChild(focusCardRoot, makeNode("DIV", { width: 184, height: 276 }, "layer_wrap"));
  const level1Wrap = appendChild(level2Wrap, makeNode("DIV", { width: 180, height: 270 }, "asset_wrap"));
  const innerCard = appendChild(level1Wrap, makeNode("DIV", { width: 180, height: 270 }, "img_box"));
  appendChild(
    innerCard,
    makeNode("IMG", { width: 180, height: 270 }, "", {
      src: "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145360/library_600x900.jpg",
    })
  );

  // Climbs 3 levels past level1Wrap & level2Wrap, encloses sibling badge layer, and prefers focusCardRoot over outerNonFocusCell
  assert.equal(resolveCardScopeElement(innerCard), focusCardRoot);

  // Narrow body tag still stops climbing
  const body = makeNode("BODY", { width: 200, height: 300 });
  const wrap = appendChild(body, makeNode("DIV", { width: 190, height: 295 }, "focus_wrap"));
  const soloCard = appendChild(wrap, makeNode("DIV", { width: 180, height: 270 }, "card"));
  assert.equal(resolveCardScopeElement(soloCard), wrap);
});

test("runtime Steam CSS class extraction and overlay style generation", () => {
  const mockModules = [
    {
      LibraryAssetImage: "_1abcAsset",
      DeckVerified: "_3kDeckVerifiedHash",
      SteamOSCompatIcon: "_9zSteamOsHash",
      CompatBadgeTooltip: "_ignoreTooltip",
    },
    {
      SteamDeckCompatBadge: "_7pCompatBadge",
      CompatibilityIcon: "_2qCompatIcon",
    },
    {
      // React component module should be ignored
      DeckVerified: () => null,
      render: () => null,
    },
  ];

  const resolved = extractCompatClassesFromModules(mockModules);
  assert.deepEqual(resolved.compatBadgeClasses, [
    "_2qCompatIcon",
    "_3kDeckVerifiedHash",
    "_7pCompatBadge",
    "_9zSteamOsHash",
  ]);
  assert.ok(!resolved.compatBadgeClasses.includes("_ignoreTooltip"));
  assert.ok(!resolved.compatBadgeClasses.includes("_1abcAsset"));

  // Replace mode includes runtime-resolved classes, modest z-index, and NO backdrop-filter
  const replaceCss = buildOverlayStyles(
    { ...DEFAULT_SETTINGS, nativeBadgeMode: "replace" },
    resolved.compatBadgeClasses
  );
  assert.ok(replaceCss.includes("._3kDeckVerifiedHash"));
  assert.ok(replaceCss.includes("._9zSteamOsHash"));
  assert.ok(replaceCss.includes(".dcc-card-scope :is("));
  assert.ok(replaceCss.includes("z-index: 6 !important;"));
  assert.ok(!replaceCss.includes("backdrop-filter"));

  // Keep Native (Auto-Dodge) mode does NOT hide native badges
  const dodgeCss = buildOverlayStyles(
    { ...DEFAULT_SETTINGS, nativeBadgeMode: "keep_dodge" },
    resolved.compatBadgeClasses
  );
  assert.ok(!dodgeCss.includes(".dcc-card-scope :is("));
  assert.ok(dodgeCss.includes(".dcc-slot-dodged"));
  assert.ok(dodgeCss.includes(".dcc-bar-dodge-br"));
  assert.ok(!dodgeCss.includes("backdrop-filter"));
});

test("classifyRectCorner maps native badge rects to the right card corner", () => {
  const cardRect = { left: 100, top: 100, right: 280, bottom: 370, width: 180, height: 270 };
  assert.equal(
    classifyRectCorner(cardRect, { left: 250, top: 340, right: 272, bottom: 362, width: 22, height: 22 }),
    "bottomRight"
  );
  assert.equal(
    classifyRectCorner(cardRect, { left: 108, top: 108, right: 130, bottom: 130, width: 22, height: 22 }),
    "topLeft"
  );
  assert.equal(
    classifyRectCorner(cardRect, { left: 170, top: 220, right: 200, bottom: 250, width: 30, height: 30 }),
    null
  );
});
