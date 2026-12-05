import { useCallback, useEffect, useState } from "react";

import { api } from "./lib/api";
import type { AppStatus, BrowsePreset, Settings, VanillaStatus } from "./lib/types";
import Browse from "./components/Browse";
import InstallTray from "./components/InstallTray";
import Installed from "./components/Installed";
import Locker from "./components/Locker";
import Profiles from "./components/Profiles";
import SettingsView from "./components/SettingsView";
import Sidebar, { type Route } from "./components/Sidebar";
import Topbar from "./components/Topbar";
import { ErrorBanner, Spinner } from "./components/ui";

export default function App() {
  const [route, setRoute] = useState<Route>("browse");
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // Locker (and future views) can hand Browse a category filter.
  const [browsePreset, setBrowsePreset] = useState<BrowsePreset | null>(null);
  const [vanilla, setVanilla] = useState<VanillaStatus | null>(null);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const boot = useCallback(async () => {
    setBootError(null);
    try {
      const [statusValue, settingsValue] = await Promise.all([api.appStatus(), api.getSettings()]);
      setStatus(statusValue);
      setSettings(settingsValue);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  // Debounce search input to protect the GameBanana rate budget (>= 500ms).
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 500);
    return () => window.clearTimeout(timer);
  }, [query]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setRefreshToken((token) => token + 1);
    api
      .detectTf2()
      .then((tf2) => setStatus((current) => (current ? { ...current, tf2 } : current)))
      .catch(() => undefined)
      .finally(() => window.setTimeout(() => setRefreshing(false), 500));
  }, []);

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

  const launch = useCallback(
    async (asVanilla: boolean) => {
      setLaunching(true);
      setLaunchError(null);
      try {
        await api.launchGame(asVanilla);
        await refreshVanilla();
        if (asVanilla) setRefreshToken((token) => token + 1);
      } catch (err) {
        setLaunchError(err instanceof Error ? err.message : String(err));
      } finally {
        setLaunching(false);
      }
    },
    [refreshVanilla],
  );

  const restoreVanilla = useCallback(async () => {
    setLaunching(true);
    setLaunchError(null);
    try {
      await api.restoreVanilla();
      await refreshVanilla();
      setRefreshToken((token) => token + 1);
      void boot();
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : String(err));
    } finally {
      setLaunching(false);
    }
  }, [refreshVanilla, boot]);

  const handleQuery = (value: string) => {
    setQuery(value);
    if (value.trim()) {
      setBrowsePreset(null);
      setRoute("browse");
    }
  };

  // Entering Browse from the sidebar should not re-apply the last Locker filter.
  const navigate = useCallback((next: Route) => {
    if (next === "browse") setBrowsePreset(null);
    setRoute(next);
  }, []);

  const handleSettingsSaved = (next: Settings) => {
    setSettings(next);
    void boot();
  };

  const browseClass = useCallback((categoryId: number, label: string) => {
    setQuery("");
    setDebouncedQuery("");
    setBrowsePreset({ section: "Mod", categoryId, label, nonce: Date.now() });
    setRoute("browse");
  }, []);

  if (bootError) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="w-full max-w-lg space-y-3">
          <p className="text-sm font-semibold text-zinc-200">ModFortress could not start</p>
          <ErrorBanner message={bootError} onRetry={() => void boot()} />
        </div>
      </div>
    );
  }

  if (!status || !settings) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <div className="team-stripe fixed inset-x-0 top-0 h-[3px]" />
        <img src="/icon.png" alt="" className="h-16 w-16 rounded-2xl ring-1 ring-white/10" />
        <p className="font-display text-[13px] tracking-[0.2em] text-cream">MODFORTRESS</p>
        <div className="flex items-center gap-2 text-sm text-zinc-500">
          <Spinner /> Starting ModFortress…
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="team-stripe h-[3px] shrink-0" />
      <div className="flex min-h-0 flex-1">
        <Sidebar
          route={route}
          onNavigate={navigate}
          tf2={status.tf2}
          version={status.version}
          onOpenSettings={() => setRoute("settings")}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar
            query={query}
            onQuery={handleQuery}
            onRefresh={refresh}
            refreshing={refreshing}
            tf2={status.tf2}
            searchHint="Search Team Fortress 2 mods, sounds, sprays and scripts…"
            onLaunch={launch}
            launching={launching}
          />

          {vanilla?.active && (
            <div className="flex shrink-0 items-center gap-3 border-b border-amber-500/25 bg-amber-500/10 px-5 py-2 text-[12px] text-amber-200">
              <span className="min-w-0 truncate">
                Vanilla launch: {vanilla.count} mod{vanilla.count === 1 ? "" : "s"} stashed. Restore them once TF2
                is closed.
              </span>
              <button
                type="button"
                onClick={() => void restoreVanilla()}
                disabled={launching}
                className="ml-auto shrink-0 rounded-md border border-amber-500/40 px-2 py-1 text-[11px] font-medium transition hover:bg-amber-500/15 disabled:opacity-50"
              >
                Restore mods
              </button>
            </div>
          )}

          {launchError && (
            <div className="flex shrink-0 items-center gap-3 border-b border-red-500/25 bg-red-500/10 px-5 py-2 text-[12px] text-red-200">
              <span className="min-w-0 truncate">{launchError}</span>
              <button
                type="button"
                onClick={() => setLaunchError(null)}
                className="ml-auto rounded px-1.5 text-[11px] text-red-200/70 hover:text-red-100"
              >
                Dismiss
              </button>
            </div>
          )}

          <main className="min-h-0 flex-1 overflow-hidden">
            {route === "browse" && (
              <Browse
                settings={settings}
                query={debouncedQuery}
                refreshToken={refreshToken}
                preset={browsePreset}
              />
            )}
            {route === "locker" && <Locker onBrowseClass={browseClass} />}
            {route === "installed" && (
              <Installed
                tf2={status.tf2}
                refreshToken={refreshToken}
                onOpenSettings={() => setRoute("settings")}
              />
            )}
            {route === "profiles" && <Profiles />}
            {route === "settings" && (
              <SettingsView status={status} settings={settings} onSaved={handleSettingsSaved} />
            )}
          </main>
        </div>
      </div>

      <InstallTray />
    </div>
  );
}
