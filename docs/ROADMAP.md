# ModFortress roadmap

_Last updated: 2026-12-05 — current release **v0.4 (one-click + first extra source)**._

This is the detailed plan behind the summary in the [README](../README.md). Each milestone has a
"done when" line so progress is measurable rather than vibes-based.

## Shipped

| Version | Theme | What landed |
| --- | --- | --- |
| **v0.1** | Catalogue | Steam/TF2 detection, GameBanana browse/search/detail, class Locker with portraits, `tf/custom` scanner with class attribution, SQLite cache, TF2 theming |
| **v0.2** | Install pipeline | Download with progress + MD5 verify, zip/7z/VPK extraction with path sanitising, payload-root detection, `manifest.json`, enable/disable via stash, uninstall, install tray |
| **v0.3** | Management core | Drag load ordering, file-conflict index (VPK tree parser + folder walks), profiles (save/apply exact set + order), Play/Vanilla launch with restore banner |
| **v0.4** | One-click & deep links | `modfortress://Mod,<modId>,<fileId>` handler registered under `HKCU` (no admin needed), single-instance handoff so a second launch forwards its link instead of opening a window, confirmation sheet (name, thumbnail, file, AV/archive warnings) before any download, and drag-drop `.zip`/`.7z`/`.vpk` import through the same extraction pipeline |
| **v0.5 (part)** | mastercomfig source | GitHub release catalogue (5 presets, 11 addons), installs the loose `cfg` tree into `tf/custom` with `cfg/overrides` selecting the preset and exec'ing enabled addons, version stamped in the manifest so updates are detectable |
| **v0.5 (part 2)** | Update checks | Detects when an installed mod's upload changed (file withdrawn, or re-uploaded in place — compared by file id and MD5, not just a timestamp), badges it in Installed, and updates it in place keeping the load-order prefix and enabled state |## v0.4 — one-click & deep links (shipped)

_Goal: install from the GameBanana website without leaving the browser flow._

- Register `modfortress://Mod,<modId>,<fileId>` with Tauri's deep-link plugin (plus the dev `--` argument).
- `single-instance` plugin: forward a URI to the already-running window instead of opening a second app.
- Parse and validate the link, then show a confirmation sheet (name, thumbnail, file, AV/archive warnings)
  before anything is downloaded.
- Drag and drop a `.zip` / `.7z` / `.vpk` onto the window to import a local archive through the same
  extraction + payload pipeline.
- Optionally apply for GameBanana's "1-Click Installers" wiki listing so the site renders an Install button.

**Done when:** clicking a one-click link on a machine with ModFortress registered opens the app and installs
the file after confirmation; dropping a local archive installs it.

> **Implementation note:** the official `tauri-plugin-deep-link` / `tauri-plugin-single-instance` crates could
> not be fetched (no network in the build environment), so both are hand-rolled: the scheme is registered
> directly under `HKCU\Software\Classes\modfortress` via `winreg`, and single-instance is a loopback socket
> whose port is recorded in the app data dir. Behaviour matches the plugins; swap them in when dependencies
> can be fetched, or keep this (it has no extra dependencies).

## v0.5 — more sources (mastercomfig shipped; HUDs outstanding)

_Goal: HUDs and config packs stop being a separate manual chore._

- Introduce a `Source` adapter (search, detail, resolve-file → install plan) so ordering, manifests and
  conflicts stay shared.
- **mastercomfig** — fetch release assets from the `mastercomfig/` GitHub org, expose presets + addons,
  install as config content, and check for updates.
- **huds.tf** / **tf2huds.dev** — consume their catalogues, install HUDs, detect which HUD is installed.
- Browse gains a source switcher; each source declares its own taxonomy.

**Done when:** a mastercomfig preset and a HUD from huds.tf both install, appear in Installed/Locker, and
can be updated.

> **mastercomfig done.** Shipped as a dedicated **mastercomfig** page: latest GitHub release (cached 15 min),
> the five presets (`destitute`/`low`/`medium`/`high`/`ultra`) and eleven addons. The loose `cfg` tree from
> `mastercomfig.zip` is installed rather than the prebuilt VPK, so ModFortress's
> `cfg/overrides/pre_init.cfg` (`preset=…`) and `cfg/overrides/autoexec.cfg` (`exec addons/…`) sit in the same
> search path as the shipped cfgs instead of depending on VPK-vs-folder precedence. The release tag is stored
> in the manifest, so the page shows "update available" when a newer tag publishes. **Still outstanding:**
> `huds.tf` / `tf2huds.dev`, the generic `Source` trait (mastercomfig is a module, not yet an adapter), and
> in-engine verification that `exec` picks up cfgs from `tf/custom`.

## v0.6 — offline catalogue & updates

_Goal: instant search and "your mods are out of date" warnings._

- Background sync of `Mod/Index` (~32k TF2 mods) into SQLite FTS5 (tables already exist), resumable,
  rate-limited and opt-in.
- Offline browse/search with a "live / cached catalogue" indicator; disk cache for thumbnails.
- ~~Update checks~~ — **done in v0.5**: `updates.rs` compares each managed mod's manifest (file id + MD5)
  against the mod's current file list. A withdrawn file or a changed checksum is flagged; the update swaps
  the payload in place (old folder moved aside first, restored if the new one fails to place), so ordering,
  profiles and the enabled state are untouched. Driven from **Check updates** in Installed.

**Done when:** search works with the network disabled after a sync, and an updated mod shows a badge and
updates in place.

## v0.7 — toolkit

_Goal: the fiddly TF2-specific jobs._

- **VPK pack/merge/extract** — turn a folder mod into a single VPK (order aware), merge mods, extract one.
- **RAR** extraction so `.rar` uploads stop being refused.
- **Config manager** — autoexec/class cfg merge, in-app editor with validation, HUD config detection,
  `sv_pure` / casual labelling.
- **Crosshair + hitsound helpers** — config text wizards, audio preview.
- **Spray converter** — PNG/JPG → VTF/VMT.

**Done when:** a folder mod can be packed into a VPK and still mounts; `.rar` archives install; a HUD and an
autoexec can be managed without touching files by hand.

## Platform & quality (ongoing)

- ~~Auto-restore for vanilla launches~~ — **done in v0.4.1**: `vanilla.rs` follows `tf_win64.exe` / `hl2.exe`
  and restores the stash when the game exits, the marker survives a crash (startup sweep restores a stranded
  stash once the game is gone and the marker is older than a minute), and a vanilla launch is refused while
  TF2 is running because `tf/custom` is only scanned at boot.
- Tauri auto-updater, signed Windows builds, `SHA256SUMS`.
- CI: `cargo test` + clippy, `tsc`, Vite build, Windows packaging; Linux/macOS detection paths verified.
- Accessibility pass and full keyboard navigation.
- **Verify the load-order convention in-engine** (does the alphabetically-first folder really win, and does a
  VPK beat a folder?) and update the UI text accordingly.

## Known risks / verification debt

- **Load order** is community folklore: earlier folder names win, VPK beats folder. The UI labels it as a
  convention, not a fact, until we measure it.
- **Vanilla restore is manual** — safe, but the user has to click it after quitting.
- **Archive edge cases**: nested archives, split `_dir.vpk` sets, uppercase extensions, multi-GB map packs.
- **NSFW in list views** relies on `_bHasContentRatings` because `_bIsNsfw` is omitted there.
- **GameBanana ToS** for catalogue mirroring has not been reviewed; the mirror stays opt-in until it is.
- **Windows-first**: Linux/macOS code paths exist but are untested.

## Explicitly out of scope (for now)

- 3D model previews — would need a TF2 model/material renderer; the Locker ships a 2D gallery instead.
- Steam sign-in, profile sharing service, telemetry of any kind.
