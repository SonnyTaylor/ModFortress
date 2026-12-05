import { useCallback, useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes } from "../lib/format";
import { startMastercomfigInstall } from "../lib/installs";
import type { MastercomfigAddon, MastercomfigCatalog } from "../lib/types";
import { ExternalIcon, RefreshIcon } from "./icons";
import { Badge, ErrorBanner, Spinner } from "./ui";

function shortDate(iso: string | null): string {
  if (!iso) return "unknown";
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? "unknown"
    : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export default function ConfigView({ tf2Ready }: { tf2Ready: boolean }) {
  const [catalog, setCatalog] = useState<MastercomfigCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState("high");
  const [addons, setAddons] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const value = await api.mastercomfigCatalog(refresh);
      setCatalog(value);
      const installed = value.installed;
      if (installed?.preset) setPreset(installed.preset);
      setAddons(installed?.addons ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const installed = catalog?.installed ?? null;
  const updateAvailable = Boolean(
    installed?.version && catalog && installed.version !== catalog.release.tag,
  );

  const toggleAddon = (addon: MastercomfigAddon) => {
    setAddons((current) => {
      if (current.includes(addon.id)) return current.filter((id) => id !== addon.id);
      // Base Overrides variants all replace the same root files.
      const withoutSiblings = addon.exclusiveGroup
        ? current.filter(
            (id) =>
              !catalog?.addons.some(
                (other) => other.id === id && other.exclusiveGroup === addon.exclusiveGroup,
              ),
          )
        : current;
      return [...withoutSiblings, addon.id];
    });
  };

  async function install() {
    if (!catalog) return;
    setBusy(true);
    try {
      const chosen = catalog.presets.find((entry) => entry.id === preset);
      await startMastercomfigInstall(
        `mastercomfig ${chosen?.name ?? preset}`,
        preset,
        addons,
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (loading && !catalog) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-zinc-500">
        <Spinner /> Loading mastercomfig releases…
      </div>
    );
  }

  if (error && !catalog) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <ErrorBanner message={error} onRetry={() => void load()} />
      </div>
    );
  }

  if (!catalog) return null;

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="flex items-start gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-[15px] tracking-[0.12em] text-cream">MASTERCOMFIG</h1>
            <p className="mt-1 text-[12px] text-zinc-500">
              Release{" "}
              <span className="text-zinc-300">{catalog.release.tag}</span> · published{" "}
              {shortDate(catalog.release.published)}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load(true)}
              disabled={loading}
              className="flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1.5 text-[11.5px] text-zinc-300 transition hover:bg-white/5 disabled:opacity-50"
            >
              <RefreshIcon className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void openUrl(catalog.release.url).catch(() => undefined)}
              className="rounded-md p-1.5 text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200"
              aria-label="Open the release on GitHub"
              title="View release notes on GitHub"
            >
              <ExternalIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {installed && (
          <div className="rounded-xl border border-white/8 bg-ink-850 p-4">
            <div className="flex items-center gap-2">
              <p className="text-[12.5px] font-semibold text-zinc-100">Installed</p>
              <Badge tone={updateAvailable ? "warn" : "good"}>
                {updateAvailable
                  ? `update available: ${catalog.release.tag}`
                  : `${installed.version ?? "unknown version"} — up to date`}
              </Badge>
              <span className="ml-auto truncate text-[10.5px] text-zinc-600" title={installed.path}>
                {installed.folder}
              </span>
            </div>
            <p className="mt-1.5 text-[11.5px] text-zinc-500">
              Preset <span className="text-zinc-300">{installed.preset ?? "unknown"}</span>
              {installed.addons.length > 0 && (
                <> · addons {installed.addons.join(", ")}</>
              )}
            </p>
          </div>
        )}

        {!tf2Ready && (
          <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-200">
            Team Fortress 2 was not found — set the game folder in Settings before installing.
          </p>
        )}

        <section>
          <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            Preset
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {catalog.presets.map((entry) => {
              const active = entry.id === preset;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setPreset(entry.id)}
                  className={cn(
                    "rounded-xl border p-3 text-left transition",
                    active
                      ? "border-ember-500/40 bg-ember-500/10"
                      : "border-white/8 bg-ink-850 hover:border-white/15 hover:bg-ink-800",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "h-3 w-3 shrink-0 rounded-full border",
                        active ? "border-ember-400 bg-ember-500" : "border-white/25",
                      )}
                      aria-hidden="true"
                    />
                    <p className="text-[12.5px] font-semibold text-zinc-100">{entry.name}</p>
                    {installed?.preset === entry.id && (
                      <Badge tone="neutral" className="ml-auto">
                        installed
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{entry.blurb}</p>
                </button>
              );
            })}
          </div>
        </section>

        <section>
          <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            Addons
          </h2>
          <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/8 bg-ink-850">
            {catalog.addons.map((addon) => {
              const active = addons.includes(addon.id);
              return (
                <li key={addon.id}>
                  <button
                    type="button"
                    onClick={() => toggleAddon(addon)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-white/5"
                  >
                    <span
                      className={cn(
                        "flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold",
                        active
                          ? "border-ember-400 bg-ember-500 text-white"
                          : "border-white/25 text-transparent",
                      )}
                      aria-hidden="true"
                    >
                      ✓
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] text-zinc-100">{addon.name}</span>
                      <span className="mt-0.5 block truncate text-[10.5px] text-zinc-500">
                        {addon.asset}
                        {addon.exclusiveGroup ? " · pick one" : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10.5px] text-zinc-600">
                      {formatBytes(addon.size)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="flex items-center gap-3 pb-2">
          <p className="min-w-0 flex-1 truncate text-[11px] text-zinc-600">
            Configs land in tf/custom; preset and addons are written to cfg/overrides.
          </p>
          <button
            type="button"
            onClick={() => void install()}
            disabled={busy || !tf2Ready}
            className="rounded-md bg-ember-500 px-4 py-1.5 text-[12px] font-semibold text-white transition hover:bg-ember-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy
              ? "Installing…"
              : updateAvailable
                ? `Update to ${catalog.release.tag}`
                : installed
                  ? "Reinstall"
                  : "Install"}
          </button>
        </div>
      </div>
    </div>
  );
}
