from __future__ import annotations

import asyncio
import concurrent.futures
import difflib
import json
import re
import sqlite3
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import decky

PROTONDB_CACHE_TTL_SECONDS = 7 * 24 * 3600    # 7 days
PROTONDB_MISS_TTL_SECONDS = 24 * 3600         # 24 hours
HLTB_CACHE_TTL_SECONDS = 14 * 24 * 3600       # 14 days
HLTB_ERROR_TTL_SECONDS = 6 * 3600             # 6 hours
HLTB_CONFIG_TTL_SECONDS = 3600                # 1 hour
HLTB_TOKEN_TTL_SECONDS = 600                  # 10 minutes
RATE_LIMIT_COOLDOWN_SECONDS = 120             # 2 minutes
REQUEST_TIMEOUT_SECONDS = 10
HLTB_SCHEMA_VERSION = 2
HLTB_MIN_MATCH_SCORE = 0.62
BATCH_MAX_WORKERS = 4
NON_STEAM_APPID_THRESHOLD = 2147483648

ALLOWED_METRICS = (
    "none",
    "deck_verified",
    "protondb",
    "playtime",
    "disk_size",
    "installed",
    "steam_reviews",
    "last_played",
    "release_year",
    "achievements",
    "hltb",
    "non_steam",
)
ALLOWED_VISIBILITY_MODES = ("always", "focused_only", "bar_on_focus")
ALLOWED_BADGE_SCALES = ("compact", "normal", "large")
ALLOWED_NATIVE_BADGE_MODES = ("keep_dodge", "replace", "keep_both")
ALLOWED_HLTB_METRICS = ("main", "main_extra", "completionist")
PROTONDB_TIERS = ("platinum", "gold", "silver", "bronze", "borked", "native")

LAYOUT_KEYS = (
    "topLeft",
    "topRight",
    "bottomLeft",
    "bottomRight",
    "bottomBarLeft",
    "bottomBarRight",
)

DEFAULT_CARD_LAYOUT: Dict[str, str] = {
    "topLeft": "steam_reviews",
    "topRight": "protondb",
    "bottomLeft": "none",
    "bottomRight": "none",
    "bottomBarLeft": "playtime",
    "bottomBarRight": "disk_size",
}

DEFAULT_SETTINGS: Dict[str, Any] = {
    "settingsVersion": 3,
    "enabled": True,
    "showOnHome": True,
    "showOnLibrary": True,
    "visibilityMode": "always",
    "badgeScale": "normal",
    "backgroundOpacity": 0.82,
    "nativeBadgeMode": "keep_dodge",
    "hltbMetric": "main",
    "separateHomeLayout": False,
    "libraryLayout": dict(DEFAULT_CARD_LAYOUT),
    "homeLayout": dict(DEFAULT_CARD_LAYOUT),
}

WHITESPACE_RE = re.compile(r"\s+")
TRADEMARK_RE = re.compile(r"[®™©]")
NON_ALNUM_RE = re.compile(r"[^\w\s]", re.UNICODE)
NEXT_SCRIPT_RE = re.compile(r'src=["\']([^"\']*\/_next\/static\/chunks\/[^"\']+\.js)["\']')
HLTB_API_RE = re.compile(
    r"""fetch\s*\(\s*["'](/api/[a-zA-Z0-9_/-]+)["']\s*,\s*\{\s*method\s*:\s*["']POST["']"""
)
HLTB_INIT_RE = re.compile(
    r"""[`"'](/api/[a-zA-Z0-9_/-]+/init)(?:\?[^`"']*)?[`"']"""
)

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def _to_int(value: Any, default: Optional[int] = None) -> Optional[int]:
    if value is None or isinstance(value, bool):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _to_float(value: Any, default: Optional[float] = None) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def validate_layout(raw: Any) -> Dict[str, str]:
    """Validate a 6-slot card layout dictionary against ALLOWED_METRICS."""
    cleaned = dict(DEFAULT_CARD_LAYOUT)
    if not isinstance(raw, dict):
        return cleaned
    for key in LAYOUT_KEYS:
        val = str(raw.get(key) or "").strip()
        if val in ALLOWED_METRICS:
            cleaned[key] = val
    return cleaned


def validate_settings(raw: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Clamp and sanitize persisted Custom Cards settings, migrating legacy v1/v2 configs to v3."""
    merged = dict(DEFAULT_SETTINGS)
    raw_version = 3
    has_raw_dict = isinstance(raw, dict)
    if has_raw_dict:
        raw_version = _to_int(raw.get("settingsVersion"), 1) or 1
        merged.update(raw)

    visibility = str(merged.get("visibilityMode") or "always").strip()
    if visibility not in ALLOWED_VISIBILITY_MODES:
        visibility = "always"

    scale = str(merged.get("badgeScale") or "normal").strip()
    if scale not in ALLOWED_BADGE_SCALES:
        scale = "normal"

    opacity = _to_float(merged.get("backgroundOpacity"), 0.82)
    if opacity is None:
        opacity = 0.82
    opacity = round(max(0.55, min(0.95, opacity)), 2)

    raw_mode = str(raw.get("nativeBadgeMode") or "").strip() if has_raw_dict else ""
    if raw_mode in ALLOWED_NATIVE_BADGE_MODES:
        native_badge_mode = raw_mode
    elif has_raw_dict and raw_version < 3 and "hideNativeDeckBadge" in raw:
        # Migrate v1/v2 boolean hideNativeDeckBadge -> v3 3-way mode
        native_badge_mode = "replace" if bool(raw.get("hideNativeDeckBadge")) else "keep_dodge"
    else:
        candidate_mode = str(merged.get("nativeBadgeMode") or "keep_dodge").strip()
        native_badge_mode = (
            candidate_mode if candidate_mode in ALLOWED_NATIVE_BADGE_MODES else "keep_dodge"
        )

    hltb_metric = str(merged.get("hltbMetric") or "main").strip()
    if hltb_metric not in ALLOWED_HLTB_METRICS:
        hltb_metric = "main"

    return {
        "settingsVersion": 3,
        "enabled": bool(merged.get("enabled", True)),
        "showOnHome": bool(merged.get("showOnHome", True)),
        "showOnLibrary": bool(merged.get("showOnLibrary", True)),
        "visibilityMode": visibility,
        "badgeScale": scale,
        "backgroundOpacity": opacity,
        "nativeBadgeMode": native_badge_mode,
        "hltbMetric": hltb_metric,
        "separateHomeLayout": bool(merged.get("separateHomeLayout", False)),
        "libraryLayout": validate_layout(merged.get("libraryLayout")),
        "homeLayout": validate_layout(merged.get("homeLayout")),
    }


def parse_protondb_tier(data: Any) -> Optional[str]:
    """Extract normalized ProtonDB tier string from protondb summary JSON."""
    if not isinstance(data, dict):
        return None
    raw = str(data.get("tier") or data.get("bestReportedTier") or "").strip().lower()
    return raw if raw in PROTONDB_TIERS else None


def normalize_game_title(name: Optional[str]) -> str:
    """Normalize a game title for HowLongToBeat matching."""
    if not name:
        return ""
    cleaned = TRADEMARK_RE.sub("", name)
    cleaned = NON_ALNUM_RE.sub(" ", cleaned)
    return WHITESPACE_RE.sub(" ", cleaned).strip().lower()


def select_best_hltb_match(
    results: Any, app_id: int, target_title: str
) -> Optional[Dict[str, Any]]:
    """Choose the best HLTB result by Steam AppID match first, then title similarity (>= 0.62)."""
    if not isinstance(results, list) or not results:
        return None

    is_steam_id = 0 < app_id < NON_STEAM_APPID_THRESHOLD
    target_norm = normalize_game_title(target_title)
    best_item: Optional[Dict[str, Any]] = None
    best_score = -1.0

    for item in results:
        if not isinstance(item, dict):
            continue
        item_steam_id = _to_int(item.get("profile_steam"))
        if is_steam_id and item_steam_id == app_id:
            return item

        name_norm = normalize_game_title(item.get("game_name"))
        if not name_norm or not target_norm:
            continue
        if name_norm == target_norm:
            score = 1.0
        else:
            score = difflib.SequenceMatcher(None, target_norm, name_norm).ratio()

        if score > best_score:
            best_score = score
            best_item = item

    if best_item is not None and best_score >= HLTB_MIN_MATCH_SCORE:
        return best_item
    return None


def _empty_hltb_payload(status: str = "not_found") -> Dict[str, Any]:
    return {
        "status": status,
        "gameName": None,
        "mainHours": None,
        "mainExtraHours": None,
        "completionistHours": None,
        "allStylesHours": None,
        "cached": False,
    }


def parse_hltb_entry(entry: Any) -> Dict[str, Any]:
    """Convert raw HLTB search entry (seconds) into hours payload."""
    if not isinstance(entry, dict):
        return _empty_hltb_payload("not_found")

    def _sec_to_hours(key: str) -> Optional[float]:
        val = _to_float(entry.get(key), 0.0)
        if val is None or val <= 0:
            return None
        return round(val / 3600.0, 1)

    main_hours = _sec_to_hours("comp_main")
    main_extra_hours = _sec_to_hours("comp_plus")
    completionist_hours = _sec_to_hours("comp_100")
    all_styles_hours = _sec_to_hours("comp_all")

    if (
        main_hours is None
        and main_extra_hours is None
        and completionist_hours is None
        and all_styles_hours is None
    ):
        return _empty_hltb_payload("not_found")

    return {
        "status": "ok",
        "gameName": str(entry.get("game_name") or "").strip() or None,
        "mainHours": main_hours,
        "mainExtraHours": main_extra_hours,
        "completionistHours": completionist_hours,
        "allStylesHours": all_styles_hours,
        "cached": False,
    }


def _build_ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


class Plugin:
    """Decky Loader backend for Custom Cards."""

    def __init__(self) -> None:
        self._settings_lock = threading.Lock()
        self._db_lock = threading.Lock()
        self._hltb_auth_lock = threading.Lock()
        self._db_conn: Optional[sqlite3.Connection] = None
        self._ssl_ctx = _build_ssl_context()
        self._hltb_config: Optional[Tuple[str, Optional[str], float]] = None
        self._hltb_token: Optional[Tuple[str, Optional[str], Optional[Any], float]] = None
        self._hltb_rate_limit_until = 0.0
        self._proton_rate_limit_until = 0.0
        self._settings: Dict[str, Any] = validate_settings(None)

        settings_dir = Path(getattr(decky, "DECKY_PLUGIN_SETTINGS_DIR", "."))
        runtime_dir = Path(getattr(decky, "DECKY_PLUGIN_RUNTIME_DIR", "."))
        self.settings_path = settings_dir / "settings.json"
        self.db_path = runtime_dir / "card_cache.db"

        self._ensure_initialized()

    def _ensure_initialized(self) -> None:
        self.settings_path.parent.mkdir(parents=True, exist_ok=True)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._load_settings_from_disk()
        self._init_db()

    def _load_settings_from_disk(self) -> None:
        if self.settings_path.exists():
            try:
                raw = json.loads(self.settings_path.read_text(encoding="utf-8"))
                self._settings = validate_settings(raw)
                return
            except Exception as exc:
                decky.logger.warning(f"Failed to load settings.json: {exc}")
        self._settings = validate_settings(None)

    def _save_settings_to_disk(self) -> None:
        self.settings_path.parent.mkdir(parents=True, exist_ok=True)
        self.settings_path.write_text(json.dumps(self._settings, indent=2), encoding="utf-8")

    def _init_db(self) -> None:
        with self._db_lock:
            if self._db_conn is not None:
                return
            conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS protondb_cache (
                    app_id INTEGER PRIMARY KEY,
                    tier TEXT,
                    fetched_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS hltb_cache (
                    app_id INTEGER PRIMARY KEY,
                    game_name TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    fetched_at REAL NOT NULL,
                    schema_version INTEGER NOT NULL DEFAULT 1
                )
                """
            )
            conn.commit()
            self._db_conn = conn

    async def _main(self) -> None:
        decky.logger.info("Custom Cards plugin initialized")

    async def _unload(self) -> None:
        with self._db_lock:
            if self._db_conn is not None:
                self._db_conn.close()
                self._db_conn = None

    # ------------------------------------------------------------------
    # HTTP Helpers
    # ------------------------------------------------------------------

    def _http_get_text(self, url: str, headers: Optional[Dict[str, str]] = None) -> str:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": BROWSER_USER_AGENT,
                **(headers or {}),
            },
        )
        with urllib.request.urlopen(
            req,
            timeout=REQUEST_TIMEOUT_SECONDS,
            context=self._ssl_ctx,
        ) as resp:
            return resp.read().decode("utf-8", errors="replace")

    def _http_get_json(self, url: str, headers: Optional[Dict[str, str]] = None) -> Any:
        raw = self._http_get_text(url, headers={"Accept": "application/json", **(headers or {})})
        return json.loads(raw)

    def _http_post_json(
        self, url: str, body: Any, headers: Optional[Dict[str, str]] = None
    ) -> Any:
        encoded = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=encoded,
            method="POST",
            headers={
                "User-Agent": BROWSER_USER_AGENT,
                "Content-Type": "application/json",
                "Accept": "application/json",
                **(headers or {}),
            },
        )
        with urllib.request.urlopen(
            req,
            timeout=REQUEST_TIMEOUT_SECONDS,
            context=self._ssl_ctx,
        ) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw)

    # ------------------------------------------------------------------
    # ProtonDB Cache & Fetcher
    # ------------------------------------------------------------------

    def _read_protondb_cache_batch(
        self, app_ids: List[int]
    ) -> Dict[int, Optional[str]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Optional[str]] = {}
        with self._db_lock:
            if self._db_conn is None:
                return found
            placeholders = ",".join("?" for _ in app_ids)
            rows = self._db_conn.execute(
                f"SELECT app_id, tier, fetched_at FROM protondb_cache "
                f"WHERE app_id IN ({placeholders})",
                app_ids,
            ).fetchall()
            for aid, tier, fetched_at in rows:
                ttl = PROTONDB_CACHE_TTL_SECONDS if tier else PROTONDB_MISS_TTL_SECONDS
                if (now - float(fetched_at)) <= ttl:
                    found[int(aid)] = str(tier) if tier else None
        return found

    def _write_protondb_cache(self, app_id: int, tier: Optional[str]) -> None:
        if app_id <= 0:
            return
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.execute(
                """
                INSERT INTO protondb_cache(app_id, tier, fetched_at)
                VALUES (?, ?, ?)
                ON CONFLICT(app_id) DO UPDATE SET
                    tier = excluded.tier,
                    fetched_at = excluded.fetched_at
                """,
                (app_id, tier, now),
            )
            self._db_conn.commit()

    def _fetch_single_protondb(self, aid: int) -> Tuple[int, bool, Optional[str]]:
        if time.time() < self._proton_rate_limit_until:
            return aid, False, None
        url = f"https://www.protondb.com/api/v1/reports/summaries/{aid}.json"
        try:
            raw = self._http_get_json(url, headers={"Referer": "https://www.protondb.com/"})
            tier = parse_protondb_tier(raw)
            self._write_protondb_cache(aid, tier)
            return aid, True, tier
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                self._write_protondb_cache(aid, None)
                return aid, True, None
            if exc.code == 429:
                self._proton_rate_limit_until = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
            return aid, False, None
        except Exception as exc:
            decky.logger.info(f"ProtonDB lookup failed for {aid}: {exc}")
            return aid, False, None

    def _fetch_protondb_batch_sync(self, app_ids: List[int]) -> Dict[str, Optional[str]]:
        clean_ids: List[int] = []
        seen = set()
        for raw_id in app_ids[:16]:
            aid = _to_int(raw_id)
            if aid and 0 < aid < NON_STEAM_APPID_THRESHOLD and aid not in seen:
                seen.add(aid)
                clean_ids.append(aid)
        if not clean_ids:
            return {}

        cached = self._read_protondb_cache_batch(clean_ids)
        out: Dict[str, Optional[str]] = {}
        uncached: List[int] = []

        for aid in clean_ids:
            if aid in cached:
                out[str(aid)] = cached[aid]
            else:
                uncached.append(aid)

        if not uncached or time.time() < self._proton_rate_limit_until:
            return out

        workers = min(BATCH_MAX_WORKERS, len(uncached))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
            futures = [executor.submit(self._fetch_single_protondb, aid) for aid in uncached]
            for fut in concurrent.futures.as_completed(futures):
                aid, ok, tier = fut.result()
                if ok:
                    out[str(aid)] = tier

        return out

    # ------------------------------------------------------------------
    # HowLongToBeat Cache & Fetcher
    # ------------------------------------------------------------------

    def _read_hltb_cache_batch(
        self, app_ids: List[int], expected_names: Optional[Dict[int, str]] = None
    ) -> Dict[int, Tuple[Dict[str, Any], bool]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Tuple[Dict[str, Any], bool]] = {}
        with self._db_lock:
            if self._db_conn is None:
                return found
            placeholders = ",".join("?" for _ in app_ids)
            rows = self._db_conn.execute(
                f"SELECT app_id, game_name, payload, fetched_at, schema_version FROM hltb_cache "
                f"WHERE app_id IN ({placeholders})",
                app_ids,
            ).fetchall()
            for aid, cached_name, payload_str, fetched_at, schema_ver in rows:
                if int(schema_ver or 0) != HLTB_SCHEMA_VERSION:
                    continue
                int_aid = int(aid)
                if (
                    expected_names
                    and int_aid >= NON_STEAM_APPID_THRESHOLD
                    and int_aid in expected_names
                    and normalize_game_title(cached_name)
                    != normalize_game_title(expected_names[int_aid])
                ):
                    continue
                try:
                    parsed = json.loads(payload_str)
                except Exception:
                    continue
                parsed["cached"] = True
                ttl = (
                    HLTB_CACHE_TTL_SECONDS
                    if parsed.get("status") != "error"
                    else HLTB_ERROR_TTL_SECONDS
                )
                is_fresh = (now - float(fetched_at)) <= ttl
                found[int_aid] = (parsed, is_fresh)
        return found

    def _write_hltb_cache(self, app_id: int, game_name: str, payload: Dict[str, Any]) -> None:
        if app_id <= 0:
            return
        to_store = dict(payload)
        to_store["cached"] = False
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.execute(
                """
                INSERT INTO hltb_cache(app_id, game_name, payload, fetched_at, schema_version)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(app_id) DO UPDATE SET
                    game_name = excluded.game_name,
                    payload = excluded.payload,
                    fetched_at = excluded.fetched_at,
                    schema_version = excluded.schema_version
                """,
                (app_id, game_name, json.dumps(to_store), now, HLTB_SCHEMA_VERSION),
            )
            self._db_conn.commit()

    def _discover_hltb_config_sync(self, force_refresh: bool = False) -> Tuple[str, Optional[str]]:
        with self._hltb_auth_lock:
            if not force_refresh and self._hltb_config is not None:
                search_url, init_url, fetched_at = self._hltb_config
                if (time.time() - fetched_at) < HLTB_CONFIG_TTL_SECONDS:
                    return search_url, init_url

            discovered_search: Optional[str] = None
            discovered_init: Optional[str] = None

            try:
                homepage = self._http_get_text("https://howlongtobeat.com/")
                scripts = NEXT_SCRIPT_RE.findall(homepage)
                prioritized = sorted(
                    scripts,
                    key=lambda s: (0 if "_app" in s else 1, scripts.index(s)),
                )
                for script_path in prioritized[:10]:
                    script_url = (
                        script_path
                        if script_path.startswith("http")
                        else f"https://howlongtobeat.com{script_path}"
                    )
                    try:
                        js = self._http_get_text(script_url)
                    except Exception:
                        continue
                    if not discovered_search:
                        m_search = HLTB_API_RE.search(js)
                        if m_search:
                            discovered_search = f"https://howlongtobeat.com{m_search.group(1)}"
                    if not discovered_init:
                        m_init = HLTB_INIT_RE.search(js)
                        if m_init:
                            discovered_init = f"https://howlongtobeat.com{m_init.group(1)}"
                    if discovered_search and discovered_init:
                        break
            except Exception as exc:
                decky.logger.info(f"HLTB config discovery fallback to default: {exc}")

            if not discovered_search:
                discovered_search = "https://howlongtobeat.com/api/search"
            if not discovered_init and discovered_search.startswith("https://howlongtobeat.com/api/"):
                discovered_init = f"{discovered_search.rstrip('/')}/init"

            self._hltb_config = (discovered_search, discovered_init, time.time())
            return discovered_search, discovered_init

    def _fetch_hltb_token_sync(
        self, init_url: Optional[str], force_refresh: bool = False
    ) -> Tuple[str, Optional[str], Optional[Any]]:
        if not init_url:
            return "", None, None
        with self._hltb_auth_lock:
            if not force_refresh and self._hltb_token is not None:
                tok, hp_key, hp_val, fetched_at = self._hltb_token
                if (time.time() - fetched_at) < HLTB_TOKEN_TTL_SECONDS:
                    return tok, hp_key, hp_val
            try:
                sep = "&" if "?" in init_url else "?"
                raw = self._http_get_json(
                    f"{init_url}{sep}t={int(time.time() * 1000)}",
                    headers={"Referer": "https://howlongtobeat.com/"},
                )
                if isinstance(raw, dict):
                    tok = str(raw.get("token") or "")
                    hp_key = raw.get("hpKey")
                    hp_val = raw.get("hpVal")
                    self._hltb_token = (
                        tok,
                        str(hp_key) if hp_key else None,
                        hp_val,
                        time.time(),
                    )
                    return tok, str(hp_key) if hp_key else None, hp_val
            except Exception:
                pass
            return "", None, None

    def _query_hltb_sync(self, app_id: int, game_name: str) -> Dict[str, Any]:
        if time.time() < self._hltb_rate_limit_until:
            raise RuntimeError("HLTB cooldown active")

        terms = [w for w in normalize_game_title(game_name).split(" ") if w]
        if not terms:
            return parse_hltb_entry(None)

        for attempt in range(2):
            search_url, init_url = self._discover_hltb_config_sync(force_refresh=(attempt > 0))
            token, hp_key, hp_val = self._fetch_hltb_token_sync(
                init_url, force_refresh=(attempt > 0)
            )

            body: Dict[str, Any] = {
                "searchType": "games",
                "searchTerms": terms,
                "searchPage": 1,
                "size": 10,
                "searchOptions": {
                    "games": {
                        "userId": 0,
                        "platform": "",
                        "sortCategory": "popular",
                        "rangeCategory": "main",
                        "rangeTime": {"min": None, "max": None},
                        "gameplay": {"perspective": "", "flow": "", "genre": "", "difficulty": ""},
                        "rangeYear": {"min": "", "max": ""},
                        "modifier": "",
                    },
                    "users": {"sortCategory": "postcount"},
                    "lists": {"sortCategory": "follows"},
                    "filter": "",
                    "sort": 0,
                    "randomizer": 0,
                },
                "useCache": True,
            }
            if hp_key and hp_val is not None:
                body[hp_key] = hp_val

            headers: Dict[str, str] = {
                "Origin": "https://howlongtobeat.com",
                "Referer": "https://howlongtobeat.com/",
            }
            if token:
                headers["x-auth-token"] = token
            if hp_key and hp_val is not None:
                headers["x-hp-key"] = hp_key
                headers["x-hp-val"] = str(hp_val)

            try:
                res = self._http_post_json(search_url, body, headers=headers)
                best = select_best_hltb_match((res or {}).get("data"), app_id, game_name)
                return parse_hltb_entry(best)
            except urllib.error.HTTPError as exc:
                if exc.code in (403, 404) and attempt == 0:
                    with self._hltb_auth_lock:
                        self._hltb_config = None
                        self._hltb_token = None
                    continue
                if exc.code == 429:
                    self._hltb_rate_limit_until = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
                raise

        return parse_hltb_entry(None)

    def _fetch_single_hltb(
        self,
        aid: int,
        name: str,
        stale_entry: Optional[Dict[str, Any]],
    ) -> Tuple[int, Optional[Dict[str, Any]]]:
        if time.time() < self._hltb_rate_limit_until:
            return aid, stale_entry
        try:
            parsed = self._query_hltb_sync(aid, name)
            self._write_hltb_cache(aid, name, parsed)
            return aid, parsed
        except Exception as exc:
            decky.logger.info(f"HLTB lookup failed for '{name}': {exc}")
            if stale_entry is not None:
                return aid, stale_entry
            err_entry = _empty_hltb_payload("error")
            self._write_hltb_cache(aid, name, err_entry)
            return aid, err_entry

    def _fetch_hltb_batch_sync(self, games: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
        clean_games: List[Tuple[int, str]] = []
        seen = set()
        for raw in games[:8]:
            if not isinstance(raw, dict):
                continue
            aid = _to_int(raw.get("appId"))
            name = str(raw.get("name") or "").strip()
            if aid and aid > 0 and name and name != f"App {aid}" and aid not in seen:
                seen.add(aid)
                clean_games.append((aid, name))

        if not clean_games:
            return {}

        expected_names = {aid: name for aid, name in clean_games}
        cached = self._read_hltb_cache_batch(list(expected_names.keys()), expected_names)
        out: Dict[str, Dict[str, Any]] = {}
        uncached: List[Tuple[int, str, Optional[Dict[str, Any]]]] = []

        for aid, name in clean_games:
            c_entry = cached.get(aid)
            if c_entry is not None and c_entry[1]:
                out[str(aid)] = c_entry[0]
            else:
                uncached.append((aid, name, c_entry[0] if c_entry is not None else None))

        if not uncached:
            return out

        if time.time() < self._hltb_rate_limit_until:
            for aid, _, stale in uncached:
                if stale is not None:
                    out[str(aid)] = stale
            return out

        workers = min(BATCH_MAX_WORKERS, len(uncached))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
            futures = [
                executor.submit(self._fetch_single_hltb, aid, name, stale)
                for aid, name, stale in uncached
            ]
            for fut in concurrent.futures.as_completed(futures):
                aid, payload = fut.result()
                if payload is not None:
                    out[str(aid)] = payload

        return out

    # ------------------------------------------------------------------
    # Public RPCs
    # ------------------------------------------------------------------

    async def get_settings(self) -> Dict[str, Any]:
        with self._settings_lock:
            return validate_settings(self._settings)

    async def save_settings(self, partial: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        with self._settings_lock:
            merged = dict(self._settings)
            if isinstance(partial, dict):
                merged.update(partial)
            self._settings = validate_settings(merged)
            self._save_settings_to_disk()
            return validate_settings(self._settings)

    async def reset_settings(self) -> Dict[str, Any]:
        with self._settings_lock:
            self._settings = validate_settings(None)
            self._save_settings_to_disk()
            return validate_settings(self._settings)

    async def fetch_protondb_batch(
        self, app_ids: Optional[List[int]] = None
    ) -> Dict[str, Any]:
        if not isinstance(app_ids, list) or not app_ids:
            return {"results": {}}
        results = await asyncio.to_thread(self._fetch_protondb_batch_sync, app_ids)
        return {"results": results}

    async def fetch_hltb_batch(
        self, games: Optional[List[Dict[str, Any]]] = None
    ) -> Dict[str, Any]:
        if not isinstance(games, list) or not games:
            return {"results": {}}
        results = await asyncio.to_thread(self._fetch_hltb_batch_sync, games)
        return {"results": results}

    async def get_cache_stats(self) -> Dict[str, int]:
        def _query() -> Dict[str, int]:
            with self._db_lock:
                if self._db_conn is None:
                    return {"protondbCount": 0, "hltbCount": 0, "sizeBytes": 0}
                proton_cnt = int(
                    self._db_conn.execute("SELECT COUNT(*) FROM protondb_cache").fetchone()[0]
                )
                hltb_cnt = int(
                    self._db_conn.execute("SELECT COUNT(*) FROM hltb_cache").fetchone()[0]
                )
            size_bytes = self.db_path.stat().st_size if self.db_path.exists() else 0
            return {
                "protondbCount": proton_cnt,
                "hltbCount": hltb_cnt,
                "sizeBytes": int(size_bytes),
            }

        return await asyncio.to_thread(_query)

    async def clear_cache(self) -> Dict[str, Any]:
        def _clear() -> None:
            with self._db_lock:
                if self._db_conn is None:
                    return
                self._db_conn.execute("DELETE FROM protondb_cache")
                self._db_conn.execute("DELETE FROM hltb_cache")
                self._db_conn.commit()
                self._db_conn.execute("VACUUM")

        await asyncio.to_thread(_clear)
        return {"ok": True, "message": "Cleared ProtonDB and HLTB cache."}
