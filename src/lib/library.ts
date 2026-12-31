import { useSyncExternalStore } from "react";

import { api } from "./api";
import type { ConflictGroup, InstalledEntry, InstalledUpdate } from "./types";

/** Everything installed, shared by every page so they never disagree. */
export interface Library {
  /** Null until the first scan finishes. */
  entries: InstalledEntry[] | null;
  conflicts: ConflictGroup[];
  updates: InstalledUpdate[];
  error: string | null;
  checking: boolean;
}

let state: Library = { entries: null, conflicts: [], updates: [], error: null, checking: false };
let scans = 0;
const listeners = new Set<() => void>();

function set(changes: Partial<Library>) {
  state = { ...state, ...changes };
  for (const listener of listeners) listener();
}

function text(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function refreshLibrary(): Promise<void> {
  const scan = ++scans;
  try {
    const entries = await api.scanCustom();
    // The scan refreshes the file index, so conflicts are read after it.
    const conflicts = await api.modConflicts();
    if (scan === scans) set({ entries, conflicts: conflicts.groups, error: null });
  } catch (err) {
    if (scan === scans) set({ entries: state.entries ?? [], error: text(err) });
  }
}

/** Ask GameBanana about newer uploads. `fresh` skips the hourly cache. */
export async function checkForUpdates(fresh: boolean): Promise<number> {
  set({ checking: true });
  try {
    const updates = await api.checkUpdates(fresh);
    set({ updates });
    return updates.length;
  } finally {
    set({ checking: false });
  }
}

export function useLibrary(): Library {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export function titleOf(entry: InstalledEntry): string {
  return entry.manifest?.modName ?? entry.name.replace(/^\d+_/, "").replace(/\.vpk$/i, "");
}

/** Its files are packed where TF2 never looks, so it does nothing in game. */
export function isNotLoading(entry: InstalledEntry): boolean {
  return entry.vpks.length > 0 && entry.activeVpks.length === 0;
}

/** Prefixes of different lengths sort wrongly: `100_` lands before `20_`. */
export function hasMixedOrder(entries: InstalledEntry[]): boolean {
  const widths = entries
    .filter((entry) => entry.enabled)
    .map((entry) => /^(\d+)_/.exec(entry.name)?.[1].length ?? 0)
    .filter((width) => width > 0);
  return new Set(widths).size > 1;
}

/** Updates are keyed by folder, which keeps its base name when it is renumbered. */
export function updateFor(library: Library, entry: InstalledEntry): InstalledUpdate | undefined {
  const base = entry.name.replace(/^\d+_/, "");
  return library.updates.find(
    (update) =>
      update.modId === entry.manifest?.modId && update.folderName.replace(/^\d+_/, "") === base,
  );
}

export interface Clash {
  other: InstalledEntry;
  files: string[];
  /** Whether this mod's copy is the one TF2 uses. */
  wins: boolean;
}

/** Overlaps from one mod's point of view, grouped by the mod it clashes with. */
export function clashesFor(library: Library, entry: InstalledEntry): Clash[] {
  const enabled = (library.entries ?? []).filter((item) => item.enabled);
  const own = enabled.findIndex((item) => item.path === entry.path);
  return enabled.flatMap((other, index) => {
    if (own === -1 || index === own) return [];
    const files = library.conflicts
      .filter((group) => group.mods.includes(entry.path) && group.mods.includes(other.path))
      .map((group) => group.file);
    return files.length > 0 ? [{ other, files, wins: own < index }] : [];
  });
}
