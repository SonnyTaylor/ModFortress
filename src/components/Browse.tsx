import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "../lib/api";
import { cn, plural } from "../lib/format";
import { hasActiveInstall, startInstall, useInstalls } from "../lib/installs";
import { useLibrary } from "../lib/library";
import { complain } from "../lib/toast";
import type { BrowsePreset, CategoryNode, ModSummary, Section, Settings } from "../lib/types";
import { SECTIONS, SORTS } from "../lib/types";
import CategoryRail from "./CategoryRail";
import ModCard from "./ModCard";
import ModDetailPanel from "./ModDetailPanel";
import { Button, EmptyState, Loading, Notice, Spinner, TextInput } from "./ui";
import { CloseIcon, SearchIcon } from "./icons";

const GRID = "grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(224px,1fr))]";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function Browse({
  settings,
  preset,
  visible,
  canInstall,
  onShowInstalled,
}: {
  settings: Settings;
  preset: BrowsePreset | null;
  visible: boolean;
  canInstall: boolean;
  onShowInstalled: () => void;
}) {
  const [section, setSection] = useState<Section>(
    () => SECTIONS.find((entry) => entry.id === settings.defaultSection)?.id ?? "Mod",
  );
  const [sort, setSort] = useState(settings.defaultSort || "Generic_MostLiked");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [records, setRecords] = useState<ModSummary[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [selected, setSelected] = useState<{ section: string; id: number } | null>(null);
  const [resolving, setResolving] = useState<number | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const requestRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const library = useLibrary();
  const jobs = useInstalls();
  const searchMode = query.length > 0;

  const installedIds = useMemo(
    () => new Set((library.entries ?? []).map((entry) => `${entry.manifest?.section}:${entry.manifest?.modId}`)),
    [library.entries],
  );

  // Wait for a pause in typing: GameBanana limits how often it can be asked.
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), 500);
    return () => window.clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible]);

  // A category handed over from the Loadout.
  useEffect(() => {
    if (!preset) return;
    setInput("");
    setQuery("");
    setSection(preset.section);
    setCategoryId(preset.categoryId);
  }, [preset]);

  useEffect(() => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    setRecords([]);
    setPage(1);
    setHasMore(false);
    setTotal(0);
    scrollRef.current?.scrollTo({ top: 0 });

    const run = async () => {
      try {
        const result = searchMode
          ? await api.search(query, section, 1)
          : await api.browse(section, 1, sort, categoryId);
        if (requestRef.current !== requestId) return;
        setRecords(result.records);
        setTotal(result.total);
        // `_bIsComplete` is false even on the last page, so count instead.
        setHasMore(result.records.length > 0 && result.records.length < result.total);
      } catch (err) {
        if (requestRef.current === requestId) setError(errorMessage(err));
      } finally {
        if (requestRef.current === requestId) setLoading(false);
      }
    };
    void run();
  }, [section, sort, categoryId, query, searchMode, retryToken]);

  useEffect(() => {
    let cancelled = false;
    setCategoriesLoading(true);
    setCategories([]);
    api
      .categoryTree(section)
      .then((tree) => {
        if (!cancelled) setCategories(tree);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setCategoriesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [section, retryToken]);

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !hasMore) return;
    const nextPage = page + 1;
    const requestId = requestRef.current;
    setLoadingMore(true);
    setError(null);
    try {
      const result = searchMode
        ? await api.search(query, section, nextPage)
        : await api.browse(section, nextPage, sort, categoryId);
      if (requestRef.current !== requestId) return;
      const seen = new Set(records.map((record) => `${record.section}:${record.id}`));
      const fresh = result.records.filter((record) => !seen.has(`${record.section}:${record.id}`));
      setRecords((previous) => [...previous, ...fresh]);
      setPage(nextPage);
      setHasMore(result.records.length > 0 && records.length + fresh.length < result.total);
    } catch (err) {
      if (requestRef.current === requestId) setError(errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }, [loading, loadingMore, hasMore, page, searchMode, query, section, sort, categoryId, records]);

  // Infinite scroll. Stops after a failure, or it would retry in a tight loop.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || error) return;
    const observer = new IntersectionObserver(
      (seen) => {
        if (seen.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { root: scrollRef.current, rootMargin: "700px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore, error]);

  const isMature = (record: ModSummary) => record.isNsfw === true || record.hasContentRatings === true;
  const shown = settings.showNsfw ? records : records.filter((record) => !isMature(record));
  const hidden = records.length - shown.length;

  const activeCategory = useMemo(() => {
    const find = (nodes: CategoryNode[]): CategoryNode | null => {
      for (const node of nodes) {
        const found = node.id === categoryId ? node : find(node.children);
        if (found) return found;
      }
      return null;
    };
    return categoryId == null ? null : (find(categories)?.name ?? preset?.label ?? "This category");
  }, [categoryId, categories, preset?.label]);

  /** One file: install it. Several: the choice is the user's, so open the mod. */
  const quickInstall = async (record: ModSummary) => {
    setResolving(record.id);
    try {
      const detail = await api.modDetail(record.section, record.id);
      const files = detail.files.filter((file) => !file.isArchived);
      if (files.length === 1 && files[0].warnings.length === 0) {
        void startInstall(record.name, record.section, record.id, files[0].id);
      } else {
        setSelected({ section: record.section, id: record.id });
      }
    } catch (err) {
      complain(err);
    } finally {
      setResolving(null);
    }
  };

  const noun = section.toLowerCase();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 space-y-3 px-6 pb-4 pt-5">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-tan-light" />
          <TextInput
            ref={searchRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") setQuery(input.trim());
              if (event.key === "Escape") setInput("");
            }}
            placeholder="Search GameBanana"
            aria-label="Search GameBanana"
            className="h-12 pl-11 pr-11 text-[16px]"
          />
          {input && (
            <button
              type="button"
              onClick={() => setInput("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted hover:text-cream"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex gap-1" role="tablist" aria-label="Type">
            {SECTIONS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={entry.id === section}
                onClick={() => {
                  setSection(entry.id);
                  setCategoryId(null);
                }}
                className={cn(
                  "font-display h-9 rounded-[5px] px-3.5 text-[15px] transition-colors",
                  entry.id === section ? "bg-tan text-cream" : "text-muted hover:bg-armed hover:text-cream",
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>

          <p className="text-[13px] text-muted">
            {!loading && !error && (
              <>
                {plural(total, searchMode ? "result" : noun)}
                {activeCategory && !searchMode && ` in ${activeCategory}`}
                {hidden > 0 && `, ${hidden} mature hidden`}
              </>
            )}
          </p>

          {!searchMode && (
            <label className="ml-auto flex items-center gap-2 text-[13px] text-muted">
              Sort by
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value)}
                className="h-9 rounded-[5px] border-2 border-line bg-well px-2 text-[13.5px] text-cream"
              >
                {SORTS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {!searchMode && (categoriesLoading || categories.length > 0) && (
          <CategoryRail
            categories={categories}
            loading={categoriesLoading}
            activeId={categoryId}
            onSelect={setCategoryId}
          />
        )}

        <div ref={scrollRef} className={cn("min-w-0 flex-1 overflow-y-auto pb-6 pr-6", searchMode ? "pl-6" : "pl-4")}>
          {loading && <Loading>Asking GameBanana…</Loading>}

          {shown.length > 0 && (
            <div className={GRID}>
              {shown.map((record) => (
                <ModCard
                  key={`${record.section}:${record.id}`}
                  mod={record}
                  blurred={settings.blurNsfw && isMature(record)}
                  installed={installedIds.has(`${record.section}:${record.id}`)}
                  installing={resolving === record.id || hasActiveInstall(jobs, record.id)}
                  onOpen={() => setSelected({ section: record.section, id: record.id })}
                  onInstall={canInstall ? () => void quickInstall(record) : undefined}
                />
              ))}
            </div>
          )}

          {error && (
            <div className="py-3">
              <Notice
                tone="bad"
                action={
                  <Button onClick={() => (records.length > 0 ? void loadMore() : setRetryToken((token) => token + 1))}>
                    Try again
                  </Button>
                }
              >
                {error}
              </Notice>
            </div>
          )}

          {!loading && !error && shown.length === 0 && !hasMore && (
            <EmptyState
              title={hidden > 0 ? "Only mature results" : "Nothing found"}
              message={
                hidden > 0
                  ? "Everything here is marked as mature. You can show it from Settings."
                  : searchMode
                    ? `No ${noun}s match “${query}”. Try fewer words, or another type above.`
                    : `Nobody has uploaded a ${noun} here yet.`
              }
            />
          )}

          {hasMore && !loading && (
            <div ref={sentinelRef} className="flex h-16 items-center justify-center text-muted">
              {loadingMore && <Spinner />}
            </div>
          )}
        </div>
      </div>

      {selected && visible && (
        <ModDetailPanel
          section={selected.section}
          id={selected.id}
          canInstall={canInstall}
          onClose={() => setSelected(null)}
          onShowInstalled={() => {
            setSelected(null);
            onShowInstalled();
          }}
        />
      )}
    </div>
  );
}
