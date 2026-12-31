import { useEffect, useMemo, useRef, useState } from "react";

import { cn } from "../lib/format";
import type { CategoryNode } from "../lib/types";
import { ChevronIcon } from "./icons";
import { Spinner } from "./ui";

const CLASS_NAMES = new Set(["scout", "soldier", "pyro", "demoman", "heavy", "engineer", "medic", "sniper", "spy"]);

function classIconFor(name: string): string | null {
  const key = name.toLowerCase().replace(/^the\s+/, "").trim();
  return CLASS_NAMES.has(key) ? key : null;
}

/** Ids from the root down to a category, so the tree can open around it. */
function pathTo(nodes: CategoryNode[], id: number): number[] {
  for (const node of nodes) {
    if (node.id === id) return [node.id];
    const below = pathTo(node.children, id);
    if (below.length > 0) return [node.id, ...below];
  }
  return [];
}

function Branch({
  node,
  activeId,
  open,
  onToggle,
  onSelect,
}: {
  node: CategoryNode;
  activeId: number | null;
  open: Set<number>;
  onToggle: (id: number) => void;
  onSelect: (id: number | null) => void;
}) {
  const expanded = open.has(node.id);
  const active = activeId === node.id;
  const icon = classIconFor(node.name);

  return (
    <li>
      <div
        data-category-id={node.id}
        className={cn("flex items-center rounded-[5px] transition-colors", active ? "bg-tan" : "hover:bg-slot")}
      >
        <button
          type="button"
          aria-pressed={active}
          onClick={() => {
            onSelect(active ? null : node.id);
            if (!expanded && node.children.length > 0) onToggle(node.id);
          }}
          className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-2.5 text-left text-[13.5px]"
        >
          {icon && <img src={`/icons/${icon}.png`} alt="" className="h-5 w-5 shrink-0 rounded-[3px]" />}
          <span className="truncate" title={node.name}>
            {node.name}
          </span>
          {node.itemCount != null && (
            <span className={cn("ml-auto pr-2 text-[12px] tabular-nums", active ? "text-cream" : "text-tan-light")}>
              {node.itemCount.toLocaleString()}
            </span>
          )}
        </button>
        {node.children.length > 0 && (
          <button
            type="button"
            onClick={() => onToggle(node.id)}
            aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${node.name}`}
            className="self-stretch rounded-[5px] px-1.5 text-muted hover:text-cream"
          >
            <ChevronIcon className={cn("h-4 w-4 transition-transform", expanded && "rotate-90")} />
          </button>
        )}
      </div>

      {expanded && node.children.length > 0 && (
        <ul className="ml-3 border-l-2 border-slot pl-1.5">
          {node.children.map((child) => (
            <Branch key={child.id} node={child} activeId={activeId} open={open} onToggle={onToggle} onSelect={onSelect} />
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
  const [open, setOpen] = useState<Set<number>>(new Set());
  const activePath = useMemo(() => (activeId == null ? [] : pathTo(categories, activeId)), [categories, activeId]);

  // Reveal a category that was chosen elsewhere, e.g. from the Loadout.
  useEffect(() => {
    if (activePath.length === 0) return;
    setOpen((current) => new Set([...current, ...activePath.slice(0, -1)]));
    const frame = window.requestAnimationFrame(() =>
      listRef.current
        ?.querySelector(`[data-category-id="${activePath[activePath.length - 1]}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [activePath]);

  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div ref={listRef} className="w-[236px] shrink-0 overflow-y-auto pb-6 pl-6 pr-1">
      <button
        type="button"
        onClick={() => onSelect(null)}
        aria-pressed={activeId == null}
        className={cn(
          "mb-0.5 w-full rounded-[5px] px-2.5 py-1.5 text-left text-[13.5px] transition-colors",
          activeId == null ? "bg-tan" : "hover:bg-slot",
        )}
      >
        Everything
      </button>
      {loading && (
        <p className="flex items-center gap-2 px-2.5 py-3 text-[13px] text-muted">
          <Spinner /> Loading categories…
        </p>
      )}
      <ul>
        {categories.map((node) => (
          <Branch key={node.id} node={node} activeId={activeId} open={open} onToggle={toggle} onSelect={onSelect} />
        ))}
      </ul>
    </div>
  );
}
