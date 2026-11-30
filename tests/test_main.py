import asyncio
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

# Stub decky runtime module before importing main
_mock_decky = types.ModuleType("decky")
_tmpdir = tempfile.TemporaryDirectory()
_mock_decky.DECKY_PLUGIN_SETTINGS_DIR = _tmpdir.name
_mock_decky.DECKY_PLUGIN_RUNTIME_DIR = _tmpdir.name


class _Logger:
    def info(self, msg):
        pass

    def warning(self, msg):
        pass

    def error(self, msg):
        pass


_mock_decky.logger = _Logger()
sys.modules["decky"] = _mock_decky

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import main  # noqa: E402


class PureHelpersTest(unittest.TestCase):
    def test_validate_settings_and_layout(self):
        cleaned = main.validate_settings(
            {
                "visibilityMode": "invalid",
                "badgeScale": "large",
                "backgroundOpacity": 1.4,
                "separateHomeLayout": True,
                "libraryLayout": {
                    "topLeft": "steam_reviews",
                    "topRight": "bad_metric",
                    "bottomBarRight": "hltb",
                },
            }
        )
        self.assertEqual(cleaned["visibilityMode"], "always")
        self.assertEqual(cleaned["badgeScale"], "large")
        self.assertEqual(cleaned["backgroundOpacity"], 0.95)
        self.assertTrue(cleaned["separateHomeLayout"])
        self.assertEqual(cleaned["libraryLayout"]["topLeft"], "steam_reviews")
        self.assertEqual(cleaned["libraryLayout"]["topRight"], "protondb")  # fallback default
        self.assertEqual(cleaned["libraryLayout"]["bottomBarRight"], "hltb")
        self.assertEqual(cleaned["settingsVersion"], 2)
        self.assertTrue(cleaned["hideNativeDeckBadge"])

        # Legacy v1 config with hideNativeDeckBadge=False migrates once to True
        migrated = main.validate_settings({"hideNativeDeckBadge": False})
        self.assertEqual(migrated["settingsVersion"], 2)
        self.assertTrue(migrated["hideNativeDeckBadge"])

        # Explicit v2 user toggle to False is respected
        v2_off = main.validate_settings({"settingsVersion": 2, "hideNativeDeckBadge": False})
        self.assertFalse(v2_off["hideNativeDeckBadge"])

    def test_parse_protondb_and_hltb_helpers(self):
        self.assertEqual(main.parse_protondb_tier({"tier": "Platinum"}), "platinum")
        self.assertEqual(main.parse_protondb_tier({"bestReportedTier": "gold"}), "gold")
        self.assertIsNone(main.parse_protondb_tier({"tier": "pending"}))

        self.assertEqual(main.normalize_game_title("Hades™ II®"), "hades ii")
        match = main.select_best_hltb_match(
            [
                {"game_name": "Celeste Classic", "profile_steam": 1},
                {"game_name": "Celeste", "profile_steam": 504230, "comp_main": 28800},
            ],
            504230,
            "Celeste",
        )
        parsed = main.parse_hltb_entry(match)
        self.assertEqual(parsed["status"], "ok")
        self.assertEqual(parsed["mainHours"], 8.0)


class PluginEndToEndTest(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        _mock_decky.DECKY_PLUGIN_SETTINGS_DIR = self.tmpdir.name
        _mock_decky.DECKY_PLUGIN_RUNTIME_DIR = self.tmpdir.name
        self.plugin = main.Plugin()

    def tearDown(self):
        asyncio.run(self.plugin._unload())
        self.tmpdir.cleanup()

    def test_settings_save_and_reset(self):
        saved = asyncio.run(
            self.plugin.save_settings(
                {
                    "visibilityMode": "bar_on_focus",
                    "libraryLayout": {"topLeft": "steam_reviews", "bottomBarLeft": "hltb"},
                }
            )
        )
        self.assertEqual(saved["visibilityMode"], "bar_on_focus")
        self.assertEqual(saved["libraryLayout"]["topLeft"], "steam_reviews")
        self.assertEqual(saved["libraryLayout"]["bottomBarLeft"], "hltb")

        reset = asyncio.run(self.plugin.reset_settings())
        self.assertEqual(reset["visibilityMode"], "always")
        self.assertEqual(reset["libraryLayout"]["topLeft"], "deck_verified")

    def test_protondb_hltb_caching_and_clear(self):
        with mock.patch.object(
            self.plugin, "_http_get_json", return_value={"tier": "platinum"}
        ) as p_mock:
            first = asyncio.run(self.plugin.fetch_protondb_batch([413150]))
            second = asyncio.run(self.plugin.fetch_protondb_batch([413150]))
            self.assertEqual(first["results"]["413150"], "platinum")
            self.assertEqual(second["results"]["413150"], "platinum")
            self.assertEqual(p_mock.call_count, 1)

        with mock.patch.object(
            self.plugin,
            "_query_hltb_sync",
            return_value={
                "status": "ok",
                "gameName": "Stardew Valley",
                "mainHours": 52.5,
                "mainExtraHours": 92.0,
                "completionistHours": 160.0,
                "allStylesHours": 80.0,
                "cached": False,
            },
        ) as h_mock:
            h1 = asyncio.run(
                self.plugin.fetch_hltb_batch([{"appId": 413150, "name": "Stardew Valley"}])
            )
            h2 = asyncio.run(
                self.plugin.fetch_hltb_batch([{"appId": 413150, "name": "Stardew Valley"}])
            )
            self.assertEqual(h1["results"]["413150"]["mainHours"], 52.5)
            self.assertEqual(h2["results"]["413150"]["mainHours"], 52.5)
            self.assertEqual(h_mock.call_count, 1)

        stats = asyncio.run(self.plugin.get_cache_stats())
        self.assertEqual(stats["protondbCount"], 1)
        self.assertEqual(stats["hltbCount"], 1)

        cleared = asyncio.run(self.plugin.clear_cache())
        self.assertTrue(cleared["ok"])
        stats_after = asyncio.run(self.plugin.get_cache_stats())
        self.assertEqual(stats_after["protondbCount"], 0)
        self.assertEqual(stats_after["hltbCount"], 0)


if __name__ == "__main__":
    unittest.main()
