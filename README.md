# ModFortress

A mod manager for **Team Fortress 2**. Find mods on GameBanana, install them in one click, and decide which ones
load and in what order. Runs on Windows and Linux.

![The Backpack: installed mods in load order, with one selected](docs/screenshots/backpack.jpg)

> ModFortress is in development and has no packaged release yet. For now you [build it yourself](#build-it).

## What it does

- **Browse GameBanana** without leaving the app: mods, sounds, sprays and scripts, with search, categories and sorting.
- **Install in one click.** Downloads are checked against GameBanana's MD5, then unpacked into `tf/custom`. You can
  also drop a `.zip`, `.7z` or `.vpk` onto the window, or open a `modfortress://` link.
- **Backpack.** Every installed mod in the order TF2 loads it. Drag to reorder, switch mods on and off, and see which
  mods change the same files and which one wins.
- **Loadout.** The same mods grouped by class.
- **Mods that ship as VPKs work.** TF2 ignores a `.vpk` that sits inside a mod's folder, so ModFortress unpacks it.
  When a mod comes in several versions, you pick the one you want.
- **Profiles.** Save a set of mods and its order, then switch back to it later.
- **Mastercomfig.** Install a preset and add-ons, and change them whenever you like.
- **Update checks** for mods that came from GameBanana.
- **Play without mods.** Sets your mods aside, starts TF2, and puts them back when you quit.

| Loadout | Browse |
| --- | --- |
| ![Loadout page showing the Heavy](docs/screenshots/loadout.jpg) | ![Search results](docs/screenshots/browse.jpg) |
| **Mod details** | **Mastercomfig** |
| ![A mod's details and files](docs/screenshots/mod.jpg) | ![Mastercomfig presets and add-ons](docs/screenshots/mastercomfig.jpg) |

## Good to know

- Close TF2 before changing mods. The game reads `tf/custom` when it starts.
- Many servers, including Valve's, restrict custom files with `sv_pure`. A mod can be installed correctly and still
  not show there.
- `.rar` files are not supported yet. Extract them yourself, then drop in the `.vpk` or a `.zip` of the folder.
- If an archive holds several separate mods side by side, only the first is installed.
- On Linux, file names are case-sensitive and many mods are made on Windows. If a mod does nothing, check that its
  folders are lowercase (`materials`, not `Materials`).

## Build it

You need [Node](https://nodejs.org) 20 or newer, [pnpm](https://pnpm.io) and stable [Rust](https://rustup.rs). Windows
also needs WebView2, which Windows 11 includes. On Debian or Ubuntu, install these first:

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

Then:

```bash
pnpm install
pnpm tauri dev      # run it with live reload
pnpm tauri build    # make installers: MSI and NSIS on Windows, .deb and AppImage on Linux
```

If the window is blank or flickers on Linux with an NVIDIA card, run it with `WEBKIT_DISABLE_DMABUF_RENDERER=1`.

## Work on it

```bash
pnpm check                                                      # type check
cargo test --manifest-path src-tauri/Cargo.toml                 # backend tests
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored    # also hits GameBanana and GitHub, and registers the link handler
```

The interface is React and Tailwind in `src/`. Everything that touches the network or your files is Rust in
`src-tauri/src/`:

| File | Job |
| --- | --- |
| `commands.rs` | Everything the interface can ask for |
| `install.rs` | Downloading, unpacking, ordering and updating mods |
| `mount.rs` | Unpacking VPKs that sit inside mod folders |
| `vpk.rs` | Reading VPK files |
| `steam.rs` | Finding TF2 and scanning `tf/custom` |
| `vanilla.rs` | Playing without mods, and restoring them |
| `profiles.rs` | Saved sets of mods |
| `gamebanana.rs`, `mastercomfig.rs`, `updates.rs` | Online sources |

### Test without touching your game

Make a folder containing `tf/gameinfo.txt` and `tf/custom/`. Start the app with `MODFORTRESS_DATA_DIR` set to an empty
folder, so it keeps separate settings and leaves the link handler alone, then choose your test folder in Settings.
**Play** still starts the real game through Steam.

On Windows, `scripts/cdp.mjs` can drive the running app and take screenshots. Start the app with
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`, then run `node scripts/cdp.mjs shot out.png`.

Plans are in [docs/ROADMAP.md](docs/ROADMAP.md). Notes on the GameBanana API are in [handoff.md](handoff.md).

## Privacy

There is no telemetry. ModFortress talks to GameBanana and, for mastercomfig, GitHub.

## Licence

The code is [MIT](LICENSE). Team Fortress 2, its logo, class artwork and the TF2 Build font are not covered by that
licence and belong to their owners (see [NOTICE](NOTICE)). Mods belong to their authors.

ModFortress is an unofficial fan project, not affiliated with or endorsed by Valve or GameBanana.
