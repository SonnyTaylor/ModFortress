import { cn, formatBytes, relativeTime } from "../lib/format";
import type { InstalledEntry, Tf2State } from "../lib/types";
import { Badge, EmptyState, ErrorBanner, Spinner } from "./ui";
import { FolderIcon, RefreshIcon } from "./icons";
import { api } from "../lib/api";
import { openPath } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useState } from "react";

export default function Installed({
  tf2,
  refreshToken,
  onOpenSettings,
}: {
  tf2: Tf2State;
  refreshToken: number;
  onOpenSettings: () => void;
}) {
  const [entries, setEntries] = useState<InstalledEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setEntries(await api.scanCustom());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const openCustomFolder = async () => {
    if (!tf2.customPath) return;
    try {
      await openPath(tf2.customPath);
    } catch {
      /* the folder may not exist yet */
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-white/5 px-5 py-4">
        <div>
          <h1 className="font-display text-[17px] tracking-[0.06em] text-cream">INSTALLED IN TF/CUSTOM</h1>
          <p className="mt-0.5 text-[12px] text-zinc-500">
            {tf2.customPath ?? "TF2 install not configured"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void openCustomFolder()}
            disabled={!tf2.customPath}
            className="flex items-center gap-1.5 rounded-lg border border-white/8 bg-ink-850 px-3 py-1.5 text-[12px] font-medium text-zinc-300 transition hover:border-white/15 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FolderIcon className="h-4 w-4" />
            Open folder
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/8 bg-ink-850 text-zinc-400 transition hover:border-white/15 hover:text-zinc-100"
            title="Rescan"
          >
            <RefreshIcon className={cn("h-4 w-4", loading && "animate-spin")} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {error && <ErrorBanner message={error} onRetry={() => void load()} />}

        {!error && !tf2.tf2Path && (
          <EmptyState
            title="Team Fortress 2 was not found"
            message="ModFortress installs mods into tf/custom, so it needs to know where the game lives."
            action={
              <button
                type="button"
                onClick={onOpenSettings}
                className="rounded-lg bg-ember-500 px-3 py-1.5 text-[12px] font-semibold text-ink-950 hover:bg-ember-400"
              >
                Set the game path
              </button>
            }
          />
        )}

        {!error && tf2.tf2Path && loading && entries === null && (
          <div className="flex h-40 items-center justify-center gap-2 text-sm text-zinc-500">
            <Spinner /> Scanning tf/custom…
          </div>
        )}

        {!error && tf2.tf2Path && entries && entries.length === 0 && (
          <EmptyState
            title="tf/custom is empty"
            message="Nothing is installed yet. Browse GameBanana and install your first mod."
          />
        )}

        {entries && entries.length > 0 && (
          <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/5 bg-ink-850/60">
            {entries.map((entry) => (
              <li key={entry.path} className="flex items-center gap-3 px-4 py-3">
                <div
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                    entry.kind === "vpk" ? "bg-sky-500/10 text-sky-300" : "bg-ember-500/10 text-ember-400",
                  )}
                >
                  {entry.kind === "vpk" ? (
                    <span className="text-[10px] font-bold tracking-wide">VPK</span>
                  ) : (
                    <FolderIcon className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-[13px] font-medium text-zinc-100">{entry.name}</p>
                    {entry.managed && <Badge tone="accent">managed</Badge>}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                    {entry.kind === "vpk" ? "VPK archive" : "Folder"} · {formatBytes(entry.sizeBytes)} ·{" "}
                    {relativeTime(entry.modified)}
                  </p>
                  {entry.classes.length > 0 && (
                    <div className="mt-1 flex items-center gap-0.5">
                      {entry.classes.map((classKey) => (
                        <img
                          key={classKey}
                          src={`/icons/${classKey}.png`}
                          alt={classKey}
                          title={classKey}
                          className="h-4 w-4 rounded-[3px] object-cover ring-1 ring-black/50"
                        />
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void openPath(entry.path).catch(() => undefined)}
                  className="rounded-md px-2 py-1 text-[11px] text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200"
                >
                  Reveal
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
