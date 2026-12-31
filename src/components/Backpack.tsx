import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes, plural, relativeTime } from "../lib/format";
import { startModUpdate } from "../lib/installs";
import {
  checkForUpdates,
  clashesFor,
  hasMixedOrder,
  isNotLoading,
  refreshLibrary,
  titleOf,
  updateFor,
  useLibrary,
  type Library,
} from "../lib/library";
import { revealLabel } from "../lib/platform";
import { complain, say } from "../lib/toast";
import type { InstalledEntry, Tf2State } from "../lib/types";
import { Artwork, Button, ClassIcons, EmptyState, Loading, Notice, PageHeader, Switch, TextInput } from "./ui";
import { CloseIcon } from "./icons";

/** Pointer travel before a press counts as a drag rather than a click. */
const DRAG_THRESHOLD = 6;

interface Drag {
  from: number;
  over: number;
  x: number;
  y: number;
}

/** The border says what state a mod is in, the way item quality does in game. */
function qualityOf(library: Library, entry: InstalledEntry): { border: string; label: string | null; text: string } {
  if (isNotLoading(entry)) return { border: "border-broken", label: "Not loading", text: "text-broken" };
  if (updateFor(library, entry)) return { border: "border-strange", label: "Update", text: "text-strange" };
  if (!entry.enabled) return { border: "border-line", label: null, text: "" };
  return { border: "border-unique/70", label: null, text: "" };
}

function Slot({
  entry,
  library,
  selected,
  position,
}: {
  entry: InstalledEntry;
  library: Library;
  selected: boolean;
  position?: number;
}) {
  const quality = qualityOf(library, entry);
  return (
    <span
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded-[6px] border-2 bg-slot text-left",
        quality.border,
        selected && "outline-3 outline-offset-1 outline-cream",
      )}
    >
      <span className={cn("relative block min-h-0 flex-1", !entry.enabled && "opacity-45 grayscale")}>
        <Artwork src={entry.manifest?.thumbnail} className="absolute inset-0" />
        {position != null && (
          <span className="absolute left-0 top-0 min-w-6 rounded-br-[5px] bg-well px-1.5 py-0.5 text-center text-[12px] font-bold tabular-nums">
            {position}
          </span>
        )}
        {quality.label && (
          <span className={cn("absolute bottom-0 right-0 rounded-tl-[5px] bg-well px-2 py-0.5 text-[12px] font-bold", quality.text)}>
            {quality.label}
          </span>
        )}
      </span>
      <span
        className={cn(
          "block h-[42px] shrink-0 bg-panel px-2 py-1 text-[12.5px] font-semibold leading-[17px]",
          !entry.enabled && "text-muted",
        )}
      >
        <span className="line-clamp-2">{titleOf(entry)}</span>
      </span>
    </span>
  );
}

function Details({
  entry,
  library,
  index,
  count,
  busy,
  onToggle,
  onRemove,
  onMove,
  onUpdate,
  onVariant,
  onSelect,
  onClose,
}: {
  entry: InstalledEntry;
  library: Library;
  /** Position among enabled mods, or -1. */
  index: number;
  count: number;
  busy: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onMove: (to: number) => void;
  onUpdate: () => void;
  onVariant: (names: string[]) => void;
  onSelect: (path: string) => void;
  onClose: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const update = updateFor(library, entry);
  const clashes = useMemo(() => clashesFor(library, entry), [library, entry]);
  const profileUrl = entry.manifest?.profileUrl;

  useEffect(() => setConfirming(false), [entry.path]);
  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 5000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  return (
    <aside className="flex w-[336px] shrink-0 flex-col overflow-y-auto bg-panel" aria-label={titleOf(entry)}>
      <div className="relative aspect-[16/10] shrink-0 bg-slot">
        <Artwork src={entry.manifest?.thumbnail} />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="absolute right-2 top-2 rounded-[5px] bg-well p-1.5 hover:bg-armed"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-5 p-4">
        <div>
          <h2 className="text-[18px] font-bold leading-snug">{titleOf(entry)}</h2>
          <p className="mt-1 text-[13px] text-muted">
            {formatBytes(entry.sizeBytes)}, {entry.manifest ? "installed" : "changed"}{" "}
            {relativeTime(entry.manifest?.installedAt ?? entry.modified)}
          </p>
          <div className="mt-2">
            <ClassIcons classes={entry.classes} />
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 rounded-[5px] bg-base px-3 py-2.5">
          <span className="font-semibold">{entry.enabled ? "Enabled" : "Disabled"}</span>
          <Switch checked={entry.enabled} onChange={onToggle} disabled={busy} label={`Enable ${titleOf(entry)}`} />
        </label>

        {update && (
          <div>
            <Button tone="primary" className="w-full" disabled={busy} onClick={onUpdate}>
              Update
            </Button>
            <p className="mt-1.5 text-[13px] text-muted">
              {update.update.reason === "missing_file"
                ? `Replaced on GameBanana by ${update.update.fileName}.`
                : "The author uploaded this file again with changes."}
            </p>
          </div>
        )}

        {entry.vpks.length > 1 && (
          <fieldset>
            <legend className="mb-1.5 font-semibold">Version in use</legend>
            <p className="mb-2 text-[13px] text-muted">This mod comes with {entry.vpks.length} versions. TF2 loads the ones you tick.</p>
            {entry.vpks.map((name) => {
              const active = entry.activeVpks.includes(name);
              return (
                <label key={name} className="flex cursor-pointer items-center gap-2.5 rounded-[5px] px-1 py-1.5 hover:bg-slot">
                  <input
                    type="checkbox"
                    checked={active}
                    disabled={busy || (active && entry.activeVpks.length === 1)}
                    onChange={() =>
                      onVariant(active ? entry.activeVpks.filter((item) => item !== name) : [...entry.activeVpks, name])
                    }
                    className="h-4 w-4 shrink-0 accent-red"
                  />
                  <span className="min-w-0 break-words text-[13.5px]">{name.replace(/\.vpk$/i, "")}</span>
                </label>
              );
            })}
          </fieldset>
        )}

        {index >= 0 && count > 1 && (
          <div>
            <p className="font-semibold">
              Load order: {index + 1} of {count}
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button disabled={busy || index === 0} onClick={() => onMove(index - 1)}>
                Earlier
              </Button>
              <Button disabled={busy || index === count - 1} onClick={() => onMove(index + 1)}>
                Later
              </Button>
            </div>
          </div>
        )}

        {clashes.length > 0 && (
          <div>
            <p className="font-semibold">Changes the same files as</p>
            <ul className="mt-2 space-y-2">
              {clashes.map((clash) => (
                <li key={clash.other.path} className="rounded-[5px] bg-base px-3 py-2 text-[13px]">
                  <button
                    type="button"
                    onClick={() => onSelect(clash.other.path)}
                    className="text-left font-semibold underline decoration-tan underline-offset-2 hover:decoration-cream"
                  >
                    {titleOf(clash.other)}
                  </button>
                  <p className="text-muted">
                    {clash.wins ? "This mod wins" : "The other mod wins"} on {plural(clash.files.length, "file")}.
                  </p>
                  <details className="mt-1 text-muted">
                    <summary className="cursor-pointer hover:text-cream">Show files</summary>
                    <ul className="mt-1 max-h-40 overflow-y-auto text-[12px]">
                      {clash.files.map((file) => (
                        <li key={file} className="break-all py-0.5">
                          {file}
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-col gap-2 border-t border-line pt-4">
          {profileUrl && (
            <Button onClick={() => void openUrl(profileUrl).catch(complain)}>
              {profileUrl.includes("gamebanana.com") ? "Open on GameBanana" : "Open web page"}
            </Button>
          )}
          <Button onClick={() => void api.openFolder(entry.path).catch(complain)}>{revealLabel}</Button>
          <Button
            tone={confirming ? "danger" : "quiet"}
            disabled={busy}
            onClick={() => (confirming ? onRemove() : setConfirming(true))}
          >
            {confirming ? "Delete its files for good" : "Uninstall"}
          </Button>
        </div>
      </div>
    </aside>
  );
}

export default function Backpack({
  tf2,
  onOpenSettings,
  onBrowse,
}: {
  tf2: Tf2State;
  onOpenSettings: () => void;
  onBrowse: () => void;
}) {
  const library = useLibrary();
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const press = useRef<{ index: number; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const scroller = useRef<HTMLDivElement | null>(null);

  const entries = library.entries ?? [];
  const enabled = entries.filter((entry) => entry.enabled);
  const disabled = entries.filter((entry) => !entry.enabled);
  const current = entries.find((entry) => entry.path === selected) ?? null;
  const broken = entries.filter(isNotLoading);
  const mixedOrder = hasMixedOrder(entries);

  const needle = filter.trim().toLowerCase();
  const matches = (entry: InstalledEntry) =>
    !needle || titleOf(entry).toLowerCase().includes(needle) || entry.classes.some((name) => name.includes(needle));

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      press.current = null;
      setDrag((active) => {
        if (!active) setSelected(null);
        return null;
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** Run a change, then rescan. `work` may return the mod to select afterwards. */
  const act = async (work: () => Promise<string | null | void>) => {
    setBusy(true);
    try {
      const next = await work();
      await refreshLibrary();
      if (next !== undefined) setSelected(next);
    } catch (err) {
      complain(err);
      await refreshLibrary();
    } finally {
      setBusy(false);
    }
  };

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= enabled.length) return;
    const paths = enabled.map((entry) => entry.path);
    const [moved] = paths.splice(from, 1);
    paths.splice(to, 0, moved);
    void act(async () => (await api.setModOrder(paths))[to]);
  };

  const repair = () =>
    act(async () => {
      const report = await api.repairMods();
      if (report.failed.length > 0) complain(report.failed.join("\n"));
      if (report.unpacked > 0) say(`${plural(report.unpacked, "mod")} will load next time you start TF2.`);
      else if (report.failed.length === 0) say("Load order fixed.");
      return null;
    });

  const check = async () => {
    try {
      const count = await checkForUpdates(true);
      say(count > 0 ? `${plural(count, "update")} available.` : "Every mod is up to date.");
    } catch (err) {
      complain(err);
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    const start = press.current;
    if (!start) return;
    if (!drag && Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_THRESHOLD) return;
    if (!drag) event.currentTarget.setPointerCapture(event.pointerId);

    const box = scroller.current?.getBoundingClientRect();
    if (box && scroller.current) {
      if (event.clientY < box.top + 50) scroller.current.scrollTop -= 14;
      if (event.clientY > box.bottom - 50) scroller.current.scrollTop += 14;
    }
    const target = document
      .elementsFromPoint(event.clientX, event.clientY)
      .map((element) => element.closest<HTMLElement>("[data-slot]"))
      .find((element) => element != null);
    const over = target ? Number(target.dataset.slot) : (drag?.over ?? start.index);
    setDrag({ from: start.index, over, x: event.clientX, y: event.clientY });
  };

  const onPointerUp = () => {
    if (drag) {
      suppressClick.current = true;
      window.setTimeout(() => (suppressClick.current = false), 0);
      move(drag.from, drag.over);
    }
    press.current = null;
    setDrag(null);
  };

  const onSlotKey = (event: KeyboardEvent, index: number) => {
    if (!event.altKey || busy || needle) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      move(index, index - 1);
    } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      move(index, index + 1);
    }
  };

  const select = (entry: InstalledEntry) => {
    if (suppressClick.current) return;
    setSelected((path) => (path === entry.path ? null : entry.path));
  };

  if (!tf2.tf2Path) {
    return (
      <EmptyState
        title="Where is TF2?"
        message="ModFortress could not find Team Fortress 2 in your Steam libraries."
        action={
          <Button tone="primary" onClick={onOpenSettings}>
            Choose the game folder
          </Button>
        }
      />
    );
  }

  const grid = "grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(148px,1fr))]";
  const dragged = drag ? enabled[drag.from] : null;

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title="Backpack"
          summary={
            enabled.length > 1
              ? "Drag to change the load order. When two mods change the same file, the earlier one wins."
              : "Everything you have installed."
          }
        >
          {entries.length > 0 && (
            <>
              <TextInput
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Find a mod"
                aria-label="Find an installed mod"
                className="max-w-[180px]"
              />
              <Button busy={library.checking} onClick={() => void check()}>
                Check for updates
              </Button>
            </>
          )}
        </PageHeader>

        <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-6">
          {library.error && (
            <Notice tone="bad" action={<Button onClick={() => void refreshLibrary()}>Try again</Button>}>
              {library.error}
            </Notice>
          )}

          {(broken.length > 0 || mixedOrder) && (
            <Notice
              tone="warn"
              action={
                <Button tone="primary" busy={busy} onClick={() => void repair()}>
                  {broken.length > 0 ? `Fix ${plural(broken.length, "mod")}` : "Fix the order"}
                </Button>
              }
            >
              {broken.length > 0 ? (
                <>
                  <p className="font-semibold">
                    TF2 is ignoring {broken.length === 1 ? "one of your mods" : `${broken.length} of your mods`}.
                  </p>
                  <p className="text-[13px] text-muted">
                    An older version of ModFortress installed them where the game doesn't look. Close TF2 before fixing
                    them.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold">Some mods load in the wrong order.</p>
                  <p className="text-[13px] text-muted">
                    An older version of ModFortress numbered their folders in a way TF2 sorts differently.
                  </p>
                </>
              )}
            </Notice>
          )}

          {library.entries === null && <Loading>Looking through tf/custom…</Loading>}

          {library.entries && entries.length === 0 && !library.error && (
            <EmptyState
              title="Your backpack is empty"
              message="Pick something from GameBanana, or drop a .zip, .7z or .vpk anywhere on this window."
              action={
                <Button tone="primary" onClick={onBrowse}>
                  Browse mods
                </Button>
              }
            />
          )}

          {enabled.length > 0 && (
            <ol className={cn(grid, drag && "cursor-grabbing")}>
              {enabled.map((entry, index) =>
                matches(entry) ? (
                  <li key={entry.path} data-slot={index} className="relative aspect-square">
                    <button
                      type="button"
                      aria-pressed={selected === entry.path}
                      aria-label={`${titleOf(entry)}, position ${index + 1}`}
                      onClick={() => select(entry)}
                      onKeyDown={(event) => onSlotKey(event, index)}
                      onPointerDown={(event) => {
                        if (event.button === 0 && !busy && !needle) {
                          press.current = { index, x: event.clientX, y: event.clientY };
                        }
                      }}
                      onPointerMove={onPointerMove}
                      onPointerUp={onPointerUp}
                      onPointerCancel={() => {
                        press.current = null;
                        setDrag(null);
                      }}
                      className={cn(
                        "h-full w-full rounded-[6px] transition-[filter] hover:brightness-115",
                        drag?.from === index && "opacity-30",
                      )}
                    >
                      <Slot entry={entry} library={library} selected={selected === entry.path} position={index + 1} />
                    </button>
                    {drag && drag.over === index && drag.over !== drag.from && (
                      <span
                        className={cn(
                          "pointer-events-none absolute inset-y-0 w-1 rounded bg-cream",
                          drag.over < drag.from ? "-left-[7px]" : "-right-[7px]",
                        )}
                      />
                    )}
                  </li>
                ) : null,
              )}
            </ol>
          )}

          {disabled.some(matches) && (
            <section>
              <h2 className="font-display mb-2.5 mt-2 text-[18px]">Disabled</h2>
              <ul className={grid}>
                {disabled.filter(matches).map((entry) => (
                  <li key={entry.path} className="aspect-square">
                    <button
                      type="button"
                      aria-pressed={selected === entry.path}
                      onClick={() => select(entry)}
                      className="h-full w-full rounded-[6px] transition-[filter] hover:brightness-115"
                    >
                      <Slot entry={entry} library={library} selected={selected === entry.path} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {needle && !entries.some(matches) && <p className="py-10 text-center text-muted">No installed mod matches “{filter.trim()}”.</p>}
        </div>
      </div>

      {current && (
        <Details
          entry={current}
          library={library}
          index={enabled.indexOf(current)}
          count={enabled.length}
          busy={busy}
          onClose={() => setSelected(null)}
          onSelect={setSelected}
          onToggle={() => void act(() => api.setModEnabled(current.path, !current.enabled))}
          onMove={(to) => move(enabled.indexOf(current), to)}
          onVariant={(names) =>
            void act(async () => {
              await api.setActiveVpks(current.path, names);
            })
          }
          onRemove={() =>
            void act(async () => {
              await api.uninstallMod(current.path);
              say(`Uninstalled ${titleOf(current)}.`);
              return null;
            })
          }
          onUpdate={() => {
            const update = updateFor(library, current);
            if (!update) return;
            void act(async () => {
              const done = await startModUpdate(titleOf(current), update.modId, current.path, update.update.fileId);
              if (done) await checkForUpdates(false);
            });
          }}
        />
      )}

      {drag && dragged && (
        <div
          className="pointer-events-none fixed z-50 h-[130px] w-[130px] -translate-x-1/2 -translate-y-1/2 rotate-2 shadow-2xl"
          style={{ left: drag.x, top: drag.y }}
        >
          <Slot entry={dragged} library={library} selected={false} />
        </div>
      )}
    </div>
  );
}
