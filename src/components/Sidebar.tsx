import { cn, plural } from "../lib/format";
import { hasMixedOrder, isNotLoading, useLibrary } from "../lib/library";
import type { Tf2State } from "../lib/types";
import { Spinner } from "./ui";

export type Route = "browse" | "loadout" | "backpack" | "config" | "profiles" | "settings";

const NAV: { id: Route; label: string }[] = [
  { id: "backpack", label: "Backpack" },
  { id: "loadout", label: "Loadout" },
  { id: "browse", label: "Browse mods" },
  { id: "profiles", label: "Profiles" },
  { id: "config", label: "Mastercomfig" },
  { id: "settings", label: "Settings" },
];

/** Laid out like TF2's main menu: logo, play, then the menu itself. */
export default function Sidebar({
  route,
  onNavigate,
  tf2,
  version,
  onLaunch,
  launching,
  vanillaActive,
}: {
  route: Route;
  onNavigate: (route: Route) => void;
  tf2: Tf2State;
  version: string;
  onLaunch: (vanilla: boolean) => void;
  launching: boolean;
  vanillaActive: boolean;
}) {
  const library = useLibrary();
  const entries = library.entries ?? [];
  const enabled = entries.filter((entry) => entry.enabled);
  const attention =
    entries.filter(isNotLoading).length + library.updates.length + (hasMixedOrder(entries) ? 1 : 0);
  const found = Boolean(tf2.tf2Path);

  return (
    <aside className="flex w-[232px] shrink-0 flex-col bg-well px-4 pb-4 pt-5">
      <div className="flex items-center gap-2.5 px-1">
        <img src="/icons/tf2-logo.png" alt="" className="h-8 w-8" />
        <p className="font-display text-[19px]">ModFortress</p>
      </div>

      <div className="mt-5 space-y-1.5">
        <button
          type="button"
          onClick={() => onLaunch(false)}
          disabled={!found || launching || vanillaActive}
          title={vanillaActive ? "Your mods are set aside. Put them back first." : undefined}
          className="font-display flex h-14 w-full items-center justify-center gap-3 rounded-[6px] bg-red text-[24px] text-white transition-colors hover:enabled:bg-red-light disabled:opacity-45"
        >
          {launching ? <Spinner className="h-5 w-5" /> : null}
          Play TF2
        </button>
        <button
          type="button"
          onClick={() => onLaunch(true)}
          disabled={!found || launching || vanillaActive || enabled.length === 0}
          title="Sets your mods aside, starts TF2, and puts them back when you quit"
          className="h-9 w-full rounded-[5px] bg-panel text-[13px] font-semibold text-cream transition-colors hover:enabled:bg-armed disabled:opacity-45"
        >
          Play without mods
        </button>
      </div>

      <nav className="mt-6 flex flex-col gap-0.5" aria-label="Main">
        {NAV.map(({ id, label }) => {
          const active = route === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "font-display flex h-11 items-center rounded-[5px] px-3 text-left text-[17px] transition-colors",
                active ? "bg-tan text-cream" : "text-muted hover:bg-armed hover:text-cream",
              )}
            >
              {label}
              {id === "backpack" && attention > 0 && (
                <span
                  title={`${plural(attention, "thing")} to look at`}
                  className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-[4px] bg-strange px-1 font-sans text-[12px] font-bold text-well"
                >
                  {attention}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <button
        type="button"
        onClick={() => onNavigate(found ? "backpack" : "settings")}
        className="mt-auto rounded-[5px] px-1 text-left text-[12.5px] text-muted hover:text-cream"
      >
        {found ? (
          <>
            <span className="block font-semibold text-cream">{plural(enabled.length, "mod")} enabled</span>
            <span className="block">{plural(entries.length - enabled.length, "mod")} disabled</span>
          </>
        ) : (
          <>
            <span className="block font-semibold text-strange">TF2 not found</span>
            <span className="block">Choose the game folder</span>
          </>
        )}
        <span className="mt-1 block text-tan-light">Version {version}</span>
      </button>
    </aside>
  );
}
