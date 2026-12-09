# ModFortress

A modern mod manager for **Team Fortress 2** — browse GameBanana, install into `tf/custom`, and keep your
loadout of mods organised. Built with Tauri 2 (Rust) and React.

> **Status: v0.3 — management core complete.** Browse/search, the Locker, and the full mod lifecycle:
> install, enable/disable, load ordering, conflict detection, profiles, and modded/vanilla launch.
> 33 Rust unit tests plus one live GameBanana integration test.

![Browse](docs/screenshots/browse.jpg)

## What works today

- **Steam & TF2 detection** — on Windows the registry `SteamPath` and on Linux the standard
  `~/.steam`, `~/.local/share/Steam`, Flatpak and Snap locations, `steamapps/libraryfolders.vdf` (all libraries),
  validation via `tf/gameinfo.txt`, plus a manual override path in Settings.
- **GameBanana catalogue** — Mods, Sounds, Sprays and Scripts for TF2 (game id `297`), the full nested category
  tree (with class icons for Skins), six sort orders (defaults to **Most liked**) and infinite scrolling.
- **Search** — debounced (500 ms), scoped per section, with GameBanana's per-section match counts.
- **Mod details** — screenshot gallery, plain-text description, file list with size, MD5, AV verdict,
  archive-analysis warnings (`contains_exe`), requirements, and direct download links.
- **Install pipeline** — one click from a mod's file list: download with live progress, MD5 verify, safe
  extraction (zip / 7z / bare VPK, zip-slip guarded), payload-root detection, install into
  `tf/custom/<order>_<slug>/` with a `manifest.json`, then **enable/disable** (moves it to a local stash) and
  **uninstall**. RAR is refused with a clear message for now.
- **Installed manager** — enabled/disabled groups, manifest thumbnails and names, class emblems, reveal in
  the file manager, and a two-step delete. **Drag rows to change load order** (renames the `10_/20_` prefixes).
- **Conflict detection** — every installed mod's file list is indexed (folder walks and VPK directory trees) in
  SQLite; overlapping paths are grouped with the winning mod, shown as a per-mod overlap badge and an expandable
  "N overlapping files" panel.
- **Profiles** — save the current enabled set + load order as a named profile and re-apply it later; applying
  enables exactly the profile's mods, disables everything else and restores the ordering.
- **Update checks** — asks GameBanana whether an installed mod's upload changed (the file was withdrawn or
  re-uploaded in place, compared by file id and MD5 rather than a loose timestamp) and offers a one-click
  update that swaps the payload without losing the mod's load-order prefix or enabled state.
- **Launch modes** — **Play** launches TF2 through Steam; **Vanilla** stashes every enabled mod, launches, and
  **puts them back automatically when TF2 exits** — a watcher follows the game process, and a startup sweep
  recovers the stash if the app was closed mid-session. A vanilla launch is refused while TF2 is already
  running, because `tf/custom` is only read at boot.
- **Locker** — Grimoire-style locker: a grid of all nine classes (plus All Class) with portraits, favourite
  stars and live counts. Opening a class lists the mods installed in `tf/custom` for it (attributed by name and
  by `models/player/<class>` paths inside folders and VPK trees), and **Browse more skins** jumps to Browse with
  that class's category filter applied as a removable chip.
- **NSFW handling** — hidden or blurred per Settings; list views fall back to `_bHasContentRatings`.
- **`tf/custom` scanner** — lists installed folders and `.vpk` files with sizes; `workshop/` is ignored.
- **Local caching** — SQLite (WAL) response cache with TTLs (5 min listings, 1 h details, 24 h categories).

![Mod details](docs/screenshots/detail.jpg)

![Locker](docs/screenshots/locker.jpg)

![Locker class page](docs/screenshots/locker-class.jpg)

![Installed mods](docs/screenshots/installed.jpg)

![Installing](docs/screenshots/install.jpg)

![Load-order conflicts](docs/screenshots/conflicts.jpg)

![Profiles](docs/screenshots/profiles.jpg)

![Vanilla launch](docs/screenshots/vanilla.jpg)

![Settings](docs/screenshots/settings.png)

## Not built yet

RAR archives, the offline catalogue mirror, VPK pack/merge, the extra HUD sources
(huds.tf, tf2huds.dev), and lowercase path normalisation for case-sensitive Linux
installs.

The detailed milestone plan lives in [docs/ROADMAP.md](docs/ROADMAP.md).

## Stack

| Layer | Choice |
| --- | --- |
| Shell | Tauri 2 (WebView2 on Windows) |
| Backend | Rust — `reqwest` (rustls), `rusqlite` (bundled SQLite), `serde`, `thiserror` |
| Frontend | React 19 + TypeScript + Vite 7 + Tailwind CSS 4 |
| Data | Live GameBanana API + SQLite cache; catalogue-mirror tables already migrated |

All HTTP and filesystem work happens in Rust. The webview never talks to `gamebanana.com` directly — one rate
limiter (10 req/s, burst 20), one retry policy, one cache, and no CORS games.

### Layout

```
src/                 React UI (Browse, Locker, Installed, Profiles, Settings)
src/lib/             typed invoke wrapper, GameBanana types, install store
src-tauri/src/
  commands.rs        the entire IPC surface
  install.rs         download, checksum, archive extraction, payload detection, manifests, ordering
  profiles.rs        named mod snapshots (save/apply)
  vpk.rs             VPK directory-tree reader (used for conflict detection)
  gamebanana.rs      rate-limited client, URL builders, retries
  models.rs          underscore-JSON -> typed models
  db.rs              SQLite cache, catalogue schema, per-mod file index
  steam.rs           Steam detection, VDF parsing, tf/custom scan, class attribution
  settings.rs        JSON settings in the app data dir
scripts/             icon generation, DevTools-protocol driver for UI verification
```

## Development

Requires Node 20+, pnpm, Rust 1.92+ (Tauri 2.13), plus WebView2 on Windows or
WebKitGTK on Linux.

```bash
pnpm install
pnpm tauri dev          # app + Vite HMR
pnpm check              # tsc --noEmit
pnpm build              # production frontend bundle
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored   # live GameBanana test
pnpm tauri build        # MSI + NSIS on Windows, .deb + AppImage on Linux
```

On Debian/Ubuntu the native dependencies are:

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

### UI verification without a browser

`scripts/cdp.mjs` drives the running app through WebView2's DevTools protocol:

```bash
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9222"
pnpm tauri dev
node scripts/cdp.mjs wait
node scripts/cdp.mjs shot out.png
node scripts/cdp.mjs eval "document.title"
node scripts/cdp.mjs console 3000
```

### Testing destructive flows safely

Every install/disable/reorder/profile/launch path can be exercised without touching the real game folder:

1. Create a directory with `tf/gameinfo.txt` and an empty `tf/custom/`.
2. Point **Settings → TF2 path** at it (the override wins over auto-detection).
3. Install/modify/reorder/launch-vanilla freely; delete the directory and clear the override afterwards.

The app stores its stash and vanilla marker under `%APPDATA%/com.modfortress.desktop/`, so cleanup is local.

## Linux

Windows and Linux run the same code; only Steam discovery, the one-click URL
scheme and game-process detection differ. `pnpm tauri build` produces a `.deb`
and an AppImage (`--bundles deb,appimage`), and CI builds both platforms on every
push.

| Concern | Windows | Linux |
| --- | --- | --- |
| Steam root | `HKCU`/`HKLM\Software\Valve\Steam`, then `Program Files (x86)` | `~/.steam/steam`, `~/.steam/root`, `~/.steam/debian-installation`, `$XDG_DATA_HOME/Steam`, `~/.local/share/Steam`, Flatpak (both layouts), Snap |
| Extra libraries | `libraryfolders.vdf` | same |
| Game running? | `tasklist /FO CSV` | `/proc/<pid>/comm` and `/proc/<pid>/cmdline` |
| One-click links | `HKCU\Software\Classes\modfortress` | `~/.local/share/applications/modfortress-url-handler.desktop` + `xdg-mime default` |
| Bundles | MSI, NSIS | `.deb`, AppImage |

The AppImage gets special handling: `current_exe()` inside one points at a
per-run squashfs mount, so the desktop entry is written against `$APPIMAGE`
instead — otherwise every one-click link would break on the next launch.

Verified end to end on Ubuntu 24.04 / WebKitGTK 2.52.6 under a headless Xvfb: the
whole test suite green, `cargo build --release` linking against WebKitGTK, the
scheme registered through `xdg-mime` and picked up by `xdg-mime query`, a real
GameBanana download installed into `tf/custom` with its manifest, and a second
`modfortress://` launch forwarding its link to the running window. What is *not*
covered is a real Steam-for-Linux install — there was no Steam in the test
container, so detection was exercised against a hand-built `tf/` tree.

![ModFortress running on Linux](docs/screenshots/linux.png)

Launching TF2 goes through `steam://rungameid/440` and `xdg-open`, so Steam has to
be the registered handler for `steam://` links — it is, for both native and
Flatpak installs.

### Troubleshooting

A blank or flickering window on NVIDIA is a WebKitGTK DMA-BUF bug, not this app;
run with `WEBKIT_DISABLE_DMABUF_RENDERER=1` to work around it. One-click installs
that open nothing mean the scheme lost its handler — **Settings → One-click
install** re-registers it, or re-run `xdg-mime default
modfortress-url-handler.desktop x-scheme-handler/modfortress`.

### Known caveat: file name case

Source looks assets up by exact path on a case-sensitive file system, and most
mods are authored on Windows where `Materials/` and `materials/` are the same
folder. Loose files under `tf/custom` therefore have to match the case the engine
asks for. If a mod installs cleanly and then appears to do nothing, check the
capitalisation of its top-level folders first. Normalising paths to lowercase at
install time is the planned fix; it is not implemented yet.

The `sv_pure` limits described in [What works today](#what-works-today) are the
same on both platforms — Linux changes where the files live, not what a Casual
server will accept.

## GameBanana API notes

Verified live against game id **297** (Team Fortress 2):

- Listing: `GET /apiv11/{Mod|Sound|Spray|Script}/Index?_aFilters[Generic_Game]=297&_nPage&_nPerpage=50&_sSort`.
  `_nPerpage` above 50 is rejected.
- Search: `GET /apiv11/Util/Search/Results?_sSearchString=&_idGameRow=297&_sModelName=Mod`; page size is
  forced to 15 and the reported total caps at ~1000 for broad queries.
- Sorts that exist: `Generic_Newest`, `Generic_LatestUpdated`, `Generic_MostDownloaded`, `Generic_MostLiked`,
  `Generic_MostViewed`, `Generic_MostCommented`.
- Detail: `GET /apiv11/{Model}/{id}?_csvProperties=...`. The property list is section-specific —
  `_sVersion` is rejected for Sounds, and `_aArchivedFiles`/`_bHasFiles` are rejected on Mod detail too.
- List rows use `_tsDateModified` and omit `_bIsNsfw`; use `_bHasContentRatings` as the list-time proxy.
- Errors sometimes arrive as a 200 body containing `_sErrorCode`, or as a 0-byte body — both are handled.
- `CategoryTree` item counts include trashed/withheld submissions; trust `Mod/Index` totals for pagination.
  The ten TF2 mod root categories sum to exactly the `Mod/Index` total (32,765 at time of writing).
- Downloads: each `_aFiles[]` entry has `_sDownloadUrl` (`https://gamebanana.com/dl/<fileId>`), `_sMd5Checksum`,
  `_sAvResult` and optional `_aAnalysisWarnings`; installs verify the MD5 before extracting.
- One-click: files advertise `_aModManagerIntegrations` using `<scheme>://<Model>,<modId>,<fileId>`.
  ModFortress registers `modfortress://` per user — the registry on Windows, a desktop entry plus
  `xdg-mime` on Linux — and a second launch hands the link to the running instance.

## Roadmap

Full detail, acceptance criteria and risks: **[docs/ROADMAP.md](docs/ROADMAP.md)**.

| Milestone | Theme | Status |
| --- | --- | --- |
| v0.1 | Catalogue, Locker, detection, cache | ✅ shipped |
| v0.2 | Install pipeline, enable/disable, uninstall | ✅ shipped |
| v0.3 | Load order, conflicts, profiles, launch modes | ✅ shipped |
| v0.4 | One-click `modfortress://` links, single-instance, archive drag-drop | ✅ shipped |
| v0.5 | mastercomfig source, update checks | ✅ shipped |
| v0.6 | Linux support (detection, scheme, bundles, CI) | ✅ shipped |
| v0.7 | Offline FTS catalogue, VPK pack/merge, RAR, config/HUD tools | planned |
| Ongoing | Updater, signing, macOS, Linux path-case normalisation | planned |

## Decisions taken in this milestone

The original research (see [handoff.md](handoff.md)) left five open questions. Defaults chosen:

1. **Scope** — browse-and-install-first, with HUD/config treated as first-class content types through the same
   pipeline rather than a separate mode.
2. **Storage model** — copy extracted payloads into `tf/custom/NN_slug/` (robust, no preloader, survives updates).
   Junctions and generated VPKs stay deferred until measured against TF2's search-path walker.
3. **Catalogue** — live API + SQLite cache for v1; the offline mirror is opt-in and comes after install.
4. **Branding** — ModFortress, MIT, public repo, `SHA256SUMS` + signed Windows builds when there is a release.
5. **Extra sources** — GameBanana first; mastercomfig / huds.tf / tf2huds.dev behind source adapters later.
6. **Ordering** — encoded in the folder prefix (`10_`, `20_`, …). The community convention that earlier names
   win (and that a VPK beats a loose folder) is labelled as convention in the UI until measured in-engine.

## Attribution & licence

Code is MIT. Team Fortress 2, its logo, class emblems and the TF2 Build font are property of Valve;
they are used here in an unofficial, non-commercial fan project and are not covered by the MIT licence.
Mod descriptions, screenshots and downloads belong to their GameBanana authors.

Not affiliated with or endorsed by Valve. No telemetry: the app only talks to `gamebanana.com`
(catalogue, details, downloads) and the local Steam install.
