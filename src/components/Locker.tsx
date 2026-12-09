import { useCallback, useEffect, useMemo, useState } from "react";
import { openPath } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes, formatCount, relativeTime } from "../lib/format";
import { revealLabel } from "../lib/platform";
import type { CategoryNode, InstalledEntry } from "../lib/types";
import { Badge, EmptyState, ErrorBanner, Spinner } from "./ui";
import { ChevronIcon, FolderIcon } from "./icons";

interface ClassEntry {
  key: string;
  label: string;
  apiName: string;
  emblem: string;
  portrait: string | null;
}

const CLASSES: ClassEntry[] = [
  { key: "all", label: "All Class", apiName: "All Class", emblem: "tf2-logo", portrait: null },
  { key: "scout", label: "Scout", apiName: "The Scout", emblem: "scout", portrait: "scout" },
  { key: "soldier", label: "Soldier", apiName: "The Soldier", emblem: "soldier", portrait: "soldier" },
  { key: "pyro", label: "Pyro", apiName: "The Pyro", emblem: "pyro", portrait: "pyro" },
  { key: "demoman", label: "Demoman", apiName: "The Demoman", emblem: "demoman", portrait: "demoman" },
  { key: "heavy", label: "Heavy", apiName: "The Heavy", emblem: "heavy", portrait: "heavy" },
  { key: "engineer", label: "Engineer", apiName: "The Engineer", emblem: "engineer", portrait: "engineer" },
  { key: "medic", label: "Medic", apiName: "The Medic", emblem: "medic", portrait: "medic" },
  { key: "sniper", label: "Sniper", apiName: "The Sniper", emblem: "sniper", portrait: "sniper" },
  { key: "spy", label: "Spy", apiName: "The Spy", emblem: "spy", portrait: "spy" },
];

const FAVORITES_KEY = "modfortress.locker.favorites";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function readStoredFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

export default function Locker({
  onBrowseClass,
}: {
  onBrowseClass: (categoryId: number, label: string) => void;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<string[]>(() => readStoredFavorites());
  const [installed, setInstalled] = useState<InstalledEntry[] | null>(null);
  const [installedError, setInstalledError] = useState<string | null>(null);
  const [selectedInstalled, setSelectedInstalled] = useState<string | null>(null);
  const [tree, setTree] = useState<CategoryNode[] | null>(null);
  const [treeError, setTreeError] = useState<string | null>(null);

  const activeClass = CLASSES.find((entry) => entry.key === activeKey) ?? null;

  const skinsRoot = useMemo(
    () => tree?.find((node) => node.name.toLowerCase() === "skins") ?? null,
    [tree],
  );

  const categoryFor = useCallback(
    (className: ClassEntry) =>
      skinsRoot?.children.find(
        (node) => node.name.toLowerCase() === className.apiName.toLowerCase(),
      ) ?? null,
    [skinsRoot],
  );

  const availableCounts = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const node of skinsRoot?.children ?? []) {
      map.set(node.name.toLowerCase(), node.itemCount);
    }
    return map;
  }, [skinsRoot]);

  const installedForClass = useCallback(
    (key: string) =>
      (installed ?? []).filter((entry) =>
        key === "all" ? entry.classes.length === 0 : entry.classes.includes(key),
      ),
    [installed],
  );

  useEffect(() => {
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
  }, [favorites]);

  const loadInstalled = useCallback(async () => {
    setInstalledError(null);
    try {
      setInstalled(await api.scanCustom());
    } catch (err) {
      setInstalledError(errorMessage(err));
      setInstalled([]);
    }
  }, []);

  useEffect(() => {
    void loadInstalled();
  }, [loadInstalled]);

  useEffect(() => {
    let cancelled = false;
    api
      .categoryTree("Mod")
      .then((value) => {
        if (!cancelled) setTree(value);
      })
      .catch((err: unknown) => {
        if (!cancelled) setTreeError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleFavorite = (key: string) => {
    setFavorites((current) =>
      current.includes(key) ? current.filter((value) => value !== key) : [...current, key],
    );
  };

  const openClass = (key: string) => {
    setActiveKey(key);
    setSelectedInstalled(null);
  };

  const browseClass = (className: ClassEntry) => {
    const category = categoryFor(className);
    if (category) onBrowseClass(category.id, className.label);
  };

  // ---------------------------------------------------------------- classes --
  if (!activeClass) {
    const totalInstalled = (installed ?? []).length;
    const ordered = [...CLASSES].sort((a, b) => {
      const aFav = favorites.includes(a.key) ? 0 : 1;
      const bFav = favorites.includes(b.key) ? 0 : 1;
      return aFav - bFav;
    });

    return (
      <div className="h-full overflow-y-auto">
        <div className="flex items-baseline gap-3 border-b border-white/5 px-6 py-4">
          <h1 className="font-display text-[17px] tracking-[0.06em] text-cream">LOCKER</h1>
          <p className="text-[11.5px] text-zinc-500">
            {CLASSES.length} classes · {totalInstalled} {totalInstalled === 1 ? "mod" : "mods"} installed
          </p>
        </div>

        {installedError && (
          <div className="px-6 pt-4">
            <ErrorBanner message={installedError} onRetry={() => void loadInstalled()} />
          </div>
        )}

        <div className="grid gap-3 px-6 py-5 [grid-template-columns:repeat(auto-fill,minmax(190px,1fr))]">
          {ordered.map((entry) => {
            const count = installedForClass(entry.key).length;
            const available = availableCounts.get(entry.apiName.toLowerCase()) ?? null;
            const favorite = favorites.includes(entry.key);
            return (
              <div
                key={entry.key}
                role="button"
                tabIndex={0}
                onClick={() => openClass(entry.key)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") openClass(entry.key);
                }}
                className="group relative cursor-pointer overflow-hidden rounded-xl border border-white/5 bg-ink-850 transition hover:border-ember-500/40 hover:bg-ink-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-ember-500/40"
              >
                <div className="relative aspect-[4/5] w-full overflow-hidden bg-gradient-to-b from-ink-700 to-ink-950">
                  {entry.portrait ? (
                    <img
                      src={`/portraits/${entry.portrait}.jpg`}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover opacity-90 transition duration-300 group-hover:scale-[1.03] group-hover:opacity-100"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-gradient-to-b from-ember-500/15 to-ink-950">
                      <img src="/icons/tf2-logo.png" alt="" className="h-16 w-16 opacity-80" />
                    </div>
                  )}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-ink-950 via-ink-950/70 to-transparent" />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 p-2.5">
                    <p className="font-display text-[13px] tracking-[0.05em] text-cream">{entry.label}</p>
                    <p className="mt-0.5 text-[10.5px] text-zinc-400">
                      {count > 0 ? `${count} installed` : "None installed"}
                      {available != null && ` · ${formatCount(available)} skins`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleFavorite(entry.key);
                  }}
                  title={favorite ? "Remove from favourites" : "Mark as favourite"}
                  className={cn(
                    "absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border text-[12px] backdrop-blur transition",
                    favorite
                      ? "border-gold/50 bg-black/50 text-gold"
                      : "border-white/10 bg-black/40 text-zinc-400 opacity-0 hover:text-gold group-hover:opacity-100",
                  )}
                >
                  ★
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------- class page --
  const classInstalled = installedForClass(activeClass.key);
  const selectedEntry = classInstalled.find((entry) => entry.path === selectedInstalled) ?? null;
  const category = categoryFor(activeClass);
  const available = category?.itemCount ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-white/5 px-4 py-2.5">
        <button
          type="button"
          onClick={() => {
            setActiveKey(null);
            setSelectedInstalled(null);
          }}
          className="flex items-center gap-1 rounded-md border border-white/8 bg-ink-850 px-2 py-1 text-[11.5px] font-medium text-zinc-300 transition hover:border-white/15 hover:text-zinc-100"
        >
          <ChevronIcon className="h-3.5 w-3.5 rotate-180" />
          Back
        </button>

        <img
          src={`/icons/${activeClass.emblem}.png`}
          alt=""
          className="h-7 w-7 rounded-md object-cover ring-1 ring-black/50"
        />

        <div className="min-w-0">
          <p className="font-display truncate text-[16px] tracking-[0.05em] text-cream">
            {activeClass.label}
          </p>
          <p className="truncate text-[11px] text-zinc-500">
            {classInstalled.length} installed
            {available != null && ` · ${formatCount(available)} skins available`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => toggleFavorite(activeClass.key)}
          className={cn(
            "ml-1 flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition",
            favorites.includes(activeClass.key)
              ? "border-gold/40 bg-gold/10 text-gold"
              : "border-white/10 text-zinc-400 hover:border-white/20 hover:text-zinc-200",
          )}
        >
          ★ Favourite
        </button>

        <button
          type="button"
          onClick={() => browseClass(activeClass)}
          disabled={!category}
          className="ml-auto flex items-center gap-1.5 rounded-lg bg-ember-500 px-3 py-1.5 text-[12px] font-semibold text-ink-950 transition hover:bg-ember-400 disabled:opacity-40"
        >
          Browse more {activeClass.label.toLowerCase()} skins
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto px-4 py-4">
          {treeError && <ErrorBanner message={treeError} />}

          {installed === null && (
            <div className="flex h-40 items-center justify-center gap-2 text-sm text-zinc-500">
              <Spinner /> Scanning tf/custom…
            </div>
          )}

          {installed !== null && classInstalled.length === 0 && (
            <EmptyState
              title={`No ${activeClass.label} skins installed`}
              message={
                activeClass.key === "all"
                  ? "Mods that ModFortress could not attribute to a class show up here. Attribution improves once installs carry manifests."
                  : "Nothing in tf/custom matches this class yet. Browse the catalogue and download a skin, then drop it into tf/custom."
              }
              action={
                category ? (
                  <button
                    type="button"
                    onClick={() => browseClass(activeClass)}
                    className="rounded-lg bg-ember-500 px-3 py-1.5 text-[12px] font-semibold text-ink-950 transition hover:bg-ember-400"
                  >
                    Browse more {activeClass.label.toLowerCase()} skins
                  </button>
                ) : undefined
              }
            />
          )}

          {classInstalled.length > 0 && (
            <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(240px,1fr))]">
              {classInstalled.map((entry) => {
                const active = entry.path === selectedInstalled;
                return (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={() => setSelectedInstalled(active ? null : entry.path)}
                    className={cn(
                      "flex items-start gap-3 rounded-lg border bg-ink-850 p-3 text-left transition",
                      active
                        ? "border-ember-500/60 ring-1 ring-ember-500/25"
                        : "border-white/5 hover:border-white/20",
                    )}
                  >
                    <span
                      className={cn(
                        "flex shrink-0 items-center justify-center overflow-hidden rounded-md",
                        entry.manifest?.thumbnail
                          ? "h-10 w-16"
                          : entry.kind === "vpk"
                            ? "h-10 w-10 bg-sky-500/10 text-sky-300"
                            : "h-10 w-10 bg-ember-500/10 text-ember-400",
                      )}
                    >
                      {entry.manifest?.thumbnail ? (
                        <img
                          src={entry.manifest.thumbnail}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover ring-1 ring-black/40"
                        />
                      ) : entry.kind === "vpk" ? (
                        <span className="text-[10px] font-bold tracking-wide">VPK</span>
                      ) : (
                        <FolderIcon className="h-4 w-4" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-medium text-zinc-100">
                          {entry.manifest?.modName ?? entry.name}
                        </span>
                        {entry.managed && <Badge tone="accent">managed</Badge>}
                        {!entry.enabled && <Badge tone="warn">disabled</Badge>}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-zinc-500">
                        {formatBytes(entry.sizeBytes)} · {relativeTime(entry.modified)}
                      </span>
                      {entry.classes.length > 0 && (
                        <span className="mt-1 flex items-center gap-0.5">
                          {entry.classes.map((classKey) => (
                            <img
                              key={classKey}
                              src={`/icons/${classKey}.png`}
                              alt={classKey}
                              title={classKey}
                              className="h-4 w-4 rounded-[3px] object-cover ring-1 ring-black/50"
                            />
                          ))}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <aside className="flex w-[320px] shrink-0 flex-col border-l border-white/5 bg-ink-950/30">
          <div className="relative h-[300px] w-full overflow-hidden">
            {activeClass.portrait ? (
              <img
                src={`/portraits/${activeClass.portrait}.jpg`}
                alt={activeClass.label}
                className="h-full w-full object-cover object-top opacity-90"
              />
            ) : (
              <div className="flex h-full items-center justify-center bg-gradient-to-b from-ember-500/15 to-ink-950">
                <img src="/icons/tf2-logo.png" alt="" className="h-24 w-24 opacity-80" />
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-ink-950 to-transparent" />
            <p className="absolute bottom-2 left-3 font-display text-[14px] tracking-[0.05em] text-cream">
              {activeClass.label} locker
            </p>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            {selectedEntry ? (
              <div className="space-y-2">
                <p className="text-[12.5px] font-medium text-zinc-100">{selectedEntry.name}</p>
                <p className="font-mono text-[10.5px] break-all text-zinc-500">{selectedEntry.path}</p>
                <dl className="space-y-1 text-[11px] text-zinc-400">
                  <div className="flex justify-between gap-2">
                    <dt className="text-zinc-500">Type</dt>
                    <dd>{selectedEntry.kind === "vpk" ? "VPK archive" : "Folder"}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-zinc-500">Size</dt>
                    <dd>{formatBytes(selectedEntry.sizeBytes)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-zinc-500">Modified</dt>
                    <dd>{relativeTime(selectedEntry.modified)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-zinc-500">Classes</dt>
                    <dd>
                      {selectedEntry.classes.length > 0 ? selectedEntry.classes.join(", ") : "unattributed"}
                    </dd>
                  </div>
                </dl>
                <button
                  type="button"
                  onClick={() => void openPath(selectedEntry.path).catch(() => undefined)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-200 transition hover:border-white/20"
                >
                  <FolderIcon className="h-3.5 w-3.5" />
                  {revealLabel}
                </button>
              </div>
            ) : (
              <p className="px-1 py-2 text-[11.5px] leading-relaxed text-zinc-500">
                Select an installed mod to see where it lives. Enable/disable and load order arrive with the
                install pipeline.
              </p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
