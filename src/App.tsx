import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";

import { api } from "./lib/api";
import { dismissDeepLink, initDeepLinks, useDeepLinks } from "./lib/deeplinks";
import { plural } from "./lib/format";
import { reportImportError, startLocalImport } from "./lib/installs";
import { checkForUpdates, refreshLibrary } from "./lib/library";
import { complain, say } from "./lib/toast";
import type { AppStatus, BrowsePreset, Settings, VanillaRestoreReport, VanillaStatus } from "./lib/types";
import Backpack from "./components/Backpack";
import Browse from "./components/Browse";
import ConfigView from "./components/ConfigView";
import DeepLinkSheet from "./components/DeepLinkSheet";
import DropOverlay from "./components/DropOverlay";
import InstallTray from "./components/InstallTray";
import Loadout from "./components/Loadout";
import Profiles from "./components/Profiles";
import SettingsView from "./components/SettingsView";
import Sidebar, { type Route } from "./components/Sidebar";
import { Button, Loading, Notice } from "./components/ui";

/** Extensions the install pipeline can unpack. */
const DROP_EXTENSIONS = /\.(zip|7z|vpk)$/i;

export default function App() {
  const [route, setRoute] = useState<Route>("backpack");
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  // Browse stays mounted once opened, so leaving it keeps the search and scroll.
  const [browseOpened, setBrowseOpened] = useState(false);
  const [browsePreset, setBrowsePreset] = useState<BrowsePreset | null>(null);
  const [vanilla, setVanilla] = useState<VanillaStatus | null>(null);
  const [launching, setLaunching] = useState(false);
  const [dropping, setDropping] = useState(false);
  const deepLinks = useDeepLinks();

  const boot = useCallback(async () => {
    setBootError(null);
    try {
      const [statusValue, settingsValue] = await Promise.all([api.appStatus(), api.getSettings()]);
      setStatus(statusValue);
      setSettings(settingsValue);
      await refreshLibrary();
      // Offline is fine: the manual check in the Backpack reports failures.
      if (statusValue.tf2.tf2Path) void checkForUpdates(false).catch(() => undefined);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  const refreshVanilla = useCallback(async () => {
    try {
      setVanilla(await api.vanillaStatus());
    } catch {
      /* status is best-effort */
    }
  }, []);

  useEffect(() => {
    void refreshVanilla();
  }, [refreshVanilla]);

  // While mods are set aside, keep the banner's wording true to what TF2 is doing.
  const vanillaActive = vanilla?.active ?? false;
  useEffect(() => {
    if (!vanillaActive) return;
    const timer = window.setInterval(() => void refreshVanilla(), 5000);
    return () => window.clearInterval(timer);
  }, [vanillaActive, refreshVanilla]);

  // Mods changed by hand in the file manager show up when the user comes back.
  useEffect(() => {
    const onFocus = () => void refreshLibrary();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void listen<VanillaRestoreReport>("vanilla-restored", ({ payload }) => {
      if (payload.error) complain(payload.error);
      else if (payload.restored > 0) say(`${plural(payload.restored, "mod")} put back.`);
      void refreshVanilla();
      void refreshLibrary();
    }).then((unlisten) => {
      if (cancelled) unlisten();
      else stop = unlisten;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [refreshVanilla]);

  // One-click links queued by the backend, including ones that arrived before
  // this window existed.
  useEffect(() => {
    let dispose: (() => void) | undefined;
    void initDeepLinks().then((stop) => {
      dispose = stop;
    });
    return () => dispose?.();
  }, []);

  // Archives dropped onto the window go through the same install pipeline.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setDropping(true);
          return;
        }
        setDropping(false);
        if (payload.type === "leave") return;
        for (const path of payload.paths) {
          const name = path.split(/[\\/]/).pop() ?? path;
          if (DROP_EXTENSIONS.test(name)) {
            void startLocalImport(name, path);
          } else {
            reportImportError(
              name,
              name.toLowerCase().endsWith(".rar")
                ? "ModFortress can't open .rar files. Extract it, then drop the .vpk or a .zip of the folder."
                : "Only .zip, .7z and .vpk files can be installed.",
            );
          }
        }
      })
      .then((unlisten) => {
        if (cancelled) unlisten();
        else stop = unlisten;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  const launch = useCallback(
    async (asVanilla: boolean) => {
      setLaunching(true);
      try {
        await api.launchGame(asVanilla);
        if (!asVanilla) say("Starting TF2 through Steam.");
      } catch (err) {
        complain(err);
      } finally {
        await refreshVanilla();
        if (asVanilla) await refreshLibrary();
        setLaunching(false);
      }
    },
    [refreshVanilla],
  );

  const restoreVanilla = useCallback(async () => {
    setLaunching(true);
    try {
      const count = await api.restoreVanilla();
      say(`${plural(count, "mod")} put back.`);
    } catch (err) {
      complain(err);
    } finally {
      await refreshVanilla();
      await refreshLibrary();
      setLaunching(false);
    }
  }, [refreshVanilla]);

  const navigate = useCallback((next: Route) => {
    if (next === "browse") setBrowseOpened(true);
    setRoute(next);
  }, []);

  const browseClass = useCallback(
    (categoryId: number, label: string) => {
      setBrowsePreset({ section: "Mod", categoryId, label, nonce: Date.now() });
      navigate("browse");
    },
    [navigate],
  );

  if (bootError) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="w-full max-w-lg space-y-3">
          <p className="font-display text-[20px]">ModFortress could not start</p>
          <Notice tone="bad" action={<Button onClick={() => void boot()}>Try again</Button>}>
            {bootError}
          </Notice>
        </div>
      </div>
    );
  }

  if (!status || !settings) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loading>Starting ModFortress…</Loading>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      <Sidebar
        route={route}
        onNavigate={navigate}
        tf2={status.tf2}
        version={status.version}
        onLaunch={launch}
        launching={launching}
        vanillaActive={vanillaActive}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {vanilla?.active && (
          <div className="shrink-0 px-6 pt-4">
            <Notice
              tone="warn"
              action={
                <Button busy={launching} disabled={vanilla.gameRunning} onClick={() => void restoreVanilla()}>
                  Put them back now
                </Button>
              }
            >
              <p className="font-semibold">Your {plural(vanilla.count, "mod")} are set aside.</p>
              <p className="text-[13px] text-muted">
                {vanilla.gameRunning ? "They come back when you quit TF2." : "Waiting for TF2 to start."}
              </p>
            </Notice>
          </div>
        )}

        <main className="min-h-0 flex-1 overflow-hidden">
          {browseOpened && (
            <div className="h-full" hidden={route !== "browse"}>
              <Browse
                settings={settings}
                preset={browsePreset}
                visible={route === "browse"}
                canInstall={Boolean(status.tf2.tf2Path)}
                onShowInstalled={() => navigate("backpack")}
              />
            </div>
          )}
          {route === "backpack" && (
            <Backpack
              tf2={status.tf2}
              onOpenSettings={() => navigate("settings")}
              onBrowse={() => navigate("browse")}
            />
          )}
          {route === "loadout" && <Loadout onBrowseClass={browseClass} />}
          {route === "config" && <ConfigView tf2Ready={Boolean(status.tf2.tf2Path)} />}
          {route === "profiles" && <Profiles />}
          {route === "settings" && (
            <SettingsView
              status={status}
              settings={settings}
              onSaved={(next) => {
                setSettings(next);
                void boot();
              }}
            />
          )}
        </main>
      </div>

      <InstallTray />
      <DropOverlay active={dropping} />
      {deepLinks[0] && (
        <DeepLinkSheet key={deepLinks[0].raw} link={deepLinks[0]} onDismiss={() => dismissDeepLink(0)} />
      )}
    </div>
  );
}
