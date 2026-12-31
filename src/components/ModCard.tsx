import { cn, formatCount, formatDate } from "../lib/format";
import type { ModSummary } from "../lib/types";
import { Artwork, Button } from "./ui";

export default function ModCard({
  mod,
  blurred,
  installed,
  installing,
  onOpen,
  onInstall,
}: {
  mod: ModSummary;
  blurred: boolean;
  installed: boolean;
  installing: boolean;
  onOpen: () => void;
  onInstall?: () => void;
}) {
  const facts = [
    mod.downloadCount ? `${formatCount(mod.downloadCount)} downloads` : null,
    mod.likeCount ? `${formatCount(mod.likeCount)} likes` : null,
  ].filter(Boolean);

  return (
    <article
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-[6px] border-2 bg-slot transition-colors",
        installed ? "border-unique/70" : "border-transparent hover:border-tan-light",
      )}
    >
      <button type="button" onClick={onOpen} className="flex flex-1 flex-col text-left -outline-offset-2">
        <span className="relative block aspect-[16/10] w-full overflow-hidden bg-panel">
          <Artwork
            src={mod.thumbnail?.medium ?? mod.thumbnail?.small}
            className={blurred ? "scale-110 blur-2xl" : undefined}
          />
          {(blurred || mod.isObsolete) && (
            <span className="absolute left-0 top-0 rounded-br-[5px] bg-well px-2 py-0.5 text-[12px] font-bold text-broken">
              {blurred ? "Mature content" : "Obsolete"}
            </span>
          )}
          {installed && (
            <span className="absolute bottom-0 right-0 rounded-tl-[5px] bg-well px-2 py-0.5 text-[12px] font-bold text-unique">
              Installed
            </span>
          )}
        </span>
        <span className="flex flex-1 flex-col gap-1 px-3 py-2.5">
          <span className="line-clamp-2 font-semibold leading-snug">{mod.name}</span>
          <span className="mt-auto flex justify-between gap-3 text-[12.5px] text-muted">
            <span className="truncate">{mod.category?.name ?? "Uncategorised"}</span>
            <span className="shrink-0">{facts[0] ?? formatDate(mod.dateAdded)}</span>
          </span>
        </span>
      </button>

      {onInstall && !installed && (
        <Button
          tone="primary"
          busy={installing}
          onClick={onInstall}
          aria-label={`Install ${mod.name}`}
          className={cn(
            "absolute right-2 top-2 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100",
            installing && "opacity-100",
          )}
        >
          Install
        </Button>
      )}
    </article>
  );
}
