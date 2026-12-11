# Custom Cards (Decky Loader Plugin)

Customize what badges and game stats appear directly on game cards across **Steam Home** and **Steam Library** in Gaming Mode.

## Features
- **6 Customizable Card Slots + 1-Click Presets**: Assign any metric (or **Off**) independently to **Top-Left**, **Top-Right**, **Bottom-Left**, **Bottom-Right**, **Bottom Bar Left**, and **Bottom Bar Right**, or apply 1-click presets (**Clean Native**, **Backlog Hunter**, **Storage Manager**, **Minimal**).
- **Native Badge Safe-Zone & Runtime Class Resolution**:
  - **Keep Native (Auto-Dodge)** *(default)*: Leaves Steam's built-in Deck Verified, SteamOS Compatible, and update icons untouched and automatically offsets/dodges conflicting Custom Cards slots.
  - **Replace with Custom**: Resolves Steam's live minified compatibility CSS classes at runtime via `@decky/ui` to cleanly hide native Deck & SteamOS badges without breaking across SteamOS updates or UI languages.
  - **Keep Both (No Dodge)**: Full manual control.
- **SteamOS Compatibility Support**: Reads both `steam_deck_compat_category` and `steam_os_compat_category` so non-Deck SteamOS handhelds (Legion Go S, Bazzite, etc.) display the right badge.
- **Separate Home & Library Layouts**: Use one unified layout everywhere, or toggle **Separate Home Layout** to give your Home shelf its own slot setup.
- **Live Miniature Preview**: Preview your card layout live inside the Quick Access Menu slot editor before returning to Library or Home.
- **Zero-Lag Local Metrics + Fast Parallel Cached External Stats**:
  - **Instant Local Metrics**: Deck / SteamOS Compat badge, Playtime, Disk Size, Installed indicator, Steam Reviews (`%`), Last Played, Release Year, Achievements (`%`), and Non-Steam tag.
  - **Parallel Background Cached Metrics**: **ProtonDB** tier (`PLATINUM`–`BORKED` / `NATIVE`) and **HowLongToBeat** (`HLTB`, with selectable **Main Story**, **Main + Extra**, or **Completionist** metric, including Non-Steam game title lookups), fetched concurrently in batches and persisted in SQLite.
- **Smooth 60/90Hz Scrolling & Plugin Interoperability**: GPU-friendly gradient bars (no `backdrop-filter` blur), modest card-local `z-index` so tooltips and Library Preview popups stay on top, and native `data-dcc-ignore="true"` support for other Decky plugins.

## Supported Slot Metrics
| Metric | Description | Source |
| :--- | :--- | :--- |
| `Deck / SteamOS Compat` | Native-style circular Verified / Playable / SteamOS Compatible / Unsupported icon | Local `appStore` |
| `ProtonDB` | Community compatibility tier pill | ProtonDB API (cached 7d) |
| `Playtime` | Total recorded playtime (e.g. `42.5h` / `45m`) | Local `appStore` |
| `Disk Size` | Installed size on disk (`48.2 GB`) | Local `appStore` |
| `Installed Dot` | Green `Installed` indicator pill when installed locally | Local `appStore` |
| `Steam Reviews` | Color-coded positive review percentage (`96%`) | Local `appStore` |
| `Last Played` | Relative time since last session (`2d ago`, `Never`) | Local `appStore` |
| `Release Year` | Game release year (`2024`) | Local `appStore` |
| `Achievements` | Achievement completion percentage (`75%`) | Local Steam client |
| `HLTB Time` | Main Story / Main + Extra / Completionist estimate (`⏱ 18h`), Steam & Non-Steam | HowLongToBeat (cached 14d) |
| `Non-Steam Tag` | `Non-Steam` pill on external shortcuts | Local `appStore` |

## Installation
1. Download `decky-custom-cards.zip` from **[Releases](https://github.com/MatthewJohnstonDev/decky-custom-cards/releases)** (under **Assets**, not "Source code (zip)").
2. Copy the ZIP to your Steam Deck (e.g. `/home/deck/Downloads`).
3. In Gaming Mode: **Decky Menu → Settings → Developer → Install Plugin from ZIP**.

## Development
```bash
npm install --legacy-peer-deps
npm run typecheck
npm run test:frontend
python -m unittest discover -s tests -v
npm run build
npm run package
```
