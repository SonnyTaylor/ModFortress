import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "../lib/api";
import { cn, formatCount } from "../lib/format";
import type { BrowsePreset, CategoryNode, ModSummary, Section, Settings } from "../lib/types";
import { SECTIONS, SORTS } from "../lib/types";
import CategoryRail from "./CategoryRail";
import ModCard from "./ModCard";
import ModDetailPanel from "./ModDetailPanel";
import { EmptyState, ErrorBanner, Spinner } from "./ui";
import { CloseIcon } from "./icons";

function normalizeSection(value: string | undefined): Section {
  const match = SECTIONS.find((section) => section.id === value);
  return match?.id ?? "Mod";
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function Browse({
  settings,
  query,
  refreshToken,
  preset,
}: {
  settings: Settings;
  query: string;
  refreshToken: number;
  preset?: BrowsePreset | null;
}) {
  const [section, setSection] = useState<Section>(() => normalizeSection(settings.defaultSection));
  const [sort, setSort] = useState(settings.defaultSort || "Generic_MostLiked");
  const [categoryId, setCategoryId] = useState<number | null>(null);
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

  const requestRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const searchMode = query.trim().length > 0;
  const [retryToken, setRetryToken] = useState(0);

  // Apply a filter handed over from the Locker (e.g. "The Scout" skins).
  useEffect(() => {
    if (!preset) return;
    setSection(preset.section);
    setCategoryId(preset.categoryId);
  }, [preset?.nonce, preset]);

  // Reset the list whenever the query/filter changes.
  useEffect(() => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    setRecords([]);
    setPage(1);
    setHasMore(false);
    setTotal(0);

    const run = async () => {
      try {
        const result = searchMode
          ? await api.search(query, section, 1)
          : await api.browse(section, 1, sort, categoryId);
        if (requestRef.current !== requestId) return;
        setRecords(result.records);
        setTotal(result.total);
        // `_bIsComplete` is unreliable (false even on the last page), so decide
        // from the record count instead.
        setHasMore(result.records.length > 0 && result.records.length < result.total);
      } catch (err) {
        if (requestRef.current === requestId) setError(errorMessage(err));
      } finally {
        if (requestRef.current === requestId) setLoading(false);
      }
    };

    void run();
  }, [section, sort, categoryId, query, searchMode, refreshToken, retryToken]);

  // Category tree is per section and does not apply to live search.
  useEffect(() => {
    let cancelled = false;
    setCategoriesLoading(true);
    setCategories([]);
    api
      .categoryTree(section)
      .then((tree) => {
        if (!cancelled) setCategories(tree);
      })
      .catch(() => {
        if (!cancelled) setCategories([]);
      })
      .finally(() => {
        if (!cancelled) setCategoriesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [section]);

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !hasMore) return;
    const nextPage = page + 1;
    const requestId = requestRef.current;
    setLoadingMore(true);
    try {
      const result = searchMode
        ? await api.search(query, section, nextPage)
        : await api.browse(section, nextPage, sort, categoryId);
      if (requestRef.current !== requestId) return;
      const seen = new Set(records.map((record) => `${record.section}:${record.id}`));
      const fresh = result.records.filter(
        (record) => !seen.has(`${record.section}:${record.id}`),
      );
      setRecords((previous) => [...previous, ...fresh]);
      setPage(nextPage);
      // An empty page means the end; otherwise keep going while the total says so.
      setHasMore(result.records.length > 0 && records.length + fresh.length < result.total);
    } catch (err) {
      if (requestRef.current === requestId) setError(errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }, [loading, loadingMore, hasMore, page, searchMode, query, section, sort, categoryId, records]);

  // Infinite scroll: fetch the next page when the sentinel approaches the viewport.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "700px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore]);

  const changeSection = (next: Section) => {
    setSection(next);
    setCategoryId(null);
  };

  const isNsfwRecord = (record: ModSummary) =>
    record.isNsfw === true || record.hasContentRatings === true;

  const activeCategoryName = useMemo(() => {
    if (categoryId == null) return null;
    const findNode = (nodes: CategoryNode[]): CategoryNode | null => {
      for (const node of nodes) {
        if (node.id === categoryId) return node;
        const found = findNode(node.children);
        if (found) return found;
      }
      return null;
    };
    return findNode(categories)?.name ?? preset?.label ?? "Category";
  }, [categoryId, categories, preset?.label]);

  const visibleRecords = settings.showNsfw
    ? records
    : records.filter((record) => !isNsfwRecord(record));

  const hiddenCount = records.length - visibleRecords.length;
  const sectionLabel = SECTIONS.find((entry) => entry.id === section)?.label ?? section;

  return (
    <div className="flex h-full min-h-0">
      {!searchMode && (
        <CategoryRail
          categories={categories}
          loading={categoriesLoading}
          activeId={categoryId}
          onSelect={setCategoryId}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-white/5 px-5 pb-3 pt-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 rounded-lg border border-white/5 bg-ink-850 p-0.5">
              {SECTIONS.map((entry) => {
                const active = entry.id === section;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => changeSection(entry.id)}
                    className={cn(
                      "font-display rounded-md px-3 py-1.5 text-[11px] uppercase tracking-[0.09em] transition",
                      active
                        ? "bg-ember-500/15 text-ember-300 shadow-sm ring-1 ring-inset ring-ember-500/25"
                        : "text-zinc-400 hover:text-zinc-200",
                    )}
                  >
                    {entry.label}
                  </button>
                );
              })}
            </div>

            {categoryId != null && (
              <span className="flex items-center gap-1 rounded-md border border-ember-500/25 bg-ember-500/10 py-1 pl-2 pr-1 text-[11px] font-medium text-ember-300">
                <span className="max-w-[160px] truncate">{activeCategoryName}</span>
                <button
                  type="button"
                  onClick={() => setCategoryId(null)}
                  aria-label="Clear category filter"
                  className="rounded p-0.5 transition hover:bg-ember-500/20"
                >
                  <CloseIcon className="h-3 w-3" />
                </button>
              </span>
            )}

            <select
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              className="h-8 rounded-lg border border-white/8 bg-ink-850 px-2 text-[12px] text-zinc-300 focus:border-ember-500/50 focus:outline-none"
            >
              {SORTS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>

            <div className="ml-auto flex items-center gap-2 text-[11.5px] text-zinc-500">
              {loading ? (
                <>
                  <Spinner className="h-3.5 w-3.5" /> Loading…
                </>
              ) : (
                <>
                  <span className="font-medium text-zinc-300">{formatCount(total)}</span>
                  <span>{searchMode ? "results" : `${sectionLabel.toLowerCase()} for TF2`}</span>
                  {hiddenCount > 0 && <span className="text-zinc-600">· {hiddenCount} NSFW hidden</span>}
                </>
              )}
            </div>
          </div>

          {searchMode && (
            <p className="mt-2 truncate text-[11.5px] text-zinc-500">
              Searching GameBanana for “<span className="text-zinc-300">{query}</span>”
            </p>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div className="mb-3">
              <ErrorBanner
                message={error}
                onRetry={() => setRetryToken((token) => token + 1)}
                onDismiss={() => setError(null)}
              />
            </div>
          )}

          {loading && (
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(228px,1fr))]">
              {Array.from({ length: 12 }).map((_, index) => (
                <div key={index} className="overflow-hidden rounded-xl border border-white/5 bg-ink-850">
                  <div className="aspect-[16/10] animate-pulse bg-ink-800" />
                  <div className="space-y-2 px-3 py-3">
                    <div className="h-3 w-4/5 animate-pulse rounded bg-ink-700" />
                    <div className="h-2.5 w-3/5 animate-pulse rounded bg-ink-800" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {!loading && !error && visibleRecords.length === 0 && (
            <EmptyState
              title={searchMode ? "No results" : "Nothing here yet"}
              message={
                searchMode
                  ? "Try a different search term, or switch sections."
                  : "This section or category has no submissions for Team Fortress 2."
              }
            />
          )}

          {!loading && visibleRecords.length > 0 && (
            <>
              <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(228px,1fr))]">
                {visibleRecords.map((record) => (
                  <ModCard
                    key={`${record.section}:${record.id}`}
                    mod={record}
                    blurred={settings.blurNsfw && isNsfwRecord(record)}
                    onOpen={() => setSelected({ section: record.section, id: record.id })}
                  />
                ))}
              </div>

              <div ref={sentinelRef} className="flex flex-col items-center justify-center gap-2 py-4">
                {loadingMore && <Spinner />}
                {!loadingMore && hasMore && (
                  <button
                    type="button"
                    onClick={() => void loadMore()}
                    className="rounded-md border border-white/10 bg-ink-850 px-4 py-1.5 text-[12px] font-medium text-zinc-300 transition hover:border-white/20 hover:text-zinc-100"
                  >
                    Load more
                  </button>
                )}
                {!loadingMore && (
                  <span className="text-[11px] text-zinc-600">
                    {visibleRecords.length}
                    {total > 0 ? ` of ${formatCount(total)}` : ""}
                    {hasMore ? "" : " · end of results"}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {selected && (
        <ModDetailPanel
          section={selected.section}
          id={selected.id}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
