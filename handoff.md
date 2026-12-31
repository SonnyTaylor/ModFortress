# ModFortress — Handoff

> Development notes from the early versions, kept for the GameBanana and engine research. The UI described here
> (Locker, Installed, Topbar) has since been replaced; see the [README](README.md) for the current state.

**Date:** session 3

---

## Session 5 update — 2026-12-07 (v0.5.1: Browse pagination fix)

**Bug fixed:** Browse only ever showed the first page and never offered more. `hasMore` was wired to
GameBanana's `_aMetadata._bIsComplete`, which is **false on every page** (verified against pages 1, 2 and
650 of 32,783 records) — so the app always believed it had reached the end. `isComplete` is now ignored;
pagination is decided by comparing loaded records against `_nRecordCount`, an empty page ends the list, and
the footer gained an explicit **Load more** button (plus "N of 32.8K" progress) so the list is usable even
if the intersection observer never fires. Verified in the running app: 76 → 112 records after one click.

---

## Session 5 update — 2026-12-07 (v0.5.0: update checks)

**Current release: v0.5.0.** Installed mods can now tell you when their GameBanana upload changed, and update
themselves in place.

- **`src-tauri/src/updates.rs`** — `managed_mods()` walks `tf/custom` and keeps only mods whose manifest says
  `source: "gamebanana"` with a real mod/file id (local imports and mastercomfig are skipped). `check()` is a
  pure comparison: the installed file id is gone → `MissingFile` (offers the newest non-archived file); same
  file id with a different MD5 → `ChecksumChanged`; otherwise up to date. No timestamp guessing.
- **`install::update`** — reuses the existing fetch/verify/extract path, then moves the current folder aside,
  places the new payload under the **same folder name** (so the order prefix, profiles and enabled state all
  survive), and deletes the old copy only on success; any failure renames the original back.
- **`install_payload` gained `forced_name`** — the only way to install into an existing name, and it re-derives
  the order prefix from the folder name instead of appending a new one.
- **`commands::check_updates` / `update_mod`** — the sweep shares `cached_detail` (the hourly detail cache) with
  the detail view and skips a mod that fails to load instead of failing the whole sweep.
- UI: Installed gained a **Check updates** button (shows the count when non-zero), an `update` badge per row
  with the reason in the tooltip, and an **Update** button. Frontend failures are silent by design — being
  offline must not break the Installed list.
- Tests: **61 passed, 3 ignored** (+6: same-upload, re-upload, missing-file/newest, no-checksum, managed-mod
  scan, local-import refusal). Verified in the running app against the live API with a seeded probe mod: badge
  + button appeared with "Re-uploaded on GameBanana", and the probe was removed afterwards.

**Next:** the HUD sources (huds.tf / tf2huds.dev) behind a real `Source` adapter, RAR extraction, offline
catalogue sync, VPK packing.

---

## Session 4 update — 2026-12-07 (v0.4.1: self-healing vanilla)

**Current release: v0.4.1.** The one footgun left in the launch flow is gone: a vanilla launch used to depend
on the user clicking "Restore mods" afterwards, and if they forgot (or the app closed while they played) their
mods stayed in the stash and TF2 looked broken.

- **`src-tauri/src/vanilla.rs`** now owns the whole flow: `stash_all`, `restore_all`, `status`, the marker
  file, and process detection. `commands.rs` only wires it to IPC.
- **Auto-restore**: after a vanilla launch, `watch_until_exit` follows `tf_win64.exe` / `hl2.exe` (300 s to
  appear, polled every 3 s) and restores the stash 2 s after the game exits, then emits `vanilla-restored`
  and the banner disappears by itself.
- **Crash-safe**: `recover_if_stranded` runs at startup — if a marker survives a crash and the game is gone
  and the marker is older than 60 s, the stash is restored without asking. The grace period stops a
  just-launched session from being restored out from under the game.
- **Refuses a vanilla launch while TF2 is running** — `tf/custom` is only scanned at boot, so stashing
  mid-session would do nothing and strand the stash.
- **Restore is collision-safe**: entries that reappeared in `tf/custom` are left in the stash and counted as
  `skipped` instead of overwriting the newcomer; the marker is cleared either way so it cannot loop.
- Frontend: `VanillaStatus.gameRunning` drives the banner copy ("restores automatically when TF2 closes" vs
  "restore them whenever you like"), and a `vanilla-restored` listener refreshes the installed list.
- Tests: **55 passed, 3 ignored** (+6 vanilla ones: tasklist matching, stash→restore round trip, stash
  collision refusal, skip-on-conflict, no-marker no-op, status). Verified in the running app with a seeded
  marker: banner rendered, "Restore now" cleared the marker and dropped the banner.

**Next:** update checks for installed GameBanana mods (`_tsDateUpdated` vs the manifest), then the HUD sources
(huds.tf / tf2huds.dev) behind a real `Source` adapter, then RAR + VPK packing.

---

## Session 3 update — 2026-12-05 (v0.4 + mastercomfig)

**Current release: v0.4.** Two roadmap items landed on top of v0.3:

- **v0.4 — one-click & deep links.** `modfortress://Mod,<modId>[,<fileId>]` is registered under
  `HKCU\Software\Classes\modfortress` (`src-tauri/src/scheme.rs`, `winreg` — no admin needed). `deeplink.rs`
  parses and validates the URI (section must be Mod/Sound/Spray/Script, ids positive) and queues it; a
  confirmation sheet (`src/components/DeepLinkSheet.tsx`) resolves the mod, shows the file list, MD5, AV state
  and `_aAnalysisWarnings`, and only then calls the existing install pipeline. `single.rs` forwards a second
  launch's link to the running instance over a loopback socket and exits, so no second window appears. Dropping
  a `.zip`/`.7z`/`.vpk` on the window imports it through `install::import_archive` (same staging, payload-root
  detection and manifest as a download).
- **v0.5 (part) — mastercomfig source.** `src-tauri/src/mastercomfig.rs` reads the latest
  `mastercomfig/mastercomfig` GitHub release (cached 15 min), exposes the five presets and eleven addons, and
  installs the **loose cfg tree** from `mastercomfig.zip` into `tf/custom/<NN>_mastercomfig-<preset>/`. Preset
  and addons are written to mastercomfig's own extension points (`cfg/overrides/pre_init.cfg` →
  `preset=high`; `cfg/overrides/autoexec.cfg` → `exec addons/<id>.cfg`). The release tag is stored in the
  manifest (`version`/`preset`/`addons` fields), so the page offers an update when a newer tag appears. UI:
  **mastercomfig** in the sidebar (`ConfigView.tsx`).

**Why hand-rolled plugin substitutes:** the environment had no outbound network for most of the session, so
`tauri-plugin-deep-link` and `tauri-plugin-single-instance` could not be fetched. Both behaviours are
implemented with existing dependencies instead. Functionally equivalent; swap to the plugins later if you
prefer upstream maintenance.

**Verification (v0.4):** `cargo test` **49 passed, 3 ignored** (new: URI parsing incl. rejection cases,
single-instance socket round trip, zip import with wrapper unwrap + zip-slip rejection, local install manifest,
mastercomfig release parsing, override writing, installed detection). Live `cargo test -- --ignored
mastercomfig` fetched the real release (tag + assets + addons). `tsc` + `vite build` clean.
**Not verified:** the GUI was never exercised this session — see the environment notes below.

**Environment traps found this session (repeat them and you'll save an hour):**

1. **WebView2 fails when the app is spawned from the agent shell.** `tauri dev` (and the pre-change v0.3
   baseline) panic with `failed to create webview: WebView2 error: WindowsError(0x8000FFFF) "Catastrophic
   failure"`. Launching the same binary via Explorer works. It is intermittent, and it is **not** a code bug —
   the unmodified v0.3 build fails identically. Do not "fix" this in the app.
2. **`%TEMP%` is the 8.3 short path** (`C:\Users\SONNYT~1\...`) and child processes get `Access is denied`
   creating directories there. `cargo test` therefore fails ~18 unrelated tests unless you run it with
   `$env:TEMP = "$PWD\target\test-tmp"`. The app itself uses `std::env::temp_dir()` for install staging.
3. Cargo could not reach crates.io at all (schannel `SEC_E_NO_CREDENTIALS`); `Invoke-RestMethod` to GitHub
   worked. No new crates were added — keep dependencies unchanged unless the network is healthy.

**Next actions:** verify the two new flows in a normal (non-agent-spawned) launch; then `huds.tf` /
`tf2huds.dev` behind a real `Source` adapter, auto-restore for vanilla, and in-engine confirmation of the
load-order convention.

---

## Session 2 update — 2026-12-05

**Code exists now.** A working Tauri 2 + React/TS app lives in this repo; the research below is still the
reference for *why*, but several of its open questions and a few of its API claims are now settled. Read this
section first, then §2–§7 for the research.

**Current release: v0.3 (management core).** Commits: `adc3332` install pipeline · `08c56e9` ordering +
conflicts · `e1a275d` profiles · `d97fd3f` launch modes. The detailed plan lives in
[`docs/ROADMAP.md`](docs/ROADMAP.md); the user-facing summary is [`README.md`](README.md).

### What is built

- **Stack as shipped:** Tauri 2.13 (Rust 1.100), React 19, TypeScript 5.9, Vite 7, Tailwind CSS 4,
  `reqwest`/rustls, `rusqlite` (bundled SQLite, WAL), `serde`, `thiserror`. No state library; typed `invoke`
  wrappers in `src/lib/api.ts`.
- **Steam/TF2 detection** — `HKCU\Software\Valve\Steam\SteamPath`, `HKLM\...\WOW6432Node\Valve\Steam\InstallPath`
  fallback, `steamapps/libraryfolders.vdf` parsed by a small hand-written VDF parser, validation via
  `tf/gameinfo.txt`, manual override persisted in `%APPDATA%/com.modfortress.desktop/settings.json`.
  Linux/macOS default paths included but untested.
- **GameBanana browse** — Mods/Sounds/Sprays/Scripts for game 297, `Mod/Index` pagination (50/page),
  six sorts, full nested category tree with class emblems for Skins, infinite scroll, per-section counts
  from `Game/297/CategoryTree`.
- **Search** — 500 ms debounce, per-section scoping, `_aSectionMatchCounts` surfaced, 15/page.
- **Mod detail** — gallery, HTML-stripped description (safe plain text, no XSS surface), files with size /
  MD5 / AV verdict / `_aAnalysisWarnings`, requirements with importance labels, direct download links.
- **Install pipeline** — `install_mod` resolves the file from the API (so the frontend can't spoof checksums),
  streams the download with `install-progress` events, verifies MD5, sniffs the archive by magic bytes
  (zip / 7z / bare VPK), extracts with path sanitisation and size caps, detects the payload root (unwraps
  single-folder archives, `tf/` and `tf/custom/` trees), names the target `tf/custom/<10>_<slug>` (order prefixes
  in tens), copies it, writes `manifest.json` (source, ids, md5, thumbnail, classes, order) and returns a report.
  `set_mod_enabled` moves mods between `tf/custom` and `<appdata>/stash`; `uninstall_mod` deletes either.
  RAR is intentionally refused with a clear message. 7z + zip verified against real GameBanana files.
- **Load ordering** — drag rows in Installed; `set_mod_order` renames folders in tens (`10_`, `20_`, …) with a
  two-phase temp rename so swaps can't collide. The manifest/title survive because only the prefix changes.
- **Conflict index** — `vpk.rs` parses VPK directory trees (v1/v2) so `.vpk` mods have real file lists; folder
  mods are walked (bounded). `steam::list_mod_files` + a signature feed `mod_files` / `mod_index_meta` in SQLite
  (re-indexed when a mod's size/mtime changes, pruned when removed). `scan_custom` attaches a per-mod
  `conflictCount`; `mod_conflicts` returns overlapping files with the winning mod (lowest order prefix). The
  Installed view shows overlap badges and an expandable conflicts panel. Convention documented in the UI:
  `tf/custom` mounts alphabetically, earlier folders win — still worth verifying in-engine.
- **Profiles** — `profiles.json` in the app data dir stores named snapshots: entries keyed by
  `gamebanana:<modId>` (or `folder:<base>` for unmanaged mods) with enabled state and order. Applying a profile
  enables exactly its mods, disables everything else (moves to the stash) and restores order via the same rename
  helper as drag-reorder. UI: Profiles page with save/apply/delete.
- **Launch modes** — top-bar **Play** opens `steam://rungameid/440` via the `open` crate; **Vanilla** stashes
  every enabled mod into the stash, writes `vanilla_stash.json` (the exact folder list), then launches. A banner
  shows "N mods stashed — Restore mods" until `restore_vanilla` puts back exactly those folders. Restore is
  manual on purpose: auto-restoring on game-start needs process polling and crash handling, which is a follow-up.
- **Launch modes** — top-bar **Play** opens `steam://rungameid/440`; **Vanilla** stashes every enabled mod into
  the stash, writes `vanilla_stash.json` (the exact folder list), then launches. A banner shows
  "N mods stashed — Restore mods" until `restore_vanilla` puts back exactly those folders. Restore is manual on
  purpose: auto-restoring on game-start needs process polling and crash handling, which is a follow-up.
  (Steam launch was not exercised during testing to avoid starting the user's game; stash/restore/status were.)
- **NSFW** — hidden or blurred per settings; `_bHasContentRatings` fallback in lists.
- **Installed scanner** — `tf/custom` folders + `.vpk` files, sizes, "managed" detection via `manifest.json`,
  `workshop/` excluded. Each entry also gets best-effort **class attribution**: tokens in the entry name, plus
  `models/player/<class>` paths found by walking folders (bounded) or scanning the first 4 MB of a VPK (the VPK
  tree sits right after the header). Verified end-to-end against a throwaway TF2-shaped directory.
- **Locker** — Grimoire-style: a grid of the nine classes + All Class with portraits, favourite stars and
  installed/skin counts; a class page lists `tf/custom` entries attributed to that class (details +
  reveal-in-Explorer) and **Browse more skins** navigates to Browse with that class's category applied as a
  removable chip (and the category rail scrolls to/highlights it).
- **SQLite cache** — TTLs: listings/search 5 min, detail 1 h, category trees 24 h; catalogue-mirror tables
  (`catalog_items`, FTS5, `sync_state`) already migrated for the future mirror.
- **Theming** — TF2 Build font (provided by the user), warm charcoal palette, RED/gold/BLU top stripe,
  class emblems in the category rail.
- **Repo** — git history clean; `README.md` is the user-facing overview, `docs/ROADMAP.md` the milestone plan,
  this file the deep research + session log. `LICENSE` is MIT with a note that Valve assets are excluded.

### Verified API facts that amend §3

- **Valid sorts (brute-forced):** `Generic_Newest`, `Generic_LatestUpdated`, `Generic_MostDownloaded`,
  `Generic_MostLiked`, `Generic_MostViewed`, `Generic_MostCommented`. `Generic_RecentlyUpdated` etc. are 400.
- **Detail requires `_csvProperties`, and the list is section-specific.** `GET /Mod/{id}` with no properties
  returns `200 {"_sErrorCode":"INPUT_ERRORS", ... "No record properties were requested"}`. `_sVersion` is
  rejected for Sounds; `_aArchivedFiles`, `_bHasFiles` and `_bHasContentRatings` are rejected even on Mod
  detail (`UNKNOWN_PROPERTY` fails the whole request). Working sets are in `gamebanana::detail_properties`.
- **List rows** carry `_tsDateModified` (not `_tsDateUpdated`) and omit `_bIsNsfw`; `_bHasContentRatings` is
  the list-time proxy.
- **Errors can be a 200 body with `_sErrorCode`, or a 0-byte body.** Both handled.
- **§3.8 count discrepancy explained:** the ten TF2 mod root categories sum to *exactly* the `Mod/Index`
  total (32,765). `CategoryTree`'s 83,420 and `Subfeed`'s 81,733 include trashed/withheld submissions
  (Core exposes `Trash().bIsTrashed()` / `Withhold().bIsWithheld()`). Pagination must use `Mod/Index`.
- **Category models exist per section:** `ModCategory`, `SoundCategory`, `SprayCategory`, `ScriptCategory`
  all answer `NestedStructure?_idGameRow=297` (200).

### Decisions taken (was §8, defaults chosen to unblock)

1. **v1 scope** — browse + install first; HUDs/configs are content types through the same pipeline, not a
   separate mode.
2. **Storage/activation** — copy into `tf/custom/NN_slug/` with `manifest.json`. Junctions and generated VPKs
   deferred until measured against TF2's search-path walker.
3. **Catalogue** — live API + SQLite cache for v1; opt-in offline mirror later (schema ready, FTS5 included).
4. **Branding** — ModFortress, MIT, public repo.
5. **Extra sources** — GameBanana only for now; **mastercomfig** (github.com/orgs/mastercomfig/repositories),
   **huds.tf** and **tf2huds.dev** are the agreed next sources, behind a per-source adapter.

### Toolchain notes (repeat these or you'll lose an hour)

- Tauri 2.13 requires **rustc ≥ 1.92**; the machine had 1.90 → `rustup update stable` (now 1.100).
- On this machine, `beforeDevCommand`/`beforeBuildCommand` must call Node binaries directly
  (`node node_modules/vite/bin/vite.js`) — spawning the `vite` shim from Tauri fails with
  "'vite' is not recognized".
- `pnpm create tauri-app` also fails to resolve its bin here; the scaffold was written by hand.
- UI verification: run `pnpm tauri dev` with
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`, then use `scripts/cdp.mjs`
  (`wait` / `shot` / `eval` / `console`). `Page.captureScreenshot` can omit image layers while the window is
  occluded by a fullscreen game — that is a capture artifact, not a rendering bug.
- `tauri build` needs the full icon set; it was generated with `pnpm tauri icon src-tauri/icons/icon.png`
  from the Pillow-made source icon (`scripts/make_icon.py`).

### Verification done

- `cargo test`: **33 unit tests** — URL building, VDF parsing, HTML→text, model parsing, cache TTLs, Steam path
  validation, archive path sanitisation (traversal/absolute/drive letters), payload-root detection, order
  prefixes, VPK tree parsing, and the conflict index.
- `cargo test -- --ignored`: one live test hitting browse, search, detail and category tree against GameBanana.
- `pnpm check` + `pnpm build` clean; `pnpm tauri build --no-bundle` (release) exercised.
- App driven through the DevTools protocol: browse, category filter, class icons, search, detail panel, settings,
  installed view, conflicts panel, profiles, vanilla banner. Screenshots in `docs/screenshots/`.
- **Install pipeline** exercised against a throwaway TF2-shaped directory (path override), never the real game
  folder: a 20.7 MB 7z HUD and a zip mod both installed with manifests and correct engine trees; disable moved the
  mod to the stash, enable restored it, two-step delete removed it.
- **Ordering + conflicts** exercised with two mods sharing `materials/.../skin.vmt`: conflicts detected
  (winner = `10_alpha`), a drag reorder swapped the folders and the winner flipped; bad-path sanitisation is
  unit-tested.
- **Profiles** exercised with three mods: saved a profile, disabled two, applied it (both re-enabled, prefixes
  back to 10/20/30) and an extra fourth mod was disabled by the apply.
- **Launch modes**: the Steam launch call was deliberately **not** fired during testing (would start the user's
  game); stash/restore/status were verified with a synthetic `vanilla_stash.json` marker and the restore banner.
- Docs: `README.md` (user-facing) and `docs/ROADMAP.md` (milestones + acceptance criteria) kept current.

### Next actions

1. **v0.4 — one-click & deep links**: `modfortress://Mod,<id>,<fileId>`, single-instance forwarding, a
   confirmation sheet before install, and archive drag-drop onto the window.
2. **Auto-restore for vanilla** (poll for `hl2.exe`/`tf_win64.exe`, restore once booted, crash-safe marker).
3. **RAR support** and **update checks** against `_tsDateUpdated`.
4. **v0.5 — sources**: mastercomfig, huds.tf, tf2huds.dev behind a source adapter.

See [`docs/ROADMAP.md`](docs/ROADMAP.md) for the full detail and risks.

---

## 1. What the user asked for

Verbatim intent, in order:

1. *"lets make a modern mod manager for Team Fortress 2, similar to something like https://github.com/Slush97/grimoire im thinking we use tauri."*
2. *"Also how can we pull from gamebanana?"*
3. *"make a handoff.md of everything ive asked so far and everything youve learnt, i will pass this to a different agent"*

So: a **greenfield Tauri desktop app**, TF2-focused, UX/feature bar = Grimoire, mod source = **GameBanana**. Nothing has been built yet. No tech decisions have been locked by the user beyond "Tauri" and "like Grimoire".

**Nothing in this doc is a commitment** — it is research + a proposed plan. The open decisions in §8 are unresolved.

---

## 2. Reference project: Grimoire (important correction)

- Repo: https://github.com/Slush97/grimoire — **it is a mod manager for Deadlock, not TF2**.
- **It is Electron, not Tauri.** Evidence: README dev section requires Node 24 + pnpm 12, `pnpm dev` rebuilds `better-sqlite3` "for the installed Electron version", scripts `pnpm package:win|linux|mac`. So "like Grimoire" = *UX/feature bar*, not stack.
- Deadlock game ID on GameBanana = `20948`.

### Grimoire feature set worth matching/adapting
- Browse + install from GameBanana: download queue, automatic ZIP/7Z/RAR extraction, one-click `gb1click://` installs, collection import by URL.
- Enable / disable / reorder / bulk-select / delete, backed by an **offline SQLite catalog with FTS**.
- **Conflict detection** for mods overwriting the same file paths.
- Merge several mods into one VPK; extract individual sources back out.
- Launch **Modded** vs **Vanilla** profile from the sidebar (vanilla temporarily stashes mods, auto-restores once game starts).
- Per-hero "Locker" (2D + live 3D previews), ability VFX recolor, per-ability sound picker.
- Autoexec manager; save/swap/share mod profiles (short codes + `.modprofile.json`).
- Opt-in extras: Steam sign-in publishing, stats API, crosshair designer.
- Explicit privacy posture: no telemetry, only GitHub (updates) + GameBanana (catalog/update checks/thumbnails). Documented at grimoiremods.com/docs/privacy.
- Ships `SHA256SUMS` + build provenance attestations, Azure Trusted Signing on Windows, MIT.

### Grimoire's GameBanana doc (very useful, they hit the same walls)
`https://raw.githubusercontent.com/Slush97/grimoire/main/docs/gamebanana_api_reference.md`
Key claims from it (written for Deadlock but API-general):
- Two APIs: legacy Core `https://api.gamebanana.com` (introspection only) and modern REST `https://gamebanana.com/apiv11`.
- API sometimes returns **empty 0-byte bodies instead of JSON errors** → must validate body before parsing.
- List endpoints return **sparse data**; `_bIsNsfw` often absent in lists, present in Detail. Proxy flag: `_bHasContentRatings`.
- `_nDownloadCount` **not** in Subfeed/list views, only Detail.
- Search `_nPerpage` is **ignored, forced to 15**; `_aMetadata._aSectionMatchCounts` gives free per-model counts.
- Categories: `/Util/{CategoryModel}/NestedStructure?_idGameRow=<gameId>`; filter listings with `_aFilters[Generic_Category]=<id>` (parent includes descendants).
- Requirement rows `_aRequirements` = `[name,url,importance,state]`, importance `1`=Required, `2`=Recommended; `ProfilePage` expands labels.
- Download = get Detail → pick `_aFiles[]` entry → `https://gamebanana.com/dl/{_idRow}`.
- Client-side rate limit they chose: **10 req/s, burst 20**; debounce search ≥500ms; expect temporary IP bans (429) for aggressive polling.
- Browse uses 50 records/page, one page in flight, session cache expiring after 5 min, no polling.

---

## 3. GameBanana API — VERIFIED LIVE THIS SESSION

All of the below was actually executed with `curl`/`fetch` today. Where something failed, the exact error is recorded so the next agent doesn't repeat it.

### 3.1 Identity
- TF2 game id = **297**.
  `GET https://gamebanana.com/apiv11/Util/Game/NameMatch?_sName=Team%20Fortress%202` → `_aRecords[0] = {_idRow: 297, _sName: "Team Fortress 2"}`. (Also returned: 5418 "TF2 Classified", 22251 "Gold Rush", 1796 "TF2D", 19093 "TF2 Classic: Community Edition".)

### 3.2 Sections available for game 297
`GET https://gamebanana.com/apiv11/Game/297/CategoryTree` → array of sections + counts:

| Model | Plural | Items |
|---|---|---|
| Mod | Mods | 83,420 |
| Sound | Sounds | 27,235 |
| Spray | Sprays | 10,136 |
| Thread | Threads | 9,814 |
| Request | Requests | 3,409 |
| Question | Questions | 2,306 |
| WiP | WiPs | 1,393 |
| Script | Scripts | 1,373 |
| Tutorial | Tutorials | 405 |
| Concept | Concepts | 209 |
| Blog | Blogs | 180 |
| Poll | Polls | 184 |
| News | News | 117 |
| Tool | Tools | 106 |
| Project | Projects | 72 |
| Ware | Wares | 25 |
| Jam | Jams | 4 |
| Contest | Contests | 3 |

**A TF2 mod manager must query at least `Mod` + `Sound` + `Spray` + `Script`.** Maps, HUDs, skins, effects all live *inside* `Mod` (see 3.4).

### 3.3 Feed / listing endpoints
```
GET https://gamebanana.com/apiv11/Game/297/Subfeed?_nPage=1&_nPerpage=15&_sSort=...   ← 200
```
- `_aMetadata._nRecordCount = 81,733` (all sections combined), `_bIsComplete` flags more pages.
- `_nPerpage` effectively **15** here.

```
GET https://gamebanana.com/apiv11/Mod/Index?_aFilters[Generic_Game]=297&_nPage=1&_nPerpage=50&_sSort=Generic_Newest
```
- 200 OK. Per-model listing for a single game. **This is the endpoint to sync a catalog from.**
- `_nRecordCount = 32,765`.
- `_nPerpage` **max is 50** → error `{"_sErrorCode":"INPUT_ERRORS","_aErrorData":{"_nPerpage":{"_sErrorCode":"INVALID_PERPAGE","_sErrorMessage":"`_nPerpage` cannot exceed 50"}}}`.
- `_csvProperties` works fine here, e.g. `_csvProperties=_idRow,_sName,_sProfileUrl,_aSubCategory,_tsDateAdded`.
- Category scoping works: `_aFilters[Generic_Category]=7951` → 200, 20,149 records (that's global `Skins`, not TF2-only, as expected).
- Unfiltered `Mod/Index` → 577,750 records globally. Don't do that.

**Valid `_sSort` aliases discovered by brute force** (400 `UNKNOWN_SORT` = "Sort alias not recognized"):
- ✅ `Generic_Newest`, `Generic_MostDownloaded`, `Generic_MostLiked`
- ❌ `default`, `Generic_Latest`, `Generic_Popular`, `Generic_BestMatch`, `Generic_BestRated`, `Generic_Liked`, `Generic_LastUpdated`, `Generic_Updated`, `date`, `new`, `downloads`
- Not yet found: an explicit "recently updated" sort. (Grimoire's UI exposes "Recently Updated" + "Popularity" — so aliases exist; the brute-force list above is just incomplete. Try `Generic_LastModified`, `Generic_UpdatedAt`, or read Grimoire's source.)

**Date filtering: not solved.** `_aFilters[Generic_DateAdded]=168` and `_aFilters[Generic_Date]=168` both → `UNKNOWN_FILTER`. Need to find the real alias (or filter client-side on `_tsDateAdded`, which is fine for a local catalog).

**Search:**
```
GET https://gamebanana.com/apiv11/Util/Search/Results?_sSearchString=scout&_idGameRow=297&_sModelName=Mod&_nPerpage=2
```
- 200 OK, `_nPerpage` forced to **15** regardless.
- Observed `_nRecordCount: 1000` for "scout" — looks like a **result cap at 1000**, not a true total. Treat as truncated.
- `_aMetadata._aSectionMatchCounts` gives per-model breakdown (per Grimoire doc; not printed this session).

### 3.4 TF2 Mod category tree (10 roots) — verified via `/Util/ModCategory/NestedStructure?_idGameRow=297`
```
Castaways [163] (3)      Maps[164](10), Other/Misc[171], Skins[170]
Decal Tool [17411] (4)   Clan Pride[17414], Conscientious Objector[17415], Flair![17412], Photo Badge[17413]
Effects [1090] (13)      Blob Shadows[1107], Blood[1096], Bullet Impact[1098], Crit Hit Icons[1094],
                         Crosshairs[1105], Explosions[1101], Flamethrowers[1103], Medic Beam[1092],
                         Muzzle Flashes[1106], Other/Misc[1091], Rocket Trails[1100], Scopes[1095],
                         Teleporter Effects[1093]
Game Files [2774] (8)    Bot Support[2782], Cursors[2787], Localization[2784], Modpacks[2783],
                         Other/Misc[2776], Patches & Updates[2775], Population Files[2780], VScript[20983]
GUIs [1644] (8)          HUDs[1649], Icons[1648], Language Patches[1655], Loading Screen[1650],
                         Logos[1654], Menu[1653], Menu Backgrounds[1646](1), Other/Misc[1645]
Maps [5371] (22)         Achievement/Idle[5383], Arena[5387], CTF[5374], CP[5373], Deathmatch[5376],
                         Deathrun[5395], Jump[5386], KOTH[5385], MvM[5394], Map Packs[5377],
                         Other/Misc[5372](16), Parkour[32051], Pass Time[15338], Payload[5379](1),
                         Player Destruction[5411], Robot Destruction[5402], Special Delivery[5393],
                         Surf[5382], Territorial Control[5406], Training[5403], Vs. Saxton Hale[5389],
                         Zombie Gamemodes[5384]
Prefabs [396] (6)        AI[402], Buildings[398], Game Modes[400], Other/Misc[397], Structures[401], Vehicles[399]
Serverside Weapons [39068] (0)
Skins [7951] (26)        All Class[8018](17), Festive Item Decorations[8220], Health and Ammo[8011],
                         Intelligence Briefcase[8000], Lightwarp[8162], Map Props/Decals[8010],
                         Multi Class[7970](10), Other[7993](3), Packs[7994](3), Payloads[8164],
                         Projectiles[8172], Ragdolls[8023], Robots[8156](2), Scream Fortress NPCs[8061](4),
                         Shells[8015], Stat Clock[48201], The Demoman[7968](24), The Engineer[7958](18),
                         The Heavy[7954](24), The Medic[7964](15), The Pyro[7956](27),
                         The Scout[7962](27), The Sniper[7966](22), The Soldier[7960](24),
                         The Spy[7952](25), War Paints[8194]
Textures [587] (4)       Calendars[591], Other/Misc[588], Skybox Textures[589], Water[42569]
```
Design implication: a "TF2-first" UI can group by **Skins (per class) / GUIs·HUDs / Effects / Maps / Sounds(scalar section) / Game Files** and still show the raw tree as an advanced filter.

### 3.5 Mod detail + download — verified response shape
`GET https://gamebanana.com/apiv11/Mod/671637/ProfilePage?_csvProperties=_idRow,_sName,_aFiles,_aCategory,_sVersion,_bIsNsfw,_nDownloadCount`

- Mod-level: `_sDownloadUrl: "https://gamebanana.com/mods/download/671637"` (page/redirect, **not** a direct file), `_nDownloadCount`, `_nUpdatesCount`, `_bHasUpdates`, `_nLikeCount`/`_nThanksCount`, `_aPreviewMedia._aImages[]` (each has `_sBaseUrl` + `_sFile`/`_sFile220`/`_sFile530`/`_sFile100`).
- Files: `_aFiles[]` entries carry:
  - `_idRow` (file id), `_sFile` (filename e.g. `ankle_biter.zip`), `_nFilesize` (bytes), `_tsDateAdded`
  - `_sDownloadUrl: "https://gamebanana.com/dl/1918738"` ← **this is the direct download**
  - `_sMd5Checksum` ← verify after download
  - `_sAnalysisState`/`_sAnalysisResult`/`_sAvState`/`_sAvResult` (GameBanana runs AV + archive analysis)
  - `_aAnalysisWarnings` — e.g. `{"contains_exe":[".../KilliconInstaller.exe",".../HLExtract.exe"]}` ← **surface this in the UI before install**
  - `_bHasContents`, `_bIsArchived`, `_sDescription`
  - `_aModManagerIntegrations[]`
- `_aArchivedFiles[]` = superseded versions; useful for pinning old versions.

### 3.6 One-click install / mod-manager integration (big finding)
Every file carries `_aModManagerIntegrations`, e.g.:
```json
{"_sModManagerAlias":"Modboy",
 "_sDownloadUrl":"modboy://Mod,671637,1918738",
 "_idToolRow":6321,
 "_aGameRowIds":[4254,2,4660,4,34,262,263,6651,312,9,5,249,292,222,3456,296,4537,297,5418,...]}
```
So GameBanana's generic one-click contract is:

```
<your-scheme>://<ModelName>,<ModId>,<FileId>
```
and the mod page renders a "1-Click Install" button if your app registered that scheme **and** your app is listed as an integrated installer. Prior art with real schemes: `modboy://`, `hedgemm://` (Hedge Mod Manager), `gb1click://` (Grimoire), `g3m://`, `cmcmm://`, `grimoire://`.
Registration path: GameBanana wiki **"1-Click Mod Installers"** → https://gamebanana.com/wikis/1999 (page body is JS-rendered; the list of integrated installers + how to apply needs reading in a browser or via the wiki's edit/API). Grimoire's installer "registers the `grimoire:` URL handler" via NSIS, and they ship a GameBanana Tool entry (tools/22583) that displays their download badge.

**Action for us:** scheme `modfortress://Mod,<modId>,<fileId>` (Tauri `deep-link` plugin + single-instance plugin), graceful fallback to `https://gamebanana.com/dl/<fileId>` when only a mod id is given.

### 3.7 Endpoints that do NOT exist (don't retry)
- `GET /ModCategory/7951/Index` → `404 {"_sErrorCode":"NO_SUCH_ROUTE"}`. Use `Mod/Index?_aFilters[Generic_Category]=<id>`.
- `GET https://gamebanana.com/apiv11/Core/List/Section/AllowedSorts?itemtype=Mod` → `404 NO_SUCH_ROUTE`. Core endpoints live on `https://api.gamebanana.com` (`/Core/Item/Data/AllowedFields?itemtype=Mod`, `/Core/List/Section/AllowedSorts?itemtype=Mod`), not apiv11.
- `/Mod/Index` with a bogus `_sSort` returns 400 `INPUT_ERRORS`/`UNKNOWN_SORT`, not an empty list.

### 3.8 Data inconsistency to investigate
`Game/297/Subfeed._nRecordCount` = **81,733** and `CategoryTree` says `Mod: 83,420`, but `Mod/Index?_aFilters[Generic_Game]=297._nRecordCount` = **32,765**. These should roughly agree. Likely causes: the Generic_Game filter only counts items whose primary game row is exactly 297; or the Index excludes certain categories/trash/withheld; or multi-game submissions. **Verify before trusting any pagination math** — a catalog sync that stops at 32,765 may silently miss half the TF2 mods. Cross-check a known mod id and a per-category sum.

---

## 4. TF2 modding model — what the manager actually has to do

Sources: TF2's own `tf/gameinfo.txt` (SteamDatabase/GameTracking-TF2), GameBanana tutorials, community tool READMEs.

### 4.1 Engine search paths (verbatim from `tf/gameinfo.txt`, `FileSystem/SearchPaths`)
```
game+mod+custom_mod   tf/custom/*                      ← ALL user mods mount here, alphabetical, boot only
game_lv               tf/tf2_lv.vpk
game+mod              tf/tf2_textures.vpk
game+mod              tf/tf2_sound_vo_english.vpk
game+mod              tf/tf2_sound_misc.vpk
game+mod+vgui         tf/tf2_misc.vpk
game                  |all_source_engine_paths|hl2/hl2_textures.vpk
game                  |all_source_engine_paths|hl2/hl2_sound_vo_english.vpk
game                  |all_source_engine_paths|hl2/hl2_sound_misc.vpk
game+vgui             |all_source_engine_paths|hl2/hl2_misc.vpk
platform+vgui         |all_source_engine_paths|platform/platform_misc.vpk
mod+mod_write+default_write_path   |gameinfo_path|.
game+game_write       tf
gamebin               tf/bin
game                  |all_source_engine_paths|hl2
platform              |all_source_engine_paths|platform
game+download         tf/download                     ← server-downloaded junk, searched last
```
Valve's own comment: *"First, mount all user customizations. This will search for VPKs and subfolders and mount them in alphabetical order… Note that this folder is scanned only when the game is booted."*

Consequences:
1. **`tf/custom/*` is the correct install target.** It survives TF2 updates (unlike editing `tf/*.vpk` or loose files under `tf/`), and needs no preloader.
2. **Every change requires a game restart** — the folder is scanned at boot only. UI must say this.
3. Each entry under `custom/` is mounted *alphabetically*. Community convention (GB tutorial `gamebanana.com/tuts/20086`) is **reverse/backwards alphabetical priority — i.e. names earlier in the alphabet win**, and **a VPK beats a loose folder**. That tutorial is secondhand; *verify empirically before encoding it as truth.* Practical implication either way: **order is expressed by the folder/VPK name**, so a manager must rename to insert order, e.g. `00_core_hud/`, `10_effects/`, `20_weapons/`. Do not rely on filesystem mtime.
4. `tf/download/` is searched **last** — never install there.
5. Folders are mounted **recursively as one search path each**; a mod's internal layout must be engine-relative (`materials/…`, `models/…`, `sound/…`, `resource/…`, `scripts/…`, `particles/…`).

### 4.2 Consequences that shape the whole app
- **One file per path.** Two mods touching `resource/ui/hudplayerhealth.res` cannot both win — that's exactly why conflict detection is table stakes, and why tools like TF2-Config-Master exist (its README: *"`tf/custom/` only loads one file per path… the game will silently load only one of them"*).
- **VPK vs loose files.** Many GameBanana TF2 uploads are `.vpk`; many are `.zip` with a folder tree; some are both. A manager must handle: single `.vpk`, N `.vpks`, loose tree, nested wrapper folder, and mixed.
- **Config/HUDs are a different beast.** `autoexec.cfg`/`<class>.cfg`/`hudlayout.res` etc. — CFG execution, `exec` from a custom folder, and Steam launch options (Steam stores per-app launch options in `userdata/<id>/config/localconfig.vdf`) all need dedicated handling; a "copy files" model is not enough. Whether `exec` reads `.cfg` out of `tf/custom` is **unverified** — test it.
- **`sv_pure` / Casual.** Custom content is blocked on Valve servers by default; the community tool "Casual Preloader" (GameBanana tools/19049) exists to push particles/models/materials onto casual servers. A good manager should label mods "works on casual / requires preloader / offline+community servers only".
- **Archive safety.** GameBanana uploads include `.exe` installers (see `_aAnalysisWarnings.contains_exe` above). Policy needed: never execute, extract-archive-only, reject paths escaping the target, size caps.

### 4.3 Prior art to study (all TF2, all different)
- **TF2Tools v6** (github.com/PhongGuy/TF2Tools) — native desktop app: HUD/hitsound/killsound/crosshair/graphics packs, finds TF2 through Steam, installs into `custom`, library + one-click revert. Closest competitor.
- **Casual Preloader** (gamebanana.com/tools/19049) — sv_pure bypass for casual.
- **VPK Manager** (GB tut 13402) — legacy `.exe`, VPK folder + install flow; shows the old UX.
- **TF2-Config-Master** (github.com/arroyoquiel/TF2-Config-Master) — merges competing `autoexec.cfg`/class cfgs from VPKs/ZIPs/folders; good reference for cfg merge semantics.
- **Forrest TF2 Manager** (github.com/WiredWest/forrest-tf2-manager) — *server* management + SteamCMD, adjacent not overlapping.
- **huds.tf / hudson.tf / tf2hud.com** — HUD catalogs outside GameBanana; potential second source. tf2hud.com has a clean 5-step install doc.
- **mastercomfig** — the de-facto performance-config package; any TF2 manager gets asked to install it.

---

## 5. Proposed architecture (proposal only — not approved)

### 5.1 Stack
- **Tauri 2** (user's choice). Rust backend, React + TypeScript + Vite frontend, Tailwind + shadcn/ui. Windows WebView2 / WebKitGTK / WKWebView.
  Docs via ctx7: library id **`/tauri-apps/tauri-docs`** (use `MSYS_NO_PATHCONV=1 npx ctx7@latest docs "//tauri-apps/tauri-docs" "..."` in git-bash or the leading slash gets mangled).
  Verified pattern from docs: async `#[tauri::command]` taking `tauri::State<'_, T>` + `WebviewWindow`, registered with `.manage(...)` and `.invoke_handler(tauri::generate_handler![...])`.
- Crates to evaluate (not yet vetted): `reqwest` (+rustls), `tokio`, `serde`/`serde_json`, `rusqlite` (bundled SQLite + FTS5) or `tauri-plugin-sql`, `zip`, `sevenz-rust2`, `unrar`, a `vpk` crate for reading Valve VPKs, `walkdir`, `sha2`/`md-5`, `keyring` (Steam token, optional), `notify`.
- Tauri plugins: `deep-link` (URI scheme), `single-instance` (required for deep links), `updater`, `opener`, `dialog`, `process` (to launch Steam), `log`.
- **Architecture rule:** all HTTP + filesystem work in Rust. The webview never talks to gamebanana.com directly (no CORS fights, no token leakage, one rate limiter, easy caching/proxy support).

### 5.2 Storage model (the key design decision)
- Central library: `%APPDATA%/ModFortress/library/<modKey>/` containing the extracted payload + `manifest.json` (source, modId, fileId, md5, version, files[], order, enabled, install date).
- `tf/custom/` is the *active surface*. Three options — **unresolved, see §8**:
  1. **Copy** into `tf/custom/NN_<slug>/` on enable, delete on disable. Dumb, robust, cross-platform, doubles disk and makes enable/disable slow for big map packs.
  2. **Junction/symlink** (`mklink /J` on Windows works without admin; symlinks need dev mode). Fast, but TF2's search-path walker and `sv_pure`/preloader tooling may behave oddly with reparse points — **must be tested**.
  3. **Ship a per-mod VPK** generated at enable time, mounted from `custom/`. Best fidelity to "VPK beats folder", enables real ordering, but requires writing a VPK packer and rebuilding on every toggle.
- Ordering is encoded in the folder name prefix. Reserve gaps (`00_`, `10_`, `20_`…) so drag-reorder doesn't require renaming everything.
- **Conflict index:** per-mod sorted file-path list stored in SQLite → collisions computed with a single indexed query. Show "A wins, B is shadowed" using current order.
- **Safety:** refuse to touch anything outside `tf/custom/` (and a managed `tf/cfg` section for config mods) unless the user explicitly opts into "advanced". Always write a `manifest.json` per installed folder so we can uninstall cleanly, and keep a JSON backup of `custom/` state before first mutation.

### 5.3 Steam / game detection
- Windows: `HKCU\Software\Valve\Steam` → `SteamPath`; parse `steamapps/libraryfolders.vdf` for every library; find app **440**; validate `common/Team Fortress 2/tf/gameinfo.txt` exists.
- Linux: `~/.steam/steam`, `~/.local/share/Steam`, plus `libraryfolders.vdf`; also Flatpak path.
- Launch: `steam -applaunch 440 <args>` (optionally `-applaunch 440 -novid`). Per-profile launch options require editing `userdata/<steamid>/config/localconfig.vdf` → `UserLocalConfigStore/Software/Valve/Steam/apps/440/LaunchOptions` — risky, back up first. Steam must be running.
- "Vanilla launch": stash `custom/` contents into the library dir, launch, restore on exit or on next launch. Grimoire's model — simple and effective.

### 5.4 GameBanana client design
- One `GameBananaClient` in Rust with: 10 req/s token-bucket (Grimoire's numbers), 429/5xx exponential backoff + `Retry-After`, request coalescing, disk+SQLite cache with TTLs, optional HTTP/SOCKS proxy (Grimoire ships this — useful for regions where gamebanana is blocked), and a descriptive `User-Agent` (`ModFortress/<ver> (+repo url)`).
- Catalog sync: paginate `Mod/Index?_aFilters[Generic_Game]=297&_sSort=Generic_Newest&_nPerpage=50` (+ `Sound`, `Spray`, `Script` indexes) into SQLite FTS5. 32,765 mods ≈ 656 pages; add sounds ≈ 1,200+ pages. At ~1 req/s that's a ~20–30 min background mirror → must be incremental, resumable, cancellable, and rate-limited well below the limit.
- Enrichment on demand only: `ProfilePage` for `_aFiles`, `_sMd5Checksum`, `_sAvState`, `_aAnalysisWarnings`, `_aRequirements`, `_bIsNsfw`.
- NSFW: list views → `_bIsNsfw` else `_bHasContentRatings`; detail → `_bIsNsfw` authoritative. Default: blur.
- Install pipeline: resolve fileId → `https://gamebanana.com/dl/<fileId>` → download to temp with progress event → verify md5 → sniff archive type (magic bytes, not extension) → extract to staging with zip-slip guard → **detect payload root** (single wrapper dir? find `materials|models|sound|resource|scripts|particles|maps` at some depth) → classify install kind (`vpk` | `loose-tree` | `cfg` | `map` | `hud`) → write manifest → enable per preference.
- Thumbnails: cache to disk, use `_sFile220`/`_sFile530` for grid/detail, `_sBaseUrl + "/" + _sFileXXX`.

### 5.5 Suggested v1 scope (historical — status as of v0.3)

1. ✅ Steam/TF2 detection + health check of `custom/`.
2. ✅ GameBanana browse (Mods + Sounds), search, category filter (Chart from §3.4), sort, NSFW blur, mod detail
   with screenshots + files list + AV warnings.
3. ✅ Install/uninstall with md5 verify and archive-safety guards; enable/disable; drag-reorder → rename
   `custom/NN_slug`. RAR still pending (zip/7z/VPK done).
4. ✅ Installed list + conflict detection with winner view (per-mod file counts feed the badges).
5. ✅ Profiles (named sets of enabled mods + order), launch Modded / launch Vanilla (restore is manual).
6. ⬜ Auto-update check for installed mods (`_tsDateUpdated` vs stored) — v0.6.
7. ⬜ One-click `modfortress://` handler + `single-instance` — v0.4.
8. ⬜ No telemetry ✅ / MIT ✅ / signed Windows builds + `SHA256SUMS` — planned with the updater.

Deferred: VPK merge/build, 3D previews, crosshair designer, HUD live editor, Steam login, profile sharing
service, mastercomfig integration.

---

## 6. Reusable evidence (commands already run, so they aren't re-run blindly)

```bash
# game id
curl 'https://gamebanana.com/apiv11/Util/Game/NameMatch?_sName=Team%20Fortress%202'
# sections + counts
curl 'https://gamebanana.com/apiv11/Game/297/CategoryTree'
# mod category tree (10 roots, full dump in §3.4)
curl 'https://gamebanana.com/apiv11/Util/ModCategory/NestedStructure?_idGameRow=297'
# catalog page (works; max perpage 50; sort must be a valid alias)
curl 'https://gamebanana.com/apiv11/Mod/Index?_aFilters[Generic_Game]=297&_nPage=1&_nPerpage=50&_sSort=Generic_Newest'
# detail + files (download + md5 + AV warnings + mod-manager integrations)
curl 'https://gamebanana.com/apiv11/Mod/671637/ProfilePage?_csvProperties=_idRow,_sName,_aFiles,_aCategory,_sVersion,_bIsNsfw,_nDownloadCount'
# direct file download
curl -L -o out.zip 'https://gamebanana.com/dl/1918738'
# search
curl 'https://gamebanana.com/apiv11/Util/Search/Results?_sSearchString=scout&_idGameRow=297&_sModelName=Mod'
# TF2 engine search paths (ground truth)
curl 'https://raw.githubusercontent.com/SteamDatabase/GameTracking-TF2/master/tf/gameinfo.txt'
```
Note: in git-bash, `[]` in URLs must stay unquoted-safe → always single-quote the URL. `?` and `[]` are fine inside single quotes.

---

## 7. Risks / things that will bite

1. **Shared rate limit is real** — bans are IP-based and temporary. Mirroring 70k items must be slow, resumable, and off by default until the user opts in.
2. **Load-order semantics are folklore-derived.** Test the alphabetical/VPK-vs-folder priority ourselves and write down what we measured, not what a tutorial says.
3. **`sv_pure`** makes many mods "multiplayer-useless in casual", and users won't know why. Label it.
4. **Symlinks vs TF2** is unproven; don't design the whole storage layer around it before testing.
5. **Archive payload detection** is heuristic hell (wrapper folders, `.vpk` inside `.zip`, nested `.rar`). Expect to iterate; keep the raw archive so installs are reproducible.
6. **The §3.8 count discrepancy** — could mean a catalog mirror silently loses mods.
7. **No official GameBanana ToS read this session.** Before shipping a mirror/cache, read their terms (and their tool/integration wiki) — Grimoire attributes/limits and stays within catalog reads, which is the model to copy.
8. **Windows signing** — unsigned installers get SmartScreen-blocked; Grimoire uses Azure Trusted Signing. Budget for it.

---

## 8. Open decisions (resolved in the Session 2 update above)

1. **v1 scope** — browse + install first (see Session 2).
2. **Storage/activation model** — copy into `tf/custom/NN_slug/`; junctions/VPK deferred.
3. **Catalog strategy** — live API + SQLite cache; offline mirror opt-in later.
4. **Branding/licensing** — ModFortress, MIT, public repo.
5. **Extra sources** — GameBanana first; mastercomfig / huds.tf / tf2huds.dev next, behind adapters.

---

## 9. Status

- Research: done for GameBanana API core paths, TF2 filesystem, prior art.
- Code: **v0.3 exists** — browsing, Locker, install pipeline, enable/disable, load ordering, conflict index,
  profiles and modded/vanilla launch. See the Session 2 update at the top for detail, verification and commits.
- Roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md).
- Shipped since this section was written: v0.4 (one-click links, single-instance, drag-drop import), v0.4.1
  (auto-restore for vanilla launches), v0.5 (mastercomfig, update checks), v0.5.1 (browse pagination), and
  v0.6 (Linux). See the Session 2/3 updates for detail.
- Recommended next action: see §10.7.

---

## 10. Session 3 — Linux support (v0.6.0)

Windows and Linux now run the same code. Nothing was forked; every platform difference is behind `#[cfg]` in one
module per concern, and the *pure* parts of each are compiled and unit-tested on **both** hosts.

### 10.1 What changed

| File | Change |
| --- | --- |
| `src-tauri/src/scheme.rs` | Split into `windows` / `linux` / `macos` `imp` modules. Linux writes `$XDG_DATA_HOME/applications/modfortress-url-handler.desktop` with `MimeType=x-scheme-handler/modfortress`, associates it with `xdg-mime default`, refreshes via `update-desktop-database`, and reports registered only when `xdg-mime query default` still names our file. New pure `exec_quote()` / `desktop_entry()` are tested everywhere. |
| `src-tauri/src/vanilla.rs` | `GAME_PROCESSES` is now suffix-free (`tf_win64`, `hl2`, `hl2_linux`, `hl2_osx`) and matching moved into `is_game_process()`. Linux uses `proc_has_game()` — a `/proc/<pid>/comm` + `/proc/<pid>/cmdline` scan — in place of `pgrep`, so Proton (Windows path as `argv[0]`) is recognised too. `running_from_tasklist` now parses the first CSV field instead of substring-matching the whole dump. |
| `src-tauri/src/steam.rs` | `steam_home_candidates(home, xdg)` covers native (`~/.steam/steam`, `~/.steam/root`), Debian (`~/.steam/debian-installation`), `$XDG_DATA_HOME/Steam`, `~/.local/share/Steam`, Flatpak (`data/Steam` and the old sandbox-home layout), Snap and macOS, canonical symlink first. `path_string` only rewrites `\`→`/` on Windows, and `same_path` only folds case there. |
| `src-tauri/tauri.conf.json` | `bundle.targets: "all"` (`.deb` + AppImage on Linux, MSI + NSIS on Windows), `category: Utility`, `icons/icon.png` added for Linux bundlers. |
| `src/lib/platform.ts` | New: UA-based `isWindows` / `isMac` / `isLinux` and the `revealLabel` / `revealShortLabel` strings, so the UI stops saying "Reveal in Explorer" on Linux. |
| `src/components/SettingsView.tsx` | New **One-click installs** card. `scheme_status` / `set_scheme_registered` already existed in the API but no UI called them — the scheme is only auto-registered at startup, so a re-register after the app moves on disk was impossible. |
| `.github/workflows/build.yml` | New: `cargo test` + bundle build matrix on `ubuntu-22.04` and `windows-latest`. Bundles are passed explicitly (`--bundles deb,appimage`) because `"all"` would also attempt an RPM and `rpmbuild` is not on the stock runner. |
| `README.md`, `docs/ROADMAP.md` | Linux section (layout table, AppImage caveat, `WEBKIT_DISABLE_DMABUF_RENDERER` workaround, file-name-case caveat), roadmap renumbered with v0.6 shipped. |

### 10.2 Things that are easy to get wrong

- **AppImage paths.** Inside an AppImage, `current_exe()` is a *per-run* squashfs mount. A desktop entry built
  from it goes stale on the next launch, so `launch_target()` prefers `$APPIMAGE`.
- **`xdg-mime` is not universally installed.** Missing tooling must not fail registration — many desktops read
  `~/.local/share/applications/*.desktop` directly — but a *present* `xdg-mime` that refuses is a real failure.
  `status()` treats "no xdg-mime" as "judge by the desktop entry" and "xdg-mime names someone else" as
  not-registered.
- **Never assume backslashes.** `path_string` used to rewrite `\`→`/` unconditionally; on Linux a backslash is a
  legal filename character, so that would corrupt the path.
- **Case folding is Windows-only.** `same_path` used to lowercase both sides, which merges genuinely distinct
  Linux directories.
- **`/proc/*/comm` is capped at 15 bytes** and Proton's `comm` is the *wine* binary, so the cmdline basename must
  be checked as well.

### 10.3 Verification performed

- `cargo test --lib`: **68 passed**, 3 ignored (live GameBanana / registry-mutating). New tests: desktop entry
  quoting and MIME line, process-name matching, `/proc` scan against a fake tree (native + Proton), Steam
  candidate layout and ordering, XDG-unset case, and backslash preservation outside Windows.
- `cargo check --all-targets`, `cargo build`, `tsc --noEmit`, `vite build`: clean. The two `updates.rs`
  dead-code warnings are pre-existing.
- The **Linux-only** `scheme::imp` cannot be compiled on Windows normally, so it was type-checked by temporarily
  forcing it active (it only uses portable `std` APIs), then reverted — `git diff` confirmed the revert.
- Runtime smoke test on Windows against the rebuilt binary: `app_status` → `v0.6.0`, TF2 detected at
  `C:/SteamLibrary/...`, 14 entries in `tf/custom`, no issues; `scheme_status` → registered against the running
  exe; the new Settings card renders and reads the live registry value.

### 10.4 Verified on a real Linux host (same day)

Run in a throwaway Proxmox LXC (Ubuntu 24.04, 3 vCPU, 4 GB, WebKitGTK 2.52.6, Rust 1.100.1, headless Xvfb):

- `cargo test --lib`: **68 passed**, 3 ignored — the same green suite as Windows, on Linux.
- The two Linux-only ignored tests, both passing for real: `detects_a_process_on_the_real_proc_file_system`
  (spawns a copy of `sleep` named `hl2_linux` and finds it in `/proc`) and `round_trips_the_registration`
  (register → `status()` → unregister through a real `xdg-mime`).
- `cargo build --release --features custom-protocol`: links against WebKitGTK. This is the first real compile
  of the `#[cfg(target_os = "linux")]` modules.
- GUI launch under Xvfb: window opens at 1360x860, the full UI renders, live GameBanana data loads
  (32.8K mods, category tree, CDN thumbnails — so the CSP is right on WebKitGTK too), and with no Steam present
  it degrades to "TF2 not found" instead of erroring.
- Scheme, from the real app run: `/root/.local/share/applications/modfortress-url-handler.desktop` written with
  the correct `Exec=%u` and `MimeType=x-scheme-handler/modfortress`, and
  `xdg-mime query default x-scheme-handler/modfortress` returns `modfortress-url-handler.desktop`.
- Pointed at a hand-built `tf/` tree: detection reports "Detected (override)", Installed lists the folders with
  their load-order prefixes, and **a real GameBanana install completed** — download, MD5 verify, zip extract,
  payload kind `vpk`, placed as `30_scout-fp-animation-overhaul/` with a full `manifest.json`, staging
  directory removed.
- One-click: a second `./modfortress "modfortress://Mod,671637,1918738"` exited 0 after forwarding, the first
  instance stayed the only process and showed the confirmation sheet with the right file preselected.
- A `.rar` upload was refused with the expected "RAR archives are not supported yet" message, i.e. the negative
  path behaves too.

One warning only the Linux build produced: `running_from_tasklist` is dead code there (Windows calls it). Now
`#[cfg_attr(not(windows), allow(dead_code))]`.

### 10.5 Still not verified

- **A real Steam-for-Linux install.** There was no Steam in the test container, so discovery ran against paths
  created by hand; `libraryfolders.vdf` parsing is unit tested but was never pointed at a real Valve install.
- **macOS.** `scheme::register` is a deliberate no-op: a URL scheme needs `CFBundleURLTypes` in the bundle
  plist, which is not declared. `steam_home_candidates` does include the macOS path.
- **Portable-only concerns**: WebKitGTK's NVIDIA DMA-BUF bug and the file-name-case issue below need a real
  desktop, not a headless container.

### 10.6 Known follow-up: file name case

Source resolves loose files by exact path on a case-sensitive filesystem, and Windows-authored mods routinely
mismatch `materials/` vs `Materials/`. On Linux such a mod installs cleanly and then looks inert. The fix is
lowercasing the payload at install time on Linux only (it rewrites the author's tree, so it needs to be an
option, and it needs care with any mixed-case filenames the game references literally). **Not implemented.**

### 10.7 Recommended next actions

1. Run the app against a real Linux install (Steam native **and** Flatpak) and confirm detection, install,
   launch and one-click end to end.
2. Then implement Linux lowercase path normalisation — without it a meaningful share of mods will look broken.
3. macOS is now the odd one out: it needs `CFBundleURLTypes` plus a bundle target before the same treatment
   applies.