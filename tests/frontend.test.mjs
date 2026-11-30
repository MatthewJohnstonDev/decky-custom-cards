import test from "node:test";
import assert from "node:assert/strict";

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

test("formatting helpers for playtime, disk size, last played, and HLTB", () => {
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

  assert.equal(
    formatHltbShort({
      status: "ok",
      gameName: "Hades",
      mainHours: 22.5,
      mainExtraHours: 47,
      completionistHours: 95,
      allStylesHours: 38,
    }),
    "22.5h"
  );
  assert.equal(formatHltbShort(null), null);
});

test("badge helpers, visibility rules, layout resolution, and route detection", () => {
  assert.deepEqual(getDeckBadgeInfo(3), { label: "Deck Verified", tone: "verified" });
  assert.deepEqual(getDeckBadgeInfo(2), { label: "Deck Playable", tone: "playable" });
  assert.deepEqual(getDeckBadgeInfo(1), { label: "Unsupported", tone: "unsupported" });
  assert.equal(getDeckBadgeInfo(0), null);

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
    enabled: true,
    showOnHome: true,
    showOnLibrary: true,
    visibilityMode: "always",
    badgeScale: "normal",
    backgroundOpacity: 0.82,
    hideNativeDeckBadge: false,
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

test("findCardElementFromNode resolves parent card container and never <img>", () => {
  const makeNode = (tagName, rect, className = "") => {
    const node = {
      nodeType: 1,
      tagName,
      className,
      parentElement: null,
      children: [],
      attrs: {},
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
    return node;
  };

  const shelf = makeNode("DIV", { width: 1200, height: 320 });
  const card = makeNode("DIV", { width: 180, height: 270 }, "library_card");
  const img = makeNode("IMG", { width: 180, height: 270 });
  img.attrs.src =
    "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145360/library_600x900.jpg";

  card.children.push(img);
  img.parentElement = card;
  shelf.children.push(card);
  card.parentElement = shelf;

  assert.equal(isLikelyCardElement(img), false);
  assert.equal(isLikelyCardElement(card), true);
  assert.equal(isLikelyCardElement(shelf), false);

  const match = findCardElementFromNode(img);
  assert.ok(match);
  assert.equal(match.element, card);
  assert.equal(match.appId, 1145360);

  // Outer shelf wraps multiple cards / >580px so scope stays tight on single card
  assert.equal(resolveCardScopeElement(card), card);

  const outerCardWrapper = makeNode("DIV", { width: 190, height: 295 }, "focus_wrap");
  outerCardWrapper.children.push(card);
  card.parentElement = outerCardWrapper;
  outerCardWrapper.parentElement = shelf;
  assert.equal(resolveCardScopeElement(card), outerCardWrapper);

  // A narrow document with one card still cannot be used as a card wrapper.
  const body = makeNode("BODY", { width: 200, height: 300 });
  body.children.push(outerCardWrapper);
  outerCardWrapper.parentElement = body;
  assert.equal(resolveCardScopeElement(card), outerCardWrapper);
});
