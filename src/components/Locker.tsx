import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes, formatCount, formatDate, relativeTime } from "../lib/format";
import type { CategoryNode, InstalledEntry, ModDetail, ModSummary, Settings } from "../lib/types";
import { Badge, EmptyState, ErrorBanner, Spinner } from "./ui";
import { ChevronIcon, DownloadIcon, ExternalIcon, FolderIcon } from "./icons";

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

const SORTS = [
  { id: "Generic_MostLiked", label: "Most liked" },
  { id: "Generic_MostDownloaded", label: "Most downloaded" },
  { id: "Generic_Newest", label: "Newest" },
];

const FAVORITES_KEY = "modfortress.locker.favorites";
const SORT_KEY = "modfortress.locker.sort";

function isNsfw(record: ModSummary): boolean {
  return record.isNsfw === true || record.hasContentRatings === true;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function readStoredList(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

export default function Locker({ settings }: { settings: Settings }) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [tab, setTab] = useState<"installed" | "browse">("installed");
  const [sort, setSort] = useState(() => {
    const stored = window.localStorage.getItem(SORT_KEY);
    return SORTS.some((option) => option.id === stored) ? (stored as string) : "Generic_MostLiked";
  });
  const [favorites, setFavorites] = useState<string[]>(() => readStoredList(FAVORITES_KEY));

  const [installed, setInstalled] = useState<InstalledEntry[] | null>(null);
  const [installedError, setInstalledError] = useState<string | null>(null);
  const [selectedInstalled, setSelectedInstalled] = useState<string | null>(null);

  const [tree, setTree] = useState<CategoryNode[] | null>(null);
  const [treeError, setTreeError] = useState<string | null>(null);

  const [records, setRecords] = useState<ModSummary[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<ModDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeImage, setActiveImage] = useState(0);
  const [revealNsfw, setRevealNsfw] = useState(false);

  const requestRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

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
    (key: string) => (installed ?? []).filter((entry) =>
      key === "all" ? entry.classes.length === 0 : entry.classes.includes(key),
    ),
    [installed],
  );

  const category = activeClass ? categoryFor(activeClass) : null;

  useEffect(() => {
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
  }, [favorites]);

  useEffect(() => {
    window.localStorage.setItem(SORT_KEY, sort);
  }, [sort]);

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

  // Pick the natural tab when entering a class.
  useEffect(() => {
    if (!activeKey) return;
    const count = installedForClass(activeKey).length;
    setTab(count > 0 ? "installed" : "browse");
    setSelectedInstalled(null);
    // Only when the class changes, not when installs refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  const browseActive = Boolean(activeKey && tab === "browse" && category);

  useEffect(() => {
    if (!browseActive || !category) return;

    const requestId = ++requestRef.current;
    setLoading(true);
    setBrowseError(null);
    setRecords([]);
    setPage(1);
    setHasMore(false);
    setSelectedId(null);
    setDetail(null);

    api
      .browse("Mod", 1, sort, category.id)
      .then((result) => {
        if (requestRef.current !== requestId) return;
        const visible = result.records.filter((record) => settings.showNsfw || !isNsfw(record));
        setRecords(visible);
        setTotal(result.total);
        setHasMore(result.isComplete);
        if (visible[0]) setSelectedId(visible[0].id);
      })
      .catch((err: unknown) => {
        if (requestRef.current === requestId) setBrowseError(errorMessage(err));
      })
      .finally(() => {
        if (requestRef.current === requestId) setLoading(false);
      });
  }, [browseActive, category, sort, settings.showNsfw]);

  const loadMore = useCallback(async () => {
    if (!category || !browseActive || loading || loadingMore || !hasMore) return;
    const nextPage = page + 1;
    const requestId = requestRef.current;
    setLoadingMore(true);
    try {
      const result = await api.browse("Mod", nextPage, sort, category.id);
      if (requestRef.current !== requestId) return;
      setRecords((previous) => {
        const seen = new Set(previous.map((record) => record.id));
        return [
          ...previous,
          ...result.records.filter(
            (record) => !seen.has(record.id) && (settings.showNsfw || !isNsfw(record)),
          ),
        ];
      });
      setPage(nextPage);
      setHasMore(result.isComplete);
    } catch (err) {
      if (requestRef.current === requestId) setBrowseError(errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }, [category, browseActive, loading, loadingMore, hasMore, page, sort, settings.showNsfw]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setActiveImage(0);
    setRevealNsfw(false);
    api
      .modDetail("Mod", selectedId)
      .then((value) => {
        if (!cancelled) setDetail(value);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const toggleFavorite = (key: string) => {
    setFavorites((current) =>
      current.includes(key) ? current.filter((value) => value !== key) : [...current, key],
    );
  };

  const openClass = (key: string) => {
    setActiveKey(key);
    setSelectedInstalled(null);
    setSelectedId(null);
    setDetail(null);
  };

  const backToClasses = () => {
    setActiveKey(null);
    setSelectedInstalled(null);
  };

  const images = detail?.images ?? [];
  const hero = images[activeImage] ?? images[0];
  const selectedSummary = detail?.summary ?? records.find((record) => record.id === selectedId) ?? null;
  const latestFile = detail?.files.find((file) => !file.isArchived) ?? null;
  const previewHidden =
    settings.blurNsfw && !revealNsfw && selectedSummary != null && isNsfw(selectedSummary);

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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-white/5 px-4 py-2.5">
        <button
          type="button"
          onClick={backToClasses}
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
            {category ? ` · ${formatCount(total || category.itemCount || 0)} skins available` : ""}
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
          ★ {favorites.includes(activeClass.key) ? "Favourite" : "Favourite"}
        </button>

        <div className="ml-auto flex items-center gap-1 rounded-lg border border-white/5 bg-ink-850 p-0.5">
          <button
            type="button"
            onClick={() => setTab("installed")}
            className={cn(
              "rounded-md px-3 py-1 text-[11.5px] font-medium transition",
              tab === "installed"
                ? "bg-ember-500/15 text-ember-300 ring-1 ring-inset ring-ember-500/25"
                : "text-zinc-400 hover:text-zinc-200",
            )}
          >
            Installed ({classInstalled.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("browse")}
            className={cn(
              "rounded-md px-3 py-1 text-[11.5px] font-medium transition",
              tab === "browse"
                ? "bg-ember-500/15 text-ember-300 ring-1 ring-inset ring-ember-500/25"
                : "text-zinc-400 hover:text-zinc-200",
            )}
          >
            Browse skins
          </button>
        </div>
      </header>

      {tab === "installed" ? (
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-y-auto px-4 py-4">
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
                  <button
                    type="button"
                    onClick={() => setTab("browse")}
                    className="rounded-lg bg-ember-500 px-3 py-1.5 text-[12px] font-semibold text-ink-950 transition hover:bg-ember-400"
                  >
                    Browse more {activeClass.label.toLowerCase()} skins
                  </button>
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
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-md",
                          entry.kind === "vpk"
                            ? "bg-sky-500/10 text-sky-300"
                            : "bg-ember-500/10 text-ember-400",
                        )}
                      >
                        {entry.kind === "vpk" ? (
                          <span className="text-[10px] font-bold tracking-wide">VPK</span>
                        ) : (
                          <FolderIcon className="h-4 w-4" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium text-zinc-100">
                            {entry.name}
                          </span>
                          {entry.managed && <Badge tone="accent">managed</Badge>}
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
                    Reveal in Explorer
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
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* Preview stage */}
          <div className="min-w-0 flex-1 overflow-y-auto px-5 py-4">
            {browseError && <ErrorBanner message={browseError} onDismiss={() => setBrowseError(null)} />}
            {treeError && <ErrorBanner message={treeError} />}

            {!selectedSummary && !loading && (
              <EmptyState
                title="Pick a skin"
                message={`Choose one of the ${activeClass.label} skins on the right to preview it here.`}
              />
            )}

            {loading && !selectedSummary && (
              <div className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-zinc-500">
                <Spinner /> Loading {activeClass.label.toLowerCase()} skins…
              </div>
            )}

            {selectedSummary && (
              <div className="animate-fade-in flex flex-col gap-4">
                <div className="relative overflow-hidden rounded-xl border border-white/5 bg-ink-850">
                  {hero ? (
                    <img
                      src={hero.large ?? hero.medium ?? hero.small ?? ""}
                      alt={hero.caption ?? ""}
                      className={cn(
                        "max-h-[340px] w-full object-cover",
                        previewHidden && "scale-105 blur-2xl",
                      )}
                    />
                  ) : selectedSummary.thumbnail ? (
                    <img
                      src={selectedSummary.thumbnail.large ?? selectedSummary.thumbnail.medium ?? ""}
                      alt=""
                      className={cn(
                        "max-h-[340px] w-full object-cover",
                        previewHidden && "scale-105 blur-2xl",
                      )}
                    />
                  ) : (
                    <div className="flex h-52 items-center justify-center text-[11px] uppercase tracking-widest text-zinc-600">
                      No preview image
                    </div>
                  )}

                  {previewHidden && (
                    <button
                      type="button"
                      onClick={() => setRevealNsfw(true)}
                      className="absolute inset-0 flex items-center justify-center bg-black/40"
                    >
                      <span className="rounded-lg border border-white/20 bg-black/60 px-3 py-1.5 text-[12px] font-medium text-zinc-100 backdrop-blur">
                        Click to reveal NSFW preview
                      </span>
                    </button>
                  )}

                  {hero?.caption && !previewHidden && (
                    <p className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2 pt-6 text-[11px] text-zinc-300">
                      {hero.caption}
                    </p>
                  )}

                  {selectedSummary.isNsfw && (
                    <div className="absolute right-2 top-2">
                      <Badge tone="bad">NSFW</Badge>
                    </div>
                  )}
                </div>

                {images.length > 1 && (
                  <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
                    {images.map((image, index) => (
                      <button
                        key={index}
                        type="button"
                        onClick={() => setActiveImage(index)}
                        className={cn(
                          "h-14 w-24 shrink-0 overflow-hidden rounded-md border transition",
                          index === activeImage
                            ? "border-ember-500/60 opacity-100"
                            : "border-white/5 opacity-60 hover:opacity-100",
                        )}
                      >
                        <img
                          src={image.small ?? image.medium ?? ""}
                          alt=""
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      </button>
                    ))}
                  </div>
                )}

                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display min-w-0 text-[20px] leading-snug text-cream">
                      {selectedSummary.name}
                    </h2>
                    {selectedSummary.isObsolete && <Badge tone="bad">Obsolete</Badge>}
                    {detailLoading && <Spinner className="h-3.5 w-3.5" />}
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-zinc-500">
                    {selectedSummary.submitter && (
                      <span className="text-zinc-400">by {selectedSummary.submitter.name}</span>
                    )}
                    <span>{selectedSummary.category?.name ?? activeClass.label}</span>
                    {selectedSummary.dateModified && <span>updated {formatDate(selectedSummary.dateModified)}</span>}
                    {selectedSummary.likeCount != null && (
                      <span>{formatCount(selectedSummary.likeCount)} likes</span>
                    )}
                    {detail?.summary.downloadCount != null && (
                      <span>{formatCount(detail.summary.downloadCount)} downloads</span>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const url = selectedSummary.profileUrl;
                        if (url) void openUrl(url).catch(() => undefined);
                      }}
                      className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[12px] font-medium text-zinc-200 transition hover:border-white/20 hover:bg-white/10"
                    >
                      <ExternalIcon className="h-3.5 w-3.5" />
                      GameBanana
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (latestFile?.downloadUrl) void openUrl(latestFile.downloadUrl).catch(() => undefined);
                      }}
                      disabled={!latestFile?.downloadUrl}
                      className="flex items-center gap-1.5 rounded-lg bg-ember-500 px-3 py-1.5 text-[12px] font-semibold text-ink-950 transition hover:bg-ember-400 disabled:opacity-40"
                    >
                      <DownloadIcon className="h-3.5 w-3.5" />
                      Download latest
                    </button>
                    <span className="text-[11px] text-zinc-600">
                      {detailLoading ? "Loading file list…" : `${detail?.files.length ?? 0} file(s)`}
                    </span>
                  </div>

                  <p className="mt-4 whitespace-pre-line text-[12.5px] leading-relaxed text-zinc-300">
                    {detail?.description || "No description provided."}
                  </p>

                  <p className="mt-4 rounded-lg border border-dashed border-white/10 px-3 py-2 text-[11px] leading-relaxed text-zinc-500">
                    Downloading is manual for now — extracting and mounting into{" "}
                    <span className="font-mono text-zinc-400">tf/custom</span> arrives with the install pipeline.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Catalogue grid */}
          <div className="flex w-[430px] shrink-0 flex-col bg-ink-950/20">
            <div className="flex shrink-0 items-center gap-2 border-b border-white/5 px-3 py-2.5">
              <p className="min-w-0 flex-1 truncate text-[12px] font-medium text-zinc-300">
                {activeClass.label} skins
                {total > 0 && <span className="ml-1.5 text-[11px] text-zinc-600">{formatCount(total)}</span>}
              </p>
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value)}
                className="h-7 rounded-md border border-white/8 bg-ink-850 px-1.5 text-[11px] text-zinc-300 focus:border-ember-500/50 focus:outline-none"
              >
                {SORTS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {loading && (
                <div className="grid grid-cols-2 gap-2">
                  {Array.from({ length: 6 }).map((_, index) => (
                    <div key={index} className="overflow-hidden rounded-lg border border-white/5 bg-ink-850">
                      <div className="aspect-[16/10] animate-pulse bg-ink-800" />
                      <div className="h-8 px-2 py-2">
                        <div className="h-2.5 w-4/5 animate-pulse rounded bg-ink-700" />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {!loading && records.length === 0 && !browseError && (
                <p className="px-2 py-6 text-center text-[11.5px] text-zinc-600">
                  No {activeClass.label.toLowerCase()} skins found.
                </p>
              )}

              {!loading && records.length > 0 && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    {records.map((record) => {
                      const thumb = record.thumbnail?.medium ?? record.thumbnail?.small ?? null;
                      const active = record.id === selectedId;
                      const blurred = settings.blurNsfw && isNsfw(record);
                      return (
                        <button
                          key={record.id}
                          type="button"
                          onClick={() => setSelectedId(record.id)}
                          className={cn(
                            "group overflow-hidden rounded-lg border bg-ink-850 text-left transition",
                            active
                              ? "border-ember-500/60 ring-1 ring-ember-500/30"
                              : "border-white/5 hover:border-white/20",
                          )}
                        >
                          <div className="relative aspect-[16/10] w-full overflow-hidden bg-ink-800">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt=""
                                loading="lazy"
                                className={cn(
                                  "h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]",
                                  blurred && "scale-110 blur-lg",
                                )}
                              />
                            ) : (
                              <div className="flex h-full items-center justify-center text-[9px] uppercase tracking-widest text-zinc-600">
                                No preview
                              </div>
                            )}
                            {blurred && (
                              <span className="absolute inset-0 flex items-center justify-center">
                                <Badge tone="bad">NSFW</Badge>
                              </span>
                            )}
                          </div>
                          <div className="px-2 py-1.5">
                            <p className="line-clamp-2 text-[11.5px] leading-snug text-zinc-200">{record.name}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div ref={sentinelRef} className="flex h-10 items-center justify-center">
                    {loadingMore && <Spinner />}
                    {!hasMore && !loadingMore && <span className="text-[10.5px] text-zinc-600">End of results</span>}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
