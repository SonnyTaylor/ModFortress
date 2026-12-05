import { cn } from "../lib/format";
import type { Tf2State } from "../lib/types";
import { PlayIcon, RefreshIcon, SearchIcon } from "./icons";
import { Spinner } from "./ui";

export default function Topbar({
  query,
  onQuery,
  onRefresh,
  refreshing,
  tf2,
  searchHint,
  onLaunch,
  launching,
}: {
  query: string;
  onQuery: (value: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
  tf2: Tf2State;
  searchHint: string;
  onLaunch: (vanilla: boolean) => void;
  launching: boolean;
}) {
  return (
    <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-white/5 bg-ink-900/80 px-5">
      <div className="relative flex-1">
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder={searchHint}
          spellCheck={false}
          className="h-9 w-full rounded-lg border border-white/8 bg-ink-850 pl-9 pr-16 text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:border-ember-500/50 focus:outline-none focus:ring-2 focus:ring-ember-500/15"
        />
        {query ? (
          <button
            type="button"
            onClick={() => onQuery("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            Clear
          </button>
        ) : (
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-white/10 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
            GameBanana
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        {tf2.tf2Path && (
          <>
            <button
              type="button"
              onClick={() => onLaunch(true)}
              disabled={launching}
              title="Stash every mod, then launch Team Fortress 2"
              className="h-9 rounded-lg border border-white/10 bg-ink-850 px-2.5 text-[11.5px] font-medium text-zinc-300 transition hover:border-white/20 hover:text-zinc-100 disabled:opacity-50"
            >
              Vanilla
            </button>
            <button
              type="button"
              onClick={() => onLaunch(false)}
              disabled={launching}
              title="Launch Team Fortress 2"
              className="flex h-9 items-center gap-1.5 rounded-lg bg-ember-500 px-3 text-[12px] font-semibold text-ink-950 transition hover:bg-ember-400 disabled:opacity-60"
            >
              {launching ? (
                <Spinner className="h-3.5 w-3.5 text-ink-950" />
              ) : (
                <PlayIcon className="h-3.5 w-3.5" />
              )}
              Play
            </button>
          </>
        )}

        <span
          className={cn(
            "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium",
            tf2.tf2Path
              ? "border-emerald-500/20 bg-emerald-500/8 text-emerald-300"
              : "border-amber-500/20 bg-amber-500/8 text-amber-300",
          )}
          title={tf2.tf2Path ?? tf2.issues.join("\n")}
        >
          <span className={cn("h-1.5 w-1.5 rounded-full", tf2.tf2Path ? "bg-emerald-400" : "bg-amber-400")} />
          {tf2.tf2Path ? "TF2 ready" : "TF2 missing"}
        </span>

        <button
          type="button"
          onClick={onRefresh}
          title="Refresh results"
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/8 bg-ink-850 text-zinc-400 transition hover:border-white/15 hover:text-zinc-100"
        >
          <RefreshIcon className={cn("h-4 w-4", refreshing && "animate-spin")} />
        </button>
      </div>
    </header>
  );
}
