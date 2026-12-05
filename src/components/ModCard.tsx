import { cn, formatCount, formatDate } from "../lib/format";
import type { ModSummary } from "../lib/types";
import { Badge } from "./ui";

const SECTION_LABEL: Record<string, string> = {
  Mod: "Mod",
  Sound: "Sound",
  Spray: "Spray",
  Script: "Script",
};

export default function ModCard({
  mod,
  blurred,
  onOpen,
}: {
  mod: ModSummary;
  blurred: boolean;
  onOpen: () => void;
}) {
  const thumb = mod.thumbnail?.medium ?? mod.thumbnail?.small ?? null;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex flex-col overflow-hidden rounded-xl border border-white/5 bg-ink-850 text-left transition hover:border-ember-500/40 hover:bg-ink-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-ember-500/40"
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-ink-800">
        {thumb ? (
          <img
            src={thumb}
            alt=""
            decoding="async"
            className={cn(
              "h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]",
              blurred && "scale-110 blur-2xl",
            )}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
            No preview
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-ink-850/95 to-transparent" />

        <span className="font-display absolute left-2 top-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] tracking-[0.1em] text-zinc-200 backdrop-blur">
          {SECTION_LABEL[mod.section] ?? mod.section}
        </span>

        {mod.isObsolete && (
          <span className="absolute right-2 top-2">
            <Badge tone="bad">Obsolete</Badge>
          </span>
        )}

        {blurred && (
          <span className="absolute inset-0 flex items-center justify-center">
            <Badge tone="bad">NSFW</Badge>
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1 px-3 py-2.5">
        <p className="line-clamp-2 text-[13px] font-medium leading-snug text-zinc-100">
          {mod.name}
        </p>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1.5 text-[11px] text-zinc-500">
          <span className="truncate" title={mod.category?.name ?? undefined}>
            {mod.category?.name ?? "Uncategorised"}
          </span>
          <span className="shrink-0 text-zinc-600">
            {mod.downloadCount != null && mod.downloadCount > 0
              ? `${formatCount(mod.downloadCount)} dl`
              : formatDate(mod.dateAdded)}
          </span>
        </div>
      </div>
    </button>
  );
}
