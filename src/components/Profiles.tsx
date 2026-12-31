import { useCallback, useEffect, useState } from "react";

import { api } from "../lib/api";
import { formatDate, plural } from "../lib/format";
import { refreshLibrary, useLibrary } from "../lib/library";
import { complain, say } from "../lib/toast";
import type { Profile } from "../lib/types";
import { Button, EmptyState, Loading, PageHeader, TextInput } from "./ui";

export default function Profiles() {
  const library = useLibrary();
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const enabledCount = (library.entries ?? []).filter((entry) => entry.enabled).length;

  const load = useCallback(async () => {
    try {
      setProfiles(await api.listProfiles());
    } catch (err) {
      complain(err);
      setProfiles((current) => current ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!confirmId) return;
    const timer = window.setTimeout(() => setConfirmId(null), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmId]);

  const run = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    try {
      await work();
      await load();
    } catch (err) {
      complain(err);
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run("save", async () => {
      const profile = await api.saveProfile(name.trim());
      setName("");
      say(`Saved ${profile.name}.`);
    });

  const apply = (profile: Profile) =>
    run(profile.id, async () => {
      try {
        const report = await api.applyProfile(profile.id);
        const gone = report.missing > 0 ? ` ${plural(report.missing, "mod")} in it no longer installed.` : "";
        say(`Switched to ${profile.name}.${gone}`);
      } finally {
        await refreshLibrary();
      }
    });

  const remove = (profile: Profile) => {
    if (confirmId !== profile.id) {
      setConfirmId(profile.id);
      return;
    }
    setConfirmId(null);
    void run(profile.id, async () => {
      await api.deleteProfile(profile.id);
      say(`Deleted ${profile.name}. Your mods are untouched.`);
    });
  };

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Profiles" summary="Save which mods are on and their order, then switch back any time." />
      <div className="max-w-[860px] space-y-5 px-6 pb-8">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && !busy) void save();
          }}
        >
          <TextInput
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Name this setup, like Competitive"
            aria-label="Profile name"
          />
          <Button type="submit" tone="primary" busy={busy === "save"} disabled={!name.trim()} className="shrink-0">
            Save {plural(enabledCount, "enabled mod")}
          </Button>
        </form>

        {profiles === null && <Loading>Loading profiles…</Loading>}
        {profiles?.length === 0 && (
          <EmptyState
            title="No profiles yet"
            message="Set up your Backpack the way you like it for one kind of game, then save it here."
          />
        )}

        <ul className="space-y-2">
          {profiles?.map((profile) => (
            <li key={profile.id} className="flex items-center gap-3 rounded-[6px] bg-slot px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[16px] font-bold">{profile.name}</p>
                <p className="text-[13px] text-muted">
                  {plural(profile.entries.filter((entry) => entry.enabled).length, "mod")}, saved{" "}
                  {formatDate(profile.createdAt)}
                </p>
              </div>
              <Button
                tone={confirmId === profile.id ? "danger" : "quiet"}
                disabled={busy !== null}
                onClick={() => remove(profile)}
              >
                {confirmId === profile.id ? "Delete this profile" : "Delete"}
              </Button>
              <Button busy={busy === profile.id} disabled={busy !== null} onClick={() => void apply(profile)}>
                Switch to this
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
