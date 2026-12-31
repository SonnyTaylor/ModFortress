import { useEffect, useMemo, useState } from "react";

import { api } from "../lib/api";
import { cn, plural } from "../lib/format";
import { refreshLibrary, titleOf, useLibrary } from "../lib/library";
import { complain } from "../lib/toast";
import type { CategoryNode, InstalledEntry } from "../lib/types";
import { Artwork, Button, EmptyState, Loading, Switch } from "./ui";

interface ClassEntry {
  key: string;
  label: string;
}

/** Grouped the way the class select screen groups them. */
const ROLES: { label: string; classes: ClassEntry[] }[] = [
  {
    label: "Offense",
    classes: [
      { key: "scout", label: "Scout" },
      { key: "soldier", label: "Soldier" },
      { key: "pyro", label: "Pyro" },
    ],
  },
  {
    label: "Defense",
    classes: [
      { key: "demoman", label: "Demoman" },
      { key: "heavy", label: "Heavy" },
      { key: "engineer", label: "Engineer" },
    ],
  },
  {
    label: "Support",
    classes: [
      { key: "medic", label: "Medic" },
      { key: "sniper", label: "Sniper" },
      { key: "spy", label: "Spy" },
    ],
  },
];
const CLASSES = ROLES.flatMap((role) => role.classes);
const LAST_CLASS_KEY = "modfortress.loadout.class";

export default function Loadout({
  onBrowseClass,
}: {
  onBrowseClass: (categoryId: number, label: string) => void;
}) {
  const library = useLibrary();
  const [activeKey, setActiveKey] = useState(() => window.localStorage.getItem(LAST_CLASS_KEY) ?? "scout");
  const [tree, setTree] = useState<CategoryNode[]>([]);
  const [busy, setBusy] = useState(false);
  const active = CLASSES.find((entry) => entry.key === activeKey) ?? CLASSES[0];

  useEffect(() => {
    window.localStorage.setItem(LAST_CLASS_KEY, active.key);
  }, [active.key]);

  useEffect(() => {
    // Only the "find more" button depends on this, so failing quietly is fine.
    api.categoryTree("Mod").then(setTree).catch(() => undefined);
  }, []);

  const category = useMemo(
    () =>
      tree
        .find((node) => node.name.toLowerCase() === "skins")
        ?.children.find((node) => node.name.toLowerCase() === `the ${active.key}`),
    [tree, active.key],
  );

  const forClass = (key: string) => (library.entries ?? []).filter((entry) => entry.classes.includes(key));
  const mods = forClass(active.key);

  const toggle = async (entry: InstalledEntry) => {
    setBusy(true);
    try {
      await api.setModEnabled(entry.path, !entry.enabled);
    } catch (err) {
      complain(err);
    } finally {
      await refreshLibrary();
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap gap-x-8 gap-y-3 bg-panel px-6 py-4" role="tablist" aria-label="Class">
        {ROLES.map((role) => (
          <div key={role.label}>
            <p className="mb-1.5 text-[13px] font-semibold text-muted">{role.label}</p>
            <div className="flex gap-2">
              {role.classes.map((entry) => {
                const count = forClass(entry.key).length;
                const chosen = entry.key === active.key;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    role="tab"
                    aria-selected={chosen}
                    aria-label={`${entry.label}, ${plural(count, "mod")}`}
                    title={entry.label}
                    onClick={() => setActiveKey(entry.key)}
                    className={cn(
                      "relative h-14 w-14 rounded-[6px] border-2 transition-colors",
                      chosen ? "border-cream bg-tan" : "border-transparent bg-slot hover:bg-armed",
                    )}
                  >
                    <img
                      src={`/icons/${entry.key}.png`}
                      alt=""
                      className={cn("h-full w-full rounded-[4px] object-cover", !chosen && "opacity-75")}
                    />
                    {count > 0 && (
                      <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-[4px] bg-unique px-1 text-[12px] font-bold text-well">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="relative hidden w-[40%] max-w-[480px] shrink-0 items-end justify-center overflow-hidden lg:flex">
          <img
            key={active.key}
            src={`/portraits/${active.key}.jpg`}
            alt=""
            draggable={false}
            className="portrait h-full max-h-[720px] w-full object-cover object-bottom"
          />
        </div>

        <div className="min-w-0 flex-1 overflow-y-auto px-6 py-6">
          <div className="mb-5 flex items-end gap-4">
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-[40px]">{active.label}</h1>
              <p className="mt-1 text-muted">
                {mods.length === 0 ? "Stock look and sound" : `${plural(mods.length, "mod")} for this class`}
              </p>
            </div>
            {category && mods.length > 0 && (
              <Button onClick={() => onBrowseClass(category.id, active.label)}>Find more skins</Button>
            )}
          </div>

          {library.entries === null && <Loading>Looking through tf/custom…</Loading>}

          {library.entries && mods.length === 0 && (
            <EmptyState
              title="Nothing equipped"
              message={
                category?.itemCount
                  ? `GameBanana has ${category.itemCount.toLocaleString()} ${active.label} skins to choose from.`
                  : `None of your mods change the ${active.label}.`
              }
              action={
                category && (
                  <Button tone="primary" onClick={() => onBrowseClass(category.id, active.label)}>
                    Browse {active.label} skins
                  </Button>
                )
              }
            />
          )}

          <ul className="space-y-2">
            {mods.map((entry) => (
              <li
                key={entry.path}
                className={cn(
                  "flex items-center gap-4 rounded-[6px] border-2 bg-slot pr-4",
                  entry.enabled ? "border-unique/70" : "border-line",
                )}
              >
                <span
                  className={cn(
                    "h-[72px] w-[116px] shrink-0 overflow-hidden rounded-l-[4px]",
                    !entry.enabled && "opacity-45 grayscale",
                  )}
                >
                  <Artwork src={entry.manifest?.thumbnail} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-semibold">{titleOf(entry)}</span>
                  <span className="text-[13px] text-muted">{entry.enabled ? "Equipped" : "Not equipped"}</span>
                </span>
                <Switch
                  checked={entry.enabled}
                  disabled={busy}
                  onChange={() => void toggle(entry)}
                  label={`Enable ${titleOf(entry)}`}
                />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
