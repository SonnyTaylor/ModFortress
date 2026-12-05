import { useEffect, useRef, useState } from "react";

import { cn } from "../lib/format";
import type { CategoryNode } from "../lib/types";
import { ChevronIcon } from "./icons";
import { Spinner } from "./ui";

const CLASS_ICONS: Record<string, string> = {
  scout: "scout",
  soldier: "soldier",
  pyro: "pyro",
  demoman: "demoman",
  heavy: "heavy",
  engineer: "engineer",
  medic: "medic",
  sniper: "sniper",
  spy: "spy",
};

function classIconFor(name: string): string | null {
  const key = name.toLowerCase().replace(/^the\s+/, "").trim();
  return CLASS_ICONS[key] ?? null;
}

function Branch({
  node,
  depth,
  activeId,
  onSelect,
}: {
  node: CategoryNode;
  depth: number;
  activeId: number | null;
  onSelect: (id: number | null) => void;
}) {
  const [open, setOpen] = useState(depth < 1);
  const hasChildren = node.children.length > 0;
  const active = activeId === node.id;
  const icon = classIconFor(node.name);

  return (
    <li>
      <div
        className={cn(
          "group flex items-center rounded-md pr-1 transition",
          active ? "bg-ember-500/12" : "hover:bg-white/[0.04]",
        )}
        data-category-id={node.id}
      >
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className={cn(
            "flex h-6 w-5 items-center justify-center text-zinc-600 hover:text-zinc-300",
            !hasChildren && "invisible",
          )}
          aria-label={open ? "Collapse" : "Expand"}
        >
          <ChevronIcon className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90")} />
        </button>
        <button
          type="button"
          onClick={() => onSelect(active ? null : node.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pr-1 text-left"
          title={node.name}
        >
          {icon && (
            <img
              src={`/icons/${icon}.png`}
              alt=""
              className="h-4 w-4 shrink-0 rounded-[3px] object-cover ring-1 ring-black/50"
              loading="lazy"
            />
          )}
          <span
            className={cn(
              "truncate text-[12px]",
              active ? "text-ember-300" : "text-zinc-400 group-hover:text-zinc-200",
            )}
          >
            {node.name}
          </span>
          {node.itemCount != null && (
            <span className={cn("ml-auto shrink-0 text-[10px]", active ? "text-ember-400/80" : "text-zinc-600")}>
              {node.itemCount.toLocaleString()}
            </span>
          )}
        </button>
      </div>

      {open && hasChildren && (
        <ul className="ml-3.5 border-l border-white/5 pl-1">
          {node.children.map((child) => (
            <Branch key={child.id} node={child} depth={depth + 1} activeId={activeId} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function CategoryRail({
  categories,
  loading,
  activeId,
  onSelect,
}: {
  categories: CategoryNode[];
  loading: boolean;
  activeId: number | null;
  onSelect: (id: number | null) => void;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);

  // Keep the active category visible when it was chosen outside the rail
  // (e.g. "Browse more skins" in the Locker). Runs again when the tree lands.
  useEffect(() => {
    if (activeId == null || !listRef.current) return;
    const target = listRef.current.querySelector<HTMLElement>(
      `[data-category-id="${activeId}"]`,
    );
    target?.scrollIntoView({ block: "center" });
  }, [activeId, categories]);

  return (
    <div className="flex w-[238px] shrink-0 flex-col border-r border-white/5 bg-ink-950/40">
      <div className="flex items-center justify-between px-4 pb-2 pt-3.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
          Categories
        </p>
        {activeId != null && (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="text-[10.5px] font-medium text-ember-400 hover:text-ember-300"
          >
            Clear
          </button>
        )}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <button
          type="button"
          onClick={() => onSelect(null)}
          className={cn(
            "mb-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition",
            activeId == null
              ? "bg-ember-500/12 text-ember-300"
              : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200",
          )}
        >
          All categories
        </button>

        {loading && (
          <div className="flex items-center gap-2 px-2 py-3 text-[11px] text-zinc-500">
            <Spinner className="h-3.5 w-3.5" /> Loading…
          </div>
        )}

        {!loading && categories.length === 0 && (
          <p className="px-2 py-3 text-[11px] text-zinc-600">No categories for this section.</p>
        )}

        {!loading && categories.length > 0 && (
          <ul>
            {categories.map((node) => (
              <Branch key={node.id} node={node} depth={0} activeId={activeId} onSelect={onSelect} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
