import { useCallback, useEffect, useState } from "react";

import { api } from "../lib/api";
import { cn, formatDate } from "../lib/format";
import type { Profile } from "../lib/types";
import { Badge, EmptyState, ErrorBanner, Spinner } from "./ui";
import { BookmarkIcon, TrashIcon } from "./icons";

export default function Profiles() {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setProfiles(await api.listProfiles());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setProfiles([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!confirmId) return;
    const timer = window.setTimeout(() => setConfirmId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmId]);

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy("save");
    setError(null);
    try {
      await api.saveProfile(trimmed);
      setName("");
      setMessage(`Saved “${trimmed}” from the current setup.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const apply = async (profile: Profile) => {
    setBusy(profile.id);
    setError(null);
    setMessage(null);
    try {
      const report = await api.applyProfile(profile.id);
      setMessage(
        `Applied “${profile.name}” — ${report.enabled} enabled, ${report.disabled} disabled` +
          (report.missing > 0 ? `, ${report.missing} missing` : "") +
          ".",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (profile: Profile) => {
    if (confirmId !== profile.id) {
      setConfirmId(profile.id);
      return;
    }
    setConfirmId(null);
    setBusy(profile.id);
    try {
      await api.deleteProfile(profile.id);
      setMessage(`Deleted “${profile.name}”.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto flex max-w-[820px] flex-col gap-4">
        <div className="flex items-baseline gap-3">
          <h1 className="font-display text-[17px] tracking-[0.06em] text-cream">PROFILES</h1>
          <p className="text-[11.5px] text-zinc-500">
            Snapshot the enabled set and load order, then restore it in one click.
          </p>
        </div>

        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
        {message && (
          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-4 py-2.5 text-[12px] text-emerald-200">
            {message}
          </div>
        )}

        <section className="rounded-xl border border-white/5 bg-ink-850/60 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            Save current setup
          </p>
          <div className="mt-2 flex gap-2">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void save();
              }}
              placeholder="Profile name, e.g. Competitive or Vanilla+"
              spellCheck={false}
              className="h-8 min-w-0 flex-1 rounded-lg border border-white/8 bg-ink-900 px-2.5 text-[12px] text-zinc-200 placeholder:text-zinc-600 focus:border-ember-500/50 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void save()}
              disabled={!name.trim() || busy !== null}
              className="flex items-center gap-1.5 rounded-lg bg-ember-500 px-3 py-1.5 text-[12px] font-semibold text-ink-950 transition hover:bg-ember-400 disabled:opacity-40"
            >
              {busy === "save" && <Spinner className="h-3.5 w-3.5 text-ink-950" />}
              Save profile
            </button>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
            Captures every mod in <span className="font-mono text-zinc-500">tf/custom</span> and the stash with its
            enabled state and order. Applying a profile enables exactly its mods, disables everything else and
            restores the order.
          </p>
        </section>

        {profiles === null && (
          <div className="flex h-32 items-center justify-center gap-2 text-sm text-zinc-500">
            <Spinner /> Loading profiles…
          </div>
        )}

        {profiles && profiles.length === 0 && (
          <EmptyState
            title="No profiles yet"
            message="Install a few mods, arrange them in Installed, then save the setup here."
          />
        )}

        {profiles && profiles.length > 0 && (
          <ul className="space-y-2">
            {profiles.map((profile) => {
              const enabled = profile.entries.filter((entry) => entry.enabled).length;
              const disabled = profile.entries.length - enabled;
              return (
                <li
                  key={profile.id}
                  className="flex items-center gap-3 rounded-xl border border-white/5 bg-ink-850/60 px-4 py-3"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ember-500/10 text-ember-400">
                    <BookmarkIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-[13px] font-medium text-zinc-100">{profile.name}</p>
                      <Badge tone="neutral">{enabled} enabled</Badge>
                      {disabled > 0 && <Badge tone="neutral">{disabled} disabled</Badge>}
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      saved {formatDate(profile.createdAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void apply(profile)}
                    disabled={busy !== null}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50",
                      "border border-white/10 bg-white/5 text-zinc-200 hover:border-ember-500/40 hover:text-ember-300",
                    )}
                  >
                    {busy === profile.id ? <Spinner className="h-3 w-3" /> : null}
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(profile)}
                    disabled={busy !== null}
                    className={cn(
                      "flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition disabled:opacity-50",
                      confirmId === profile.id
                        ? "bg-red-500/20 text-red-300 ring-1 ring-inset ring-red-500/40"
                        : "text-zinc-500 hover:bg-white/5 hover:text-red-300",
                    )}
                    title={confirmId === profile.id ? "Click again to delete" : "Delete profile"}
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                    {confirmId === profile.id && "Delete?"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
