import asyncio
import json
import sys
import tempfile
import threading
import time
import types
import unittest
import urllib.error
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
    def test_validate_settings_and_v2_to_v3_migration(self):
        # Fresh default settings are v3 with Keep Native (Auto-Dodge)
        defaults = main.validate_settings(None)
        self.assertEqual(defaults["settingsVersion"], 3)
        self.assertEqual(defaults["nativeBadgeMode"], "keep_dodge")
        self.assertEqual(defaults["hltbMetric"], "main")
        self.assertEqual(defaults["libraryLayout"]["topLeft"], "steam_reviews")
        self.assertEqual(defaults["libraryLayout"]["bottomRight"], "none")
        self.assertNotIn("hideNativeDeckBadge", defaults)

        # Sanitizes invalid values and clamps opacity
        cleaned = main.validate_settings(
            {
                "settingsVersion": 3,
                "visibilityMode": "invalid",
                "badgeScale": "large",
                "backgroundOpacity": 1.4,
                "nativeBadgeMode": "invalid_mode",
                "hltbMetric": "completionist",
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
        self.assertEqual(cleaned["nativeBadgeMode"], "keep_dodge")
        self.assertEqual(cleaned["hltbMetric"], "completionist")
        self.assertTrue(cleaned["separateHomeLayout"])
        self.assertEqual(cleaned["libraryLayout"]["topLeft"], "steam_reviews")
        self.assertEqual(cleaned["libraryLayout"]["topRight"], "protondb")  # fallback default
        self.assertEqual(cleaned["libraryLayout"]["bottomBarRight"], "hltb")
        self.assertEqual(cleaned["settingsVersion"], 3)

        # v2 -> v3 migration: hideNativeDeckBadge=True migrates to "replace"
        v2_hide = main.validate_settings({"settingsVersion": 2, "hideNativeDeckBadge": True})
        self.assertEqual(v2_hide["settingsVersion"], 3)
        self.assertEqual(v2_hide["nativeBadgeMode"], "replace")

        # v2 -> v3 migration: hideNativeDeckBadge=False migrates to "keep_dodge"
        v2_keep = main.validate_settings({"settingsVersion": 2, "hideNativeDeckBadge": False})
        self.assertEqual(v2_keep["settingsVersion"], 3)
        self.assertEqual(v2_keep["nativeBadgeMode"], "keep_dodge")

        # Explicit v3 mode is preserved
        v3_both = main.validate_settings({"settingsVersion": 3, "nativeBadgeMode": "keep_both"})
        self.assertEqual(v3_both["nativeBadgeMode"], "keep_both")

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

    def test_hltb_mismatch_rejection_and_zero_hour_not_found(self):
        # Reject unrelated top result when similarity < 0.62 (no blind results[0] fallback)
        unrelated = [
            {"game_name": "Completely Different RPG", "profile_steam": 99999, "comp_main": 72000},
            {"game_name": "Another Unrelated Game", "profile_steam": 88888, "comp_main": 36000},
        ]
        self.assertIsNone(main.select_best_hltb_match(unrelated, 413150, "Stardew Valley"))

        # Empty target title with no Steam AppID match also returns None
        self.assertIsNone(main.select_best_hltb_match(unrelated, 413150, ""))

        # Non-Steam ID (>= 2^31) ignores profile_steam and matches by title similarity (>= 0.62)
        non_steam_match = main.select_best_hltb_match(
            [{"game_name": "Hollow Knight", "profile_steam": 367520, "comp_main": 97200}],
            2500001234,
            "Hollow Knight",
        )
        self.assertIsNotNone(non_steam_match)
        self.assertEqual(non_steam_match["game_name"], "Hollow Knight")

        # Entry with all zero / missing time fields returns status="not_found"
        zero_entry = {
            "game_name": "Unreleased Demo",
            "comp_main": 0,
            "comp_plus": 0,
            "comp_100": None,
            "comp_all": 0,
        }
        parsed_zero = main.parse_hltb_entry(zero_entry)
        self.assertEqual(parsed_zero["status"], "not_found")
        self.assertIsNone(parsed_zero["mainHours"])
        self.assertIsNone(parsed_zero["mainExtraHours"])
        self.assertIsNone(parsed_zero["completionistHours"])
        self.assertIsNone(parsed_zero["allStylesHours"])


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
                    "nativeBadgeMode": "replace",
                    "hltbMetric": "main_extra",
                    "libraryLayout": {"topLeft": "steam_reviews", "bottomBarLeft": "hltb"},
                }
            )
        )
        self.assertEqual(saved["visibilityMode"], "bar_on_focus")
        self.assertEqual(saved["nativeBadgeMode"], "replace")
        self.assertEqual(saved["hltbMetric"], "main_extra")
        self.assertEqual(saved["libraryLayout"]["topLeft"], "steam_reviews")
        self.assertEqual(saved["libraryLayout"]["bottomBarLeft"], "hltb")

        reset = asyncio.run(self.plugin.reset_settings())
        self.assertEqual(reset["visibilityMode"], "always")
        self.assertEqual(reset["nativeBadgeMode"], "keep_dodge")
        self.assertEqual(reset["hltbMetric"], "main")
        self.assertEqual(reset["libraryLayout"]["topLeft"], "steam_reviews")
        self.assertEqual(reset["libraryLayout"]["bottomRight"], "none")

    def test_protondb_hltb_caching_non_steam_and_schema_v2_refresh(self):
        # ProtonDB skips Non-Steam IDs and caches Steam IDs
        with mock.patch.object(
            self.plugin, "_http_get_json", return_value={"tier": "platinum"}
        ) as p_mock:
            first = asyncio.run(self.plugin.fetch_protondb_batch([413150, 2500001234]))
            second = asyncio.run(self.plugin.fetch_protondb_batch([413150]))
            self.assertEqual(first["results"]["413150"], "platinum")
            self.assertNotIn("2500001234", first["results"])
            self.assertEqual(second["results"]["413150"], "platinum")
            self.assertEqual(p_mock.call_count, 1)

        # Insert a stale schema_version=1 HLTB entry and verify schema v2 refreshes it
        stale_payload = json.dumps(
            {
                "status": "ok",
                "gameName": "Wrong Mismatched Game",
                "mainHours": 99.0,
                "mainExtraHours": None,
                "completionistHours": None,
                "allStylesHours": None,
                "cached": False,
            }
        )
        with self.plugin._db_lock:
            self.plugin._db_conn.execute(
                """
                INSERT INTO hltb_cache(app_id, game_name, payload, fetched_at, schema_version)
                VALUES (?, ?, ?, ?, ?)
                """,
                (413150, "Stardew Valley", stale_payload, time.time(), 1),
            )
            self.plugin._db_conn.commit()

        fresh_result = {
            "status": "ok",
            "gameName": "Stardew Valley",
            "mainHours": 52.5,
            "mainExtraHours": 92.0,
            "completionistHours": 160.0,
            "allStylesHours": 80.0,
            "cached": False,
        }
        with mock.patch.object(self.plugin, "_query_hltb_sync", return_value=fresh_result) as h_mock:
            h1 = asyncio.run(
                self.plugin.fetch_hltb_batch(
                    [
                        {"appId": 413150, "name": "Stardew Valley"},
                        {"appId": 2500001234, "name": "Hades"},
                    ]
                )
            )
            # Second call hits cache for both Steam and Non-Steam games
            h2 = asyncio.run(
                self.plugin.fetch_hltb_batch(
                    [
                        {"appId": 413150, "name": "Stardew Valley"},
                        {"appId": 2500001234, "name": "Hades"},
                    ]
                )
            )
            self.assertEqual(h1["results"]["413150"]["mainHours"], 52.5)
            self.assertEqual(h1["results"]["2500001234"]["mainHours"], 52.5)
            self.assertEqual(h2["results"]["413150"]["mainHours"], 52.5)
            self.assertEqual(h2["results"]["2500001234"]["mainHours"], 52.5)
            self.assertEqual(h_mock.call_count, 2)

        stats = asyncio.run(self.plugin.get_cache_stats())
        self.assertEqual(stats["protondbCount"], 1)
        self.assertEqual(stats["hltbCount"], 2)

        cleared = asyncio.run(self.plugin.clear_cache())
        self.assertTrue(cleared["ok"])
        stats_after = asyncio.run(self.plugin.get_cache_stats())
        self.assertEqual(stats_after["protondbCount"], 0)
        self.assertEqual(stats_after["hltbCount"], 0)

    def test_parallel_batch_fetches_for_protondb_and_hltb(self):
        # Verify ProtonDB uncached batch actually executes in parallel across worker threads
        proton_barrier = threading.Barrier(4, timeout=3.0)

        def fake_proton_get(url, headers=None):
            proton_barrier.wait()
            return {"tier": "gold"}

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_proton_get):
            res = asyncio.run(self.plugin.fetch_protondb_batch([101, 102, 103, 104]))
            self.assertEqual(len(res["results"]), 4)
            for aid in ("101", "102", "103", "104"):
                self.assertEqual(res["results"][aid], "gold")

        # Verify HLTB uncached batch executes in parallel across worker threads
        hltb_barrier = threading.Barrier(4, timeout=3.0)

        def fake_hltb_query(app_id, name):
            hltb_barrier.wait()
            return {
                "status": "ok",
                "gameName": name,
                "mainHours": 12.0,
                "mainExtraHours": 20.0,
                "completionistHours": 35.0,
                "allStylesHours": 18.0,
                "cached": False,
            }

        games = [
            {"appId": 201, "name": "Game One"},
            {"appId": 202, "name": "Game Two"},
            {"appId": 203, "name": "Game Three"},
            {"appId": 204, "name": "Game Four"},
        ]
        with mock.patch.object(self.plugin, "_query_hltb_sync", side_effect=fake_hltb_query):
            res_h = asyncio.run(self.plugin.fetch_hltb_batch(games))
            self.assertEqual(len(res_h["results"]), 4)
            for aid in ("201", "202", "203", "204"):
                self.assertEqual(res_h["results"][aid]["mainHours"], 12.0)

    def test_rate_limit_cooldown_respected(self):
        err_429 = urllib.error.HTTPError(
            url="https://www.protondb.com/api/v1/reports/summaries/555.json",
            code=429,
            msg="Too Many Requests",
            hdrs=None,
            fp=None,
        )
        with mock.patch.object(self.plugin, "_http_get_json", side_effect=err_429) as p_mock:
            asyncio.run(self.plugin.fetch_protondb_batch([555]))
            self.assertEqual(p_mock.call_count, 1)
            # Cooldown should prevent hitting the network on the next batch
            res2 = asyncio.run(self.plugin.fetch_protondb_batch([556, 557]))
            self.assertEqual(res2["results"], {})
            self.assertEqual(p_mock.call_count, 1)


if __name__ == "__main__":
    unittest.main()
