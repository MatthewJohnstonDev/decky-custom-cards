import React, { useEffect, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  ButtonItem,
  DropdownItem,
  Field,
  PanelSection,
  PanelSectionRow,
  SliderField,
  ToggleField,
} from "@decky/ui";
import type { CardOverlayController, DiagnosticsSnapshot } from "../cardOverlayController";
import {
  LAYOUT_PRESETS,
  type BadgeScale,
  type CacheStats,
  type CardMetric,
  type CardSlotLayout,
  type HltbMetric,
  type LayoutPreset,
  type NativeBadgeMode,
  type PluginSettings,
  type VisibilityMode,
} from "../types";

interface SettingsPanelProps {
  controller: CardOverlayController;
}

const METRIC_OPTIONS: { data: CardMetric; label: string }[] = [
  { data: "none", label: "Off (Empty)" },
  { data: "deck_verified", label: "Deck / SteamOS Compat Badge" },
  { data: "protondb", label: "ProtonDB Tier" },
  { data: "playtime", label: "Playtime" },
  { data: "disk_size", label: "Installed Disk Size" },
  { data: "installed", label: "Installed Indicator" },
  { data: "steam_reviews", label: "Steam Review %" },
  { data: "last_played", label: "Last Played" },
  { data: "release_year", label: "Release Year" },
  { data: "achievements", label: "Achievements %" },
  { data: "hltb", label: "HowLongToBeat Time" },
  { data: "non_steam", label: "Non-Steam Tag" },
];

const VISIBILITY_OPTIONS: { data: VisibilityMode; label: string }[] = [
  { data: "always", label: "Show Always" },
  { data: "bar_on_focus", label: "Corners Always, Bottom Bar on Focus" },
  { data: "focused_only", label: "Focused Card Only" },
];

const NATIVE_BADGE_OPTIONS: { data: NativeBadgeMode; label: string }[] = [
  { data: "keep_dodge", label: "Keep Native (Auto-Dodge)" },
  { data: "replace", label: "Replace with Custom" },
  { data: "keep_both", label: "Keep Both (No Dodge)" },
];

const NATIVE_BADGE_DESCRIPTIONS: Record<NativeBadgeMode, string> = {
  keep_dodge: "Leaves Steam's Deck/SteamOS badges untouched and auto-offsets conflicting slots.",
  replace: "Hides Steam's native Deck & SteamOS badges using runtime-resolved classes.",
  keep_both: "Shows both Steam's native badges and your custom slots with no auto-dodge.",
};

const HLTB_METRIC_OPTIONS: { data: HltbMetric; label: string }[] = [
  { data: "main", label: "Main Story" },
  { data: "main_extra", label: "Main + Extra" },
  { data: "completionist", label: "Completionist" },
];

const HLTB_SAMPLE_TEXT: Record<HltbMetric, string> = {
  main: "⏱ 18h",
  main_extra: "⏱ 34h",
  completionist: "⏱ 62h",
};

const SCALE_OPTIONS: { data: BadgeScale; label: string }[] = [
  { data: "compact", label: "Compact" },
  { data: "normal", label: "Normal" },
  { data: "large", label: "Large" },
];

const SAMPLE_METRIC_TEXT: Record<CardMetric, string | null> = {
  none: null,
  deck_verified: "✓",
  protondb: "PLATINUM",
  playtime: "42.5h",
  disk_size: "48.2 GB",
  installed: "● Installed",
  steam_reviews: "96%",
  last_played: "2d ago",
  release_year: "2024",
  achievements: "75% Ach",
  hltb: "⏱ 18h",
  non_steam: "Non-Steam",
};

const SLOT_FIELDS: { key: keyof CardSlotLayout; label: string }[] = [
  { key: "topLeft", label: "Top-Left Corner" },
  { key: "topRight", label: "Top-Right Corner" },
  { key: "bottomLeft", label: "Bottom-Left Corner" },
  { key: "bottomRight", label: "Bottom-Right Corner" },
  { key: "bottomBarLeft", label: "Bottom Bar (Left)" },
  { key: "bottomBarRight", label: "Bottom Bar (Right)" },
];

const MiniPreviewPill: React.FC<{ metric: CardMetric; hltbMetric: HltbMetric }> = ({
  metric,
  hltbMetric,
}) => {
  const txt = metric === "hltb" ? HLTB_SAMPLE_TEXT[hltbMetric] : SAMPLE_METRIC_TEXT[metric];
  if (!txt) return null;

  if (metric === "deck_verified") {
    return (
      <span
        style={{
          width: "18px",
          height: "18px",
          borderRadius: "50%",
          backgroundColor: "#59bf40",
          color: "#ffffff",
          fontSize: "11px",
          fontWeight: 800,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          border: "1.5px solid #0b0e14",
        }}
      >
        ✓
      </span>
    );
  }

  return (
    <span
      style={{
        padding: "1px 5px",
        borderRadius: "4px",
        fontSize: "9px",
        fontWeight: 700,
        backgroundColor: metric === "protondb" ? "#b7d0e8" : "rgba(12, 17, 24, 0.85)",
        color: metric === "protondb" ? "#0e141b" : "#e6edf5",
        border: "1px solid rgba(255,255,255,0.2)",
        whiteSpace: "nowrap",
      }}
    >
      {txt}
    </span>
  );
};

type SettingsView = "main" | "library_slots" | "home_slots" | "appearance";

// Persisted across QAM remounts (e.g. when DropdownItem opens/closes a context menu overlay).
let persistedView: SettingsView = "main";

export const SettingsPanel: React.FC<SettingsPanelProps> = ({ controller }) => {
  const [view, setViewState] = useState<SettingsView>(() => persistedView);
  const setView = (next: SettingsView) => {
    persistedView = next;
    setViewState(next);
  };
  const [settings, setSettings] = useState<PluginSettings>(() => controller.getSettings());
  const [diag, setDiag] = useState<DiagnosticsSnapshot>(() => controller.getDiagnostics());
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshCacheStats = async () => {
    try {
      const stats = await call<[], CacheStats>("get_cache_stats");
      setCacheStats(stats);
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    const unsub = controller.subscribe(setSettings);
    const unsubDiag = controller.subscribeDiagnostics(setDiag);
    refreshCacheStats();
    return () => {
      unsub();
      unsubDiag();
    };
  }, [controller]);

  const handleClearCache = async () => {
    setBusy(true);
    try {
      const res = await call<[], { ok: boolean; message: string }>("clear_cache");
      controller.clearClientCaches();
      toaster.toast({ title: "Custom Cards", body: res.message });
      await refreshCacheStats();
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      await controller.resetSettings();
      toaster.toast({ title: "Custom Cards", body: "Settings reset to defaults." });
    } finally {
      setBusy(false);
    }
  };

  const applyPreset = (layoutKey: "libraryLayout" | "homeLayout", preset: LayoutPreset) => {
    const patch: Partial<PluginSettings> = {
      [layoutKey]: { ...preset.layout },
    };
    if (preset.visibilityMode) {
      patch.visibilityMode = preset.visibilityMode;
    }
    if (preset.nativeBadgeMode) {
      patch.nativeBadgeMode = preset.nativeBadgeMode;
    }
    controller.updateSettings(patch);
    toaster.toast({ title: "Custom Cards", body: `Applied "${preset.name}" preset.` });
  };

  if (view === "library_slots" || view === "home_slots") {
    const isHome = view === "home_slots";
    const layoutKey = isHome ? "homeLayout" : "libraryLayout";
    const layout = isHome ? settings.homeLayout : settings.libraryLayout;
    const hasBar =
      layout.bottomBarLeft !== "none" || layout.bottomBarRight !== "none";
    const usesHltb = Object.values(layout).includes("hltb");
    const showNativeHint = settings.nativeBadgeMode !== "replace";

    return (
      <div>
        <PanelSection title={isHome ? "Home Card Slots" : "Library Card Slots"}>
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => setView("main")}>
              ← Back
            </ButtonItem>
          </PanelSectionRow>

          {/* Live Miniature Preview */}
          <PanelSectionRow>
            <Field label="Live Card Preview" childrenLayout="below">
              <div
                style={{
                  position: "relative",
                  width: "120px",
                  height: "172px",
                  margin: "6px auto 2px",
                  borderRadius: "8px",
                  background: "linear-gradient(155deg, #27394f 0%, #141c26 100%)",
                  border: "1px solid rgba(255,255,255,0.18)",
                  overflow: "hidden",
                }}
              >
                <div style={{ position: "absolute", top: "6px", left: "6px" }}>
                  <MiniPreviewPill metric={layout.topLeft} hltbMetric={settings.hltbMetric} />
                </div>
                <div style={{ position: "absolute", top: "6px", right: "6px" }}>
                  <MiniPreviewPill metric={layout.topRight} hltbMetric={settings.hltbMetric} />
                </div>
                <div style={{ position: "absolute", bottom: hasBar ? "26px" : "6px", left: "6px" }}>
                  <MiniPreviewPill metric={layout.bottomLeft} hltbMetric={settings.hltbMetric} />
                </div>
                <div
                  style={{
                    position: "absolute",
                    bottom: hasBar
                      ? showNativeHint && settings.nativeBadgeMode === "keep_dodge"
                        ? "46px"
                        : "26px"
                      : showNativeHint && settings.nativeBadgeMode === "keep_dodge"
                        ? "26px"
                        : "6px",
                    right: "6px",
                  }}
                >
                  <MiniPreviewPill metric={layout.bottomRight} hltbMetric={settings.hltbMetric} />
                </div>
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "10px",
                    color: "rgba(255,255,255,0.38)",
                    fontWeight: 700,
                    pointerEvents: "none",
                  }}
                >
                  GAME COVER
                </div>
                {hasBar && (
                  <div
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      bottom: 0,
                      padding:
                        showNativeHint && settings.nativeBadgeMode === "keep_dodge"
                          ? "3px 22px 3px 5px"
                          : "3px 5px",
                      background:
                        "linear-gradient(180deg, rgba(10, 14, 20, 0.72) 0%, rgba(8, 12, 18, 0.94) 100%)",
                      borderTop: "1px solid rgba(255,255,255,0.12)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <MiniPreviewPill
                      metric={layout.bottomBarLeft}
                      hltbMetric={settings.hltbMetric}
                    />
                    <MiniPreviewPill
                      metric={layout.bottomBarRight}
                      hltbMetric={settings.hltbMetric}
                    />
                  </div>
                )}
                {showNativeHint && (
                  <span
                    title="Steam native badge safe zone"
                    style={{
                      position: "absolute",
                      right: "4px",
                      bottom: "3px",
                      width: "14px",
                      height: "14px",
                      borderRadius: "50%",
                      backgroundColor: "rgba(89, 191, 64, 0.85)",
                      color: "#ffffff",
                      fontSize: "9px",
                      fontWeight: 800,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      border: "1px solid rgba(11, 14, 20, 0.8)",
                      pointerEvents: "none",
                    }}
                  >
                    ✓
                  </span>
                )}
              </div>
            </Field>
          </PanelSectionRow>

          {SLOT_FIELDS.map((slot) => (
            <PanelSectionRow key={slot.key}>
              <DropdownItem
                label={slot.label}
                layout="below"
                childrenContainerWidth="max"
                rgOptions={METRIC_OPTIONS}
                selectedOption={layout[slot.key]}
                onChange={(opt) => {
                  if (!opt?.data) return;
                  controller.updateSettings({
                    [layoutKey]: {
                      ...layout,
                      [slot.key]: opt.data as CardMetric,
                    },
                  });
                }}
              />
            </PanelSectionRow>
          ))}

          {usesHltb && (
            <PanelSectionRow>
              <DropdownItem
                label="HLTB Display Metric"
                layout="below"
                childrenContainerWidth="max"
                rgOptions={HLTB_METRIC_OPTIONS}
                selectedOption={settings.hltbMetric}
                onChange={(opt) =>
                  opt?.data && controller.updateSettings({ hltbMetric: opt.data as HltbMetric })
                }
              />
            </PanelSectionRow>
          )}
        </PanelSection>

        <PanelSection title="1-Click Presets">
          {LAYOUT_PRESETS.map((preset) => (
            <PanelSectionRow key={preset.id}>
              <ButtonItem
                layout="below"
                description={preset.description}
                onClick={() => applyPreset(layoutKey, preset)}
              >
                {preset.name}
              </ButtonItem>
            </PanelSectionRow>
          ))}
        </PanelSection>
      </div>
    );
  }

  if (view === "appearance") {
    return (
      <div>
        <PanelSection title="Appearance & Cache">
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => setView("main")}>
              ← Back
            </ButtonItem>
          </PanelSectionRow>

          <PanelSectionRow>
            <DropdownItem
              label="Badge Size"
              layout="below"
              childrenContainerWidth="max"
              rgOptions={SCALE_OPTIONS}
              selectedOption={settings.badgeScale}
              onChange={(opt) =>
                opt?.data && controller.updateSettings({ badgeScale: opt.data as BadgeScale })
              }
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <DropdownItem
              label="HLTB Display Metric"
              description="Choose which HowLongToBeat estimate to display on cards."
              layout="below"
              childrenContainerWidth="max"
              rgOptions={HLTB_METRIC_OPTIONS}
              selectedOption={settings.hltbMetric}
              onChange={(opt) =>
                opt?.data && controller.updateSettings({ hltbMetric: opt.data as HltbMetric })
              }
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <SliderField
              label="Badge Background Opacity"
              value={Math.round(settings.backgroundOpacity * 100)}
              min={55}
              max={95}
              step={5}
              showValue
              valueSuffix="%"
              onChange={(val) =>
                controller.updateSettings({ backgroundOpacity: Number(val) / 100 })
              }
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <Field
              label="Cached External Data"
              childrenLayout="below"
              description={
                cacheStats
                  ? `ProtonDB: ${cacheStats.protondbCount} games · HLTB: ${cacheStats.hltbCount} games`
                  : "Loading..."
              }
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem layout="below" disabled={busy} onClick={handleClearCache}>
              Clear ProtonDB & HLTB Cache
            </ButtonItem>
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem layout="below" disabled={busy} onClick={handleReset}>
              Reset Settings to Defaults
            </ButtonItem>
          </PanelSectionRow>
        </PanelSection>
      </div>
    );
  }

  return (
    <div>
      <PanelSection title="Custom Cards">
        <PanelSectionRow>
          <ToggleField
            label="Enable Card Overlays"
            checked={settings.enabled}
            onChange={(val) => controller.updateSettings({ enabled: val })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show on Home"
            checked={settings.showOnHome}
            onChange={(val) => controller.updateSettings({ showOnHome: val })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show on Library"
            checked={settings.showOnLibrary}
            onChange={(val) => controller.updateSettings({ showOnLibrary: val })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Overlay Visibility"
            layout="below"
            childrenContainerWidth="max"
            rgOptions={VISIBILITY_OPTIONS}
            selectedOption={settings.visibilityMode}
            onChange={(opt) =>
              opt?.data &&
              controller.updateSettings({ visibilityMode: opt.data as VisibilityMode })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Native Compatibility Badges"
            description={NATIVE_BADGE_DESCRIPTIONS[settings.nativeBadgeMode]}
            layout="below"
            childrenContainerWidth="max"
            rgOptions={NATIVE_BADGE_OPTIONS}
            selectedOption={settings.nativeBadgeMode}
            onChange={(opt) =>
              opt?.data &&
              controller.updateSettings({ nativeBadgeMode: opt.data as NativeBadgeMode })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            description="Configure Top/Bottom corners, bottom bar, and 1-click presets."
            onClick={() => setView("library_slots")}
          >
            {settings.separateHomeLayout ? "Customize Library Card Slots" : "Customize Card Slots"}
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Separate Home Layout"
            description="Use a different slot setup on the Home screen vs Library."
            checked={settings.separateHomeLayout}
            onChange={(val) => controller.updateSettings({ separateHomeLayout: val })}
          />
        </PanelSectionRow>

        {settings.separateHomeLayout && (
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => setView("home_slots")}>
              Customize Home Card Slots
            </ButtonItem>
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => setView("appearance")}>
            Appearance & Cache Settings
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={() => {
              const snap = controller.forceRescan();
              setDiag(snap);
              toaster.toast({
                title: "Custom Cards",
                body: `Detected ${snap.cardsMatched} cards (${snap.overlaysRendered} overlays) on ${snap.surface}.`,
              });
            }}
          >
            Refresh Overlays Now
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <Field
            label="Live Status"
            description={`${diag.spAttached ? "SP Attached" : "Waiting for Steam UI"} · Surface: ${diag.surface} · Cards: ${diag.cardsMatched} · Overlays: ${diag.overlaysRendered}`}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <Field
            label="Native Badge Diagnostics"
            description={`Resolved ${diag.nativeBadgeClassesResolved} Steam compatibility CSS ${diag.nativeBadgeClassesResolved === 1 ? "class" : "classes"} at runtime.`}
          />
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
};
