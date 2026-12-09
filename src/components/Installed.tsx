import { useCallback, useEffect, useState } from "react";
import type { HTMLAttributes } from "react";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes, relativeTime } from "../lib/format";
import { startModUpdate } from "../lib/installs";
import type { ConflictReport, InstalledEntry, InstalledUpdate, Tf2State } from "../lib/types";
import { revealShortLabel } from "../lib/platform";
import { Badge, EmptyState, ErrorBanner, Spinner } from "./ui";
import { ChevronIcon, DownloadIcon, ExternalIcon, FolderIcon, GripIcon, RefreshIcon, TrashIcon } from "./icons";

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
  update,
  onUpdate,
  dragHandlers,
  dragging,
  dragOver,
}: {
  entry: InstalledEntry;
  busy: boolean;
  confirming: boolean;
  onToggle: () => void;
  onUninstall: () => void;
  onReveal: () => void;
  update?: InstalledUpdate | null;
  onUpdate?: () => void;
  dragHandlers?: HTMLAttributes<HTMLLIElement>;
  dragging?: boolean;
  dragOver?: boolean;
}) {
  const manifest = entry.manifest;
  const title = manifest?.modName ?? entry.name;

  return (
    <li
      {...(dragHandlers ?? {})}
      className={cn(
        "flex items-center gap-3 px-4 py-3 transition",
        !entry.enabled && "opacity-70",
        dragging && "opacity-40",
        dragOver && "bg-ember-500/10 ring-1 ring-inset ring-ember-500/30",
      )}
    >
      {dragHandlers ? (
        <span
          className="cursor-grab text-zinc-600 transition hover:text-zinc-300 active:cursor-grabbing"
          title="Drag to change load order"
        >
          <GripIcon className="h-4 w-4" />
        </span>
      ) : (
        <span className="w-4" />
      )}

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
          {update && (
            <Badge tone="accent" className="shrink-0">
              update
            </Badge>
          )}          {!entry.enabled && <Badge tone="warn">disabled</Badge>}
          {entry.conflictCount > 0 && (
            <Badge tone="warn">
              {entry.conflictCount} overlap{entry.conflictCount === 1 ? "" : "s"}
            </Badge>
          )}
        </div>
        <p className="mt-0.5 truncate text-[11px] text-zinc-500">
          {manifest ? (
            <span className="font-mono text-[10.5px]">{entry.name}</span>
          ) : entry.kind === "vpk" ? (
            "VPK archive"
          ) : (
            "Folder"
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
        {update && onUpdate && (
          <button
            type="button"
            title={
              update.update.reason === "missing_file"
                ? `Replaced on GameBanana by ${update.update.fileName}`
                : "Re-uploaded on GameBanana"
            }
            disabled={busy}
            onClick={onUpdate}
            className="flex h-7 items-center gap-1 rounded-md border border-ember-500/40 px-2 text-[10.5px] font-semibold text-ember-300 transition hover:bg-ember-500/15 disabled:opacity-40"
          >
            <DownloadIcon className="h-3 w-3" />
            Update
          </button>
        )}
        {manifest?.profileUrl && (          <button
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
          title={revealShortLabel}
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
  const [conflicts, setConflicts] = useState<ConflictReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [confirmPath, setConfirmPath] = useState<string | null>(null);
  const [showConflicts, setShowConflicts] = useState(false);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [updates, setUpdates] = useState<Record<string, InstalledUpdate>>({});
  const [checking, setChecking] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const scanned = await api.scanCustom();
      setEntries(scanned);
      // The scan refreshes the file index, so conflicts are read afterwards.
      setConflicts(await api.modConflicts());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  // Update checks hit the network, so they run beside the scan and never block
  // the list: a failure just leaves the previous state alone.
  const checkForUpdates = useCallback(async () => {
    setChecking(true);
    try {
      const found = await api.checkUpdates();
      setUpdates(Object.fromEntries(found.map((item) => [item.path, item])));
    } catch {
      /* offline or rate-limited — keep what we knew */
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void checkForUpdates();
  }, [load, checkForUpdates, refreshToken]);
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

  const applyUpdate = async (entry: InstalledEntry, target: InstalledUpdate) => {
    setBusyPath(entry.path);
    try {
      await startModUpdate(target.modName, entry.path, target.update.fileId);
      await load();
      await checkForUpdates();
    } finally {
      setBusyPath(null);
    }
  };

  const updateCount = Object.keys(updates).length;

  const move = async (from: number, to: number) => {
    if (from === to) return;
    const list = [...enabled];
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    setBusyPath("__reorder__");
    try {
      await api.setModOrder(list.map((entry) => entry.path));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPath(null);
    }
  };

  const labelFor = (path: string): string => {
    const entry = entries?.find((item) => item.path === path);
    return entry?.manifest?.modName ?? entry?.name ?? path;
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
            onClick={() => void checkForUpdates()}
            disabled={checking}
            title="Ask GameBanana whether any installed file changed"
            className="flex items-center gap-1.5 rounded-lg border border-white/8 bg-ink-850 px-3 py-1.5 text-[12px] font-medium text-zinc-300 transition hover:border-white/15 hover:text-zinc-100 disabled:opacity-50"
          >
            <DownloadIcon className={cn("h-4 w-4", checking && "animate-pulse")} />
            {updateCount > 0
              ? `${updateCount} update${updateCount === 1 ? "" : "s"}`
              : "Check updates"}
          </button>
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

        {conflicts && conflicts.totalFiles > 0 && (
          <div className="mb-4 overflow-hidden rounded-xl border border-amber-500/25 bg-amber-500/[0.06]">
            <button
              type="button"
              onClick={() => setShowConflicts((value) => !value)}
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left"
            >
              <Badge tone="warn">
                {conflicts.totalFiles} overlapping file{conflicts.totalFiles === 1 ? "" : "s"}
              </Badge>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-amber-200/80">
                tf/custom mounts alphabetically — earlier folders win the file.
              </span>
              <ChevronIcon
                className={cn(
                  "h-3.5 w-3.5 shrink-0 text-amber-300/70 transition-transform",
                  showConflicts && "rotate-90",
                )}
              />
            </button>
            {showConflicts && (
              <div className="max-h-72 overflow-y-auto border-t border-amber-500/20 px-4 py-1.5">
                {conflicts.groups.map((group) => (
                  <div key={group.file} className="border-b border-white/5 py-1.5 last:border-0">
                    <p className="break-all font-mono text-[10.5px] text-zinc-300">{group.file}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {group.mods.map((path) => (
                        <span
                          key={path}
                          title={path}
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px]",
                            path === group.winner
                              ? "bg-ember-500/15 text-ember-300"
                              : "bg-white/5 text-zinc-400",
                          )}
                        >
                          {labelFor(path)}
                          {path === group.winner ? " · wins" : ""}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {enabled.length > 0 && (
          <div className="mb-4">
            <div className="flex items-baseline gap-2 px-1 pb-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                Enabled ({enabled.length})
              </p>
              <p className="text-[10.5px] text-zinc-600">drag to change load order</p>
            </div>
            <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/5 bg-ink-850/60">
              {enabled.map((entry, index) => (
                <EntryRow
                  key={entry.path}
                  entry={entry}
                  busy={busyPath !== null}
                  confirming={confirmPath === entry.path}
                  onToggle={() => void toggle(entry)}
                  onUninstall={() => void uninstall(entry)}
                  onReveal={() => void openPath(entry.path).catch(() => undefined)}
                  update={updates[entry.path] ?? null}
                  onUpdate={() => {
                    const target = updates[entry.path];
                    if (target) void applyUpdate(entry, target);
                  }}                  dragging={draggingIndex === index}
                  dragOver={overIndex === index && draggingIndex !== index}
                  dragHandlers={{
                    draggable: true,
                    onDragStart: (event) => {
                      event.dataTransfer.effectAllowed = "move";
                      setDraggingIndex(index);
                    },
                    onDragOver: (event) => {
                      event.preventDefault();
                      if (overIndex !== index) setOverIndex(index);
                    },
                    onDragLeave: () => {
                      setOverIndex((current) => (current === index ? null : current));
                    },
                    onDrop: (event) => {
                      event.preventDefault();
                      const from = draggingIndex;
                      setDraggingIndex(null);
                      setOverIndex(null);
                      if (from !== null) void move(from, index);
                    },
                    onDragEnd: () => {
                      setDraggingIndex(null);
                      setOverIndex(null);
                    },
                  }}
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
                  busy={busyPath !== null}
                  confirming={confirmPath === entry.path}
                  onToggle={() => void toggle(entry)}
                  onUninstall={() => void uninstall(entry)}
                  onReveal={() => void openPath(entry.path).catch(() => undefined)}
                  update={updates[entry.path] ?? null}
                  onUpdate={() => {
                    const target = updates[entry.path];
                    if (target) void applyUpdate(entry, target);
                  }}                />
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
