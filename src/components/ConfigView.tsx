import { useCallback, useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn } from "../lib/format";
import { startMastercomfigInstall } from "../lib/installs";
import { complain } from "../lib/toast";
import type { MastercomfigAddon, MastercomfigCatalog } from "../lib/types";
import { Button, Loading, Notice, PageHeader } from "./ui";

export default function ConfigView({ tf2Ready }: { tf2Ready: boolean }) {
  const [catalog, setCatalog] = useState<MastercomfigCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState("high");
  const [addons, setAddons] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const value = await api.mastercomfigCatalog(false);
      setCatalog(value);
      if (value.installed?.preset) setPreset(value.installed.preset);
      setAddons(value.installed?.addons ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleAddon = (addon: MastercomfigAddon) =>
    setAddons((current) => {
      if (current.includes(addon.id)) return current.filter((id) => id !== addon.id);
      // Addons in one group replace the same files, so only one can be on.
      const rivals = new Set(
        catalog?.addons
          .filter((other) => addon.exclusiveGroup && other.exclusiveGroup === addon.exclusiveGroup)
          .map((other) => other.id),
      );
      return [...current.filter((id) => !rivals.has(id)), addon.id];
    });

  const install = async () => {
    const chosen = catalog?.presets.find((entry) => entry.id === preset);
    setBusy(true);
    if (await startMastercomfigInstall(`mastercomfig ${chosen?.name ?? preset}`, preset, addons)) await load();
    setBusy(false);
  };

  const installed = catalog?.installed ?? null;
  const outdated = Boolean(installed?.version && catalog && installed.version !== catalog.release.tag);
  const changed =
    installed != null &&
    (installed.preset !== preset || [...installed.addons].sort().join() !== [...addons].sort().join());

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Mastercomfig" summary="Trade graphics quality for frame rate with one ready-made config.">
        {catalog && (
          <Button onClick={() => void openUrl(catalog.release.url).catch(complain)}>What's new in {catalog.release.tag}</Button>
        )}
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        {!catalog && !error && <Loading>Finding the latest release…</Loading>}
        {error && (
          <Notice tone="bad" action={<Button onClick={() => void load()}>Try again</Button>}>
            {error}
          </Notice>
        )}

        {catalog && (
          <div className="max-w-[900px] space-y-7">
            <fieldset>
              <legend className="font-display mb-2.5 text-[18px]">Preset</legend>
              <div className="overflow-hidden rounded-[6px] bg-panel">
                {catalog.presets.map((entry) => (
                  <label
                    key={entry.id}
                    className={cn(
                      "flex cursor-pointer items-center gap-4 px-5 py-3 transition-colors",
                      entry.id === preset ? "bg-tan" : "hover:bg-slot",
                    )}
                  >
                    <input
                      type="radio"
                      name="preset"
                      checked={entry.id === preset}
                      onChange={() => setPreset(entry.id)}
                      className="h-4 w-4 shrink-0 accent-red"
                    />
                    <span className="w-24 shrink-0 text-[16px] font-bold">{entry.name}</span>
                    <span className={cn("min-w-0 flex-1", entry.id !== preset && "text-muted")}>{entry.blurb}</span>
                    {installed?.preset === entry.id && <span className="font-semibold text-unique">In use</span>}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className="font-display mb-2.5 text-[18px]">Add-ons</legend>
              <div className="grid grid-cols-2 gap-x-3 rounded-[6px] bg-panel p-2 xl:grid-cols-3">
                {catalog.addons.map((addon) => (
                  <label key={addon.id} className="flex cursor-pointer items-center gap-3 rounded-[5px] px-3 py-2 hover:bg-slot">
                    <input
                      type="checkbox"
                      checked={addons.includes(addon.id)}
                      onChange={() => toggleAddon(addon)}
                      className="h-4 w-4 shrink-0 accent-red"
                    />
                    <span className="min-w-0">
                      {addon.name}
                      {addon.exclusiveGroup && <span className="block text-[12.5px] text-muted">Only one override at a time</span>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        )}
      </div>

      {catalog && (
        <footer className="flex shrink-0 items-center gap-4 bg-panel px-6 py-3">
          <Button
            tone="primary"
            busy={busy}
            disabled={!tf2Ready || (installed != null && !outdated && !changed)}
            onClick={() => void install()}
          >
            {!installed ? "Install" : outdated ? "Update" : "Save changes"}
          </Button>
          <p className="min-w-0 flex-1 text-muted">
            {!tf2Ready
              ? "Choose your TF2 folder in Settings first."
              : !installed
                ? "Not installed."
                : outdated
                  ? `You have ${installed.version}. ${catalog.release.tag} is out.`
                  : `You have the latest version, ${installed.version}.`}
          </p>
        </footer>
      )}
    </div>
  );
}
