import type { ComponentType } from "react";

import { cn } from "../lib/format";
import type { Tf2State } from "../lib/types";
import { BookmarkIcon, BoxIcon, GridIcon, ShieldIcon, ShirtIcon, SlidersIcon } from "./icons";

export type Route = "browse" | "locker" | "installed" | "config" | "profiles" | "settings";

const NAV: { id: Route; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { id: "browse", label: "Browse", icon: GridIcon },
  { id: "locker", label: "Locker", icon: ShirtIcon },
  { id: "installed", label: "Installed", icon: BoxIcon },
  { id: "config", label: "mastercomfig", icon: ShieldIcon },
  { id: "profiles", label: "Profiles", icon: BookmarkIcon },
  { id: "settings", label: "Settings", icon: SlidersIcon },
];

export default function Sidebar({
  route,
  onNavigate,
  tf2,
  version,
  onOpenSettings,
}: {
  route: Route;
  onNavigate: (route: Route) => void;
  tf2: Tf2State;
  version: string;
  onOpenSettings: () => void;
}) {
  const detected = Boolean(tf2.tf2Path);

  return (
    <aside className="panel-texture flex w-[224px] shrink-0 flex-col border-r border-white/5 bg-ink-950/70">
      <div className="flex items-center gap-2.5 px-4 pb-4 pt-5">
        <img src="/icon.png" alt="" className="h-9 w-9 rounded-[10px] ring-1 ring-white/10" />
        <div className="min-w-0">
          <p className="font-display text-[13px] tracking-[0.14em] text-cream">MODFORTRESS</p>
          <p className="text-[11px] text-zinc-500">Team Fortress 2</p>
        </div>
      </div>

      <nav className="flex flex-col gap-1 px-2">
        {NAV.map(({ id, label, icon: Icon }) => {
          const active = route === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              className={cn(
                "group flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition",
                active
                  ? "bg-ember-500/12 text-ember-400 ring-1 ring-inset ring-ember-500/25"
                  : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200",
              )}
            >
              <Icon className={cn("h-[18px] w-[18px]", active ? "text-ember-400" : "text-zinc-500 group-hover:text-zinc-300")} />
              {label}
            </button>
          );
        })}
      </nav>

      <div className="mt-auto space-y-3 px-3 pb-4">
        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full rounded-xl border border-white/5 bg-ink-850 p-3 text-left transition hover:border-white/10 hover:bg-ink-800"
          title={tf2.tf2Path ?? "TF2 not detected"}
        >
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                detected ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]" : "bg-amber-400",
              )}
            />
            <p className="text-[11px] font-semibold text-zinc-200">
              {detected ? "TF2 detected" : "TF2 not found"}
            </p>
            <img
              src="/icons/tf2-logo.png"
              alt="Team Fortress 2"
              className="ml-auto h-4 w-4 opacity-80"
              title="Team Fortress 2"
            />
          </div>
          <p className="mt-1 truncate text-[10.5px] leading-relaxed text-zinc-500" title={tf2.customPath ?? undefined}>
            {tf2.customPath ?? "Set the game folder in Settings"}
          </p>
          {detected && (
            <p className="mt-1.5 text-[10.5px] text-zinc-600">
              {tf2.customEntryCount} {tf2.customEntryCount === 1 ? "entry" : "entries"} in tf/custom
            </p>
          )}
        </button>
        <p className="px-1 text-[10.5px] text-zinc-600">v{version} · MIT</p>
      </div>
    </aside>
  );
}
