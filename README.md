# Custom Cards (Decky Loader Plugin)

Customize what badges and game stats appear directly on game cards across **Steam Home** and **Steam Library** in Gaming Mode.

## Features
- **6 Customizable Card Slots**: Assign any metric (or **Off**) independently to **Top-Left**, **Top-Right**, **Bottom-Left**, **Bottom-Right**, **Bottom Bar Left**, and **Bottom Bar Right**.
- **Separate Home & Library Layouts**: Use one unified layout everywhere, or toggle **Separate Home Layout** to give your Home shelf its own slot setup.
- **Live Miniature Preview**: Preview your card layout live inside the Quick Access Menu slot editor before returning to Library or Home.
- **Zero-Lag Local Metrics + Cached External Stats**:
  - **Instant Local Metrics**: Steam Deck Verified badge, Playtime, Disk Size, Installed dot, Steam Reviews (`%`), Last Played, Release Year, Achievements (`%`), and Non-Steam tag.
  - **Lazy Background Cached Metrics**: **ProtonDB** tier (`PLATINUM`–`BORKED` / `NATIVE`) and **HowLongToBeat** (`HLTB`) playtimes, fetched only for visible cards and persisted in SQLite.
- **Clutter Control**: Switch between **Show Always**, **Focused Card Only**, or **Corners Always / Bottom Bar on Focus**, customize badge scale & background opacity, and optionally hide Steam's built-in Deck badge.

## Supported Slot Metrics
| Metric | Description | Source |
| :--- | :--- | :--- |
| `Deck Verified` | Native-style circular Verified / Playable / Unsupported icon | Local `appStore` |
| `ProtonDB` | Community compatibility tier pill | ProtonDB API (cached 7d) |
| `Playtime` | Total recorded playtime (e.g. `42.5h` / `45m`) | Local `appStore` |
| `Disk Size` | Installed size on disk (`48.2 GB`) | Local `appStore` |
| `Installed Dot` | Green `Installed` indicator pill when installed locally | Local `appStore` |
| `Steam Reviews` | Color-coded positive review percentage (`96%`) | Local `appStore` |
| `Last Played` | Relative time since last session (`2d ago`, `Never`) | Local `appStore` |
| `Release Year` | Game release year (`2024`) | Local `appStore` |
| `Achievements` | Achievement completion percentage (`75%`) | Local Steam client |
| `HLTB Time` | Main Story completion estimate (`⏱ 18h`) | HowLongToBeat (cached 14d) |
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
