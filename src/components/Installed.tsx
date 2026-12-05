import { useCallback, useEffect, useState } from "react";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes, relativeTime } from "../lib/format";
import type { InstalledEntry, Tf2State } from "../lib/types";
import { Badge, EmptyState, ErrorBanner, Spinner } from "./ui";
import { ExternalIcon, FolderIcon, RefreshIcon, TrashIcon } from "./icons";

function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={checked ? "Disable (moves it out of tf/custom)" : "Enable (moves it back into tf/custom)"}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        "relative h-5 w-9 shrink-0 rounded-full transition disabled:opacity-50",
        checked ? "bg-ember-500" : "bg-white/15",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 h-4 w-4 rounded-full transition",
          checked ? "left-[18px] bg-ink-950" : "left-0.5 bg-zinc-300",
        )}
      />
    </button>
  );
}

function EntryRow({
  entry,
  busy,
  confirming,
  onToggle,
  onUninstall,
  onReveal,
}: {
  entry: InstalledEntry;
  busy: boolean;
  confirming: boolean;
  onToggle: () => void;
  onUninstall: () => void;
  onReveal: () => void;
}) {
  const manifest = entry.manifest;
  const title = manifest?.modName ?? entry.name;

  return (
    <li className={cn("flex items-center gap-3 px-4 py-3", !entry.enabled && "opacity-70")}>
      {manifest?.thumbnail ? (
        <img
          src={manifest.thumbnail}
          alt=""
          loading="lazy"
          className="h-11 w-16 shrink-0 rounded-md object-cover ring-1 ring-black/40"
        />
      ) : (
        <div
          className={cn(
            "flex h-11 w-16 shrink-0 items-center justify-center rounded-md",
            entry.kind === "vpk" ? "bg-sky-500/10 text-sky-300" : "bg-ember-500/10 text-ember-400",
          )}
        >
          {entry.kind === "vpk" ? (
            <span className="text-[10px] font-bold tracking-wide">VPK</span>
          ) : (
            <FolderIcon className="h-5 w-5" />
          )}
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-[13px] font-medium text-zinc-100" title={title}>
            {title}
          </p>
          {manifest && <Badge tone="accent">managed</Badge>}
          {!entry.enabled && <Badge tone="warn">disabled</Badge>}
        </div>
        <p className="mt-0.5 truncate text-[11px] text-zinc-500">
          {manifest ? (
            <span className="font-mono text-[10.5px]">{entry.name}</span>
          ) : (
            entry.kind === "vpk" ? "VPK archive" : "Folder"
          )}
          {" · "}
          {formatBytes(entry.sizeBytes)} · {relativeTime(entry.modified)}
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

      <div className="flex shrink-0 items-center gap-1.5 text-zinc-500">
        {manifest?.profileUrl && (
          <button
            type="button"
            title="Open on GameBanana"
            onClick={() => void openUrl(manifest.profileUrl ?? "").catch(() => undefined)}
            className="flex h-7 w-7 items-center justify-center rounded-md transition hover:bg-white/5 hover:text-zinc-200"
          >
            <ExternalIcon className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          title="Reveal"
          onClick={onReveal}
          className="flex h-7 w-7 items-center justify-center rounded-md transition hover:bg-white/5 hover:text-zinc-200"
        >
          <FolderIcon className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title={confirming ? "Click again to delete" : "Uninstall"}
          disabled={busy}
          onClick={onUninstall}
          className={cn(
            "flex h-7 items-center justify-center gap-1 rounded-md px-2 transition disabled:opacity-50",
            confirming
              ? "bg-red-500/20 text-red-300 ring-1 ring-inset ring-red-500/40"
              : "hover:bg-white/5 hover:text-red-300",
          )}
        >
          {busy ? <Spinner className="h-3.5 w-3.5" /> : <TrashIcon className="h-3.5 w-3.5" />}
          {confirming && <span className="text-[10.5px] font-medium">Delete?</span>}
        </button>
        <Toggle
          checked={entry.enabled}
          onChange={onToggle}
          disabled={busy}
          label={entry.enabled ? `Disable ${title}` : `Enable ${title}`}
        />
      </div>
    </li>
  );
}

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
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [confirmPath, setConfirmPath] = useState<string | null>(null);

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

  // "Delete?" only stays armed for a few seconds.
  useEffect(() => {
    if (!confirmPath) return;
    const timer = window.setTimeout(() => setConfirmPath(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmPath]);

  const toggle = async (entry: InstalledEntry) => {
    setBusyPath(entry.path);
    setConfirmPath(null);
    try {
      await api.setModEnabled(entry.path, !entry.enabled);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPath(null);
    }
  };

  const uninstall = async (entry: InstalledEntry) => {
    if (confirmPath !== entry.path) {
      setConfirmPath(entry.path);
      return;
    }
    setBusyPath(entry.path);
    setConfirmPath(null);
    try {
      await api.uninstallMod(entry.path);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPath(null);
    }
  };

  const enabled = entries?.filter((entry) => entry.enabled) ?? [];
  const disabled = entries?.filter((entry) => !entry.enabled) ?? [];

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
            onClick={() => void openPath(tf2.customPath ?? "").catch(() => undefined)}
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
        {error && (
          <div className="mb-3">
            <ErrorBanner message={error} onRetry={() => void load()} onDismiss={() => setError(null)} />
          </div>
        )}

        {!tf2.tf2Path && (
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

        {tf2.tf2Path && loading && entries === null && (
          <div className="flex h-40 items-center justify-center gap-2 text-sm text-zinc-500">
            <Spinner /> Scanning tf/custom…
          </div>
        )}

        {tf2.tf2Path && entries && entries.length === 0 && (
          <EmptyState
            title="tf/custom is empty"
            message="Nothing is installed yet. Open a mod in Browse and hit Install."
          />
        )}

        {enabled.length > 0 && (
          <div className="mb-4">
            <p className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
              Enabled ({enabled.length})
            </p>
            <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/5 bg-ink-850/60">
              {enabled.map((entry) => (
                <EntryRow
                  key={entry.path}
                  entry={entry}
                  busy={busyPath === entry.path}
                  confirming={confirmPath === entry.path}
                  onToggle={() => void toggle(entry)}
                  onUninstall={() => void uninstall(entry)}
                  onReveal={() => void openPath(entry.path).catch(() => undefined)}
                />
              ))}
            </ul>
          </div>
        )}

        {disabled.length > 0 && (
          <div>
            <p className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
              Disabled ({disabled.length})
            </p>
            <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/5 bg-ink-850/40">
              {disabled.map((entry) => (
                <EntryRow
                  key={entry.path}
                  entry={entry}
                  busy={busyPath === entry.path}
                  confirming={confirmPath === entry.path}
                  onToggle={() => void toggle(entry)}
                  onUninstall={() => void uninstall(entry)}
                  onReveal={() => void openPath(entry.path).catch(() => undefined)}
                />
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
