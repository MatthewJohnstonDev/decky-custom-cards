import type { BadgeScale, PluginSettings } from "../types";

export const STYLE_ELEMENT_ID = "decky-custom-cards-styles";

const SCALE_DIMENSIONS: Record<
  BadgeScale,
  { fontSize: string; padY: string; padX: string; circle: string; icon: string; barPad: string }
> = {
  compact: {
    fontSize: "9px",
    padY: "1px",
    padX: "5px",
    circle: "18px",
    icon: "11px",
    barPad: "3px 6px",
  },
  normal: {
    fontSize: "10px",
    padY: "2px",
    padX: "6px",
    circle: "22px",
    icon: "13px",
    barPad: "4px 7px",
  },
  large: {
    fontSize: "11.5px",
    padY: "3px",
    padX: "7px",
    circle: "26px",
    icon: "15px",
    barPad: "5px 8px",
  },
};

export function buildOverlayStyles(settings: PluginSettings): string {
  const dims = SCALE_DIMENSIONS[settings.badgeScale] ?? SCALE_DIMENSIONS.normal;
  const opacity = Math.max(0.55, Math.min(0.95, settings.backgroundOpacity ?? 0.82));

  const hideNativeCss = settings.hideNativeDeckBadge
    ? `
[data-dcc-hidden-native="1"] {
  display: none !important;
  opacity: 0 !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
.dcc-card-scope [class*="libraryassetimage_DeckVerified"],
.dcc-card-scope [class*="SteamDeckCompat"]:not(.dcc-overlay):not(.dcc-deck-circle):not(.dcc-pill),
.dcc-card-scope [class*="DeckCompatBadge"]:not(.dcc-overlay):not(.dcc-deck-circle):not(.dcc-pill),
.dcc-card-scope [class*="CompatCategory"]:not(.dcc-overlay):not(.dcc-deck-circle):not(.dcc-pill),
.dcc-card-scope [class*="compatcategory_"]:not(.dcc-overlay):not(.dcc-deck-circle):not(.dcc-pill),
.dcc-card-scope [class*="CompatIcon"]:not(.dcc-overlay):not(.dcc-deck-circle):not(.dcc-pill),
.dcc-card-scope [class*="SVGIcon_SteamDeck"] {
  opacity: 0 !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
`
    : "";

  const visibilityCss =
    settings.visibilityMode === "focused_only"
      ? `
.dcc-overlay {
  opacity: 0;
  transition: opacity 120ms ease;
}
.dcc-card-focused > .dcc-overlay,
.dcc-card-focused .dcc-overlay,
.gpfocus .dcc-overlay,
.gpfocuswithin .dcc-overlay,
:focus-within > .dcc-overlay {
  opacity: 1;
}
`
      : settings.visibilityMode === "bar_on_focus"
        ? `
.dcc-bottom-bar {
  opacity: 0;
  transform: translateY(4px);
  transition: opacity 130ms ease, transform 130ms ease;
}
.dcc-card-focused > .dcc-overlay > .dcc-bottom-bar,
.dcc-card-focused .dcc-bottom-bar,
.gpfocus .dcc-bottom-bar,
.gpfocuswithin .dcc-bottom-bar,
:focus-within > .dcc-overlay > .dcc-bottom-bar {
  opacity: 1;
  transform: translateY(0);
}
`
        : "";

  return `
.dcc-overlay {
  position: absolute !important;
  inset: 0 !important;
  pointer-events: none !important;
  z-index: 99 !important;
  overflow: hidden !important;
  border-radius: inherit;
  font-family: "Motiva Sans", "Segoe UI", Arial, sans-serif;
}

.dcc-slot {
  position: absolute;
  display: inline-flex;
  align-items: center;
  max-width: calc(50% - 8px);
  pointer-events: none;
}

.dcc-slot-tl { top: 6px; left: 6px; }
.dcc-slot-tr { top: 6px; right: 6px; justify-content: flex-end; }
.dcc-slot-bl { bottom: 6px; left: 6px; }
.dcc-slot-br { bottom: 6px; right: 6px; justify-content: flex-end; }

.dcc-overlay-has-bar .dcc-slot-bl,
.dcc-overlay-has-bar .dcc-slot-br {
  bottom: 28px;
}

.dcc-bottom-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: ${dims.barPad};
  background: linear-gradient(180deg, rgba(10, 14, 20, ${Math.max(0.4, opacity - 0.16).toFixed(2)}) 0%, rgba(10, 14, 20, ${Math.min(0.96, opacity + 0.1).toFixed(2)}) 100%);
  backdrop-filter: blur(6px);
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.dcc-bar-cell {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dcc-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: ${dims.padY} ${dims.padX};
  border-radius: 4px;
  font-size: ${dims.fontSize};
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0.02em;
  color: #e6edf5;
  background: rgba(12, 17, 24, ${opacity.toFixed(2)});
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow: 0 2px 5px rgba(0, 0, 0, 0.45);
  white-space: nowrap;
}

.dcc-bottom-bar .dcc-pill {
  background: transparent;
  border: none;
  box-shadow: none;
  padding: 0 2px;
}

.dcc-deck-circle {
  width: ${dims.circle};
  height: ${dims.circle};
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1.5px solid rgba(11, 14, 20, 0.85);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.6);
}

.dcc-deck-circle svg {
  width: ${dims.icon};
  height: ${dims.icon};
}

.dcc-deck-verified { background: #59bf40; }
.dcc-deck-playable { background: #f0b429; }
.dcc-deck-unsupported { background: #4b535e; }

.dcc-proton-platinum {
  background: linear-gradient(135deg, #dceeff 0%, #a5bed8 100%);
  color: #0e141b;
  border-color: rgba(11, 14, 20, 0.55);
}
.dcc-proton-gold {
  background: linear-gradient(135deg, #f3d76b 0%, #cfa832 100%);
  color: #0e141b;
  border-color: rgba(11, 14, 20, 0.55);
}
.dcc-proton-silver {
  background: linear-gradient(135deg, #cfd6dd 0%, #99a3ad 100%);
  color: #0e141b;
  border-color: rgba(11, 14, 20, 0.55);
}
.dcc-proton-bronze {
  background: linear-gradient(135deg, #d68d46 0%, #b36624 100%);
  color: #ffffff;
  border-color: rgba(11, 14, 20, 0.55);
}
.dcc-proton-borked {
  background: linear-gradient(135deg, #d94c4c 0%, #a82828 100%);
  color: #ffffff;
  border-color: rgba(11, 14, 20, 0.55);
}
.dcc-proton-native {
  background: linear-gradient(135deg, #59bf40 0%, #3d9a2b 100%);
  color: #ffffff;
  border-color: rgba(11, 14, 20, 0.55);
}

.dcc-review-pos { color: #7cd0ff; border-color: rgba(102, 192, 244, 0.45); }
.dcc-review-mix { color: #e0c796; border-color: rgba(185, 160, 116, 0.45); }
.dcc-review-neg { color: #f08a7c; border-color: rgba(201, 91, 76, 0.48); }

.dcc-installed-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #59bf40;
  box-shadow: 0 0 6px #59bf40;
}

${visibilityCss}
${hideNativeCss}
`;
}
