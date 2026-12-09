import { useEffect, useState } from "react";
import { openPath } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import type { AppStatus, SchemeStatus, Settings, Tf2State } from "../lib/types";
import { Badge, ErrorBanner, Spinner } from "./ui";
import { ChevronIcon, FolderIcon, ShieldIcon } from "./icons";

function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description: string;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-6 py-3">
      <span className="min-w-0">
        <span className="block text-[12.5px] font-medium text-zinc-200">{label}</span>
        <span className="mt-0.5 block text-[11.5px] leading-relaxed text-zinc-500">{description}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={
          checked
            ? "relative mt-0.5 h-5 w-9 shrink-0 rounded-full bg-ember-500 transition"
            : "relative mt-0.5 h-5 w-9 shrink-0 rounded-full bg-white/10 transition"
        }
      >
        <span
          className={
            checked
              ? "absolute left-[18px] top-0.5 h-4 w-4 rounded-full bg-ink-950 transition"
              : "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-zinc-400 transition"
          }
        />
      </button>
    </label>
  );
}

function Card({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-white/5 bg-ink-850/60">
      <header className="flex items-center gap-2 border-b border-white/5 px-4 py-2.5">
        {icon}
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">{title}</h2>
      </header>
      <div className="px-4 py-3">{children}</div>
    </section>
  );
}

export default function SettingsView({
  status,
  settings,
  onSaved,
}: {
  status: AppStatus;
  settings: Settings;
  onSaved: (next: Settings) => void;
}) {
  const [draft, setDraft] = useState<Settings>(settings);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detect, setDetect] = useState<Tf2State | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [scheme, setScheme] = useState<SchemeStatus | null>(null);
  const [schemeBusy, setSchemeBusy] = useState(false);

  const tf2 = detect ?? status.tf2;

  useEffect(() => {
    let cancelled = false;
    api
      .schemeStatus()
      .then((next) => {
        if (!cancelled) setScheme(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const setSchemeEnabled = async (enabled: boolean) => {
    setSchemeBusy(true);
    setError(null);
    try {
      setScheme(await api.setSchemeRegistered(enabled));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSchemeBusy(false);
    }
  };

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setSaved(false);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const next = await api.saveSettings({
        ...draft,
        tf2Path: draft.tf2Path?.trim() ? draft.tf2Path.trim() : null,
        proxy: draft.proxy?.trim() ? draft.proxy.trim() : null,
      });
      onSaved(next);
      setDraft(next);
      setSaved(true);
      setDetect(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const detectNow = async () => {
    setDetecting(true);
    setError(null);
    try {
      setDetect(await api.detectTf2());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDetecting(false);
    }
  };

  const clearCache = async () => {
    setClearing(true);
    setCleared(false);
    try {
      await api.clearCache();
      setCleared(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto flex max-w-[760px] flex-col gap-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-[17px] tracking-[0.06em] text-cream">SETTINGS</h1>
            <p className="mt-0.5 text-[12px] text-zinc-500">Detection, content, network and storage.</p>
          </div>
          <div className="flex items-center gap-2">
            {saved && <Badge tone="good">Saved</Badge>}
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="flex items-center gap-1.5 rounded-lg bg-ember-500 px-3.5 py-1.5 text-[12px] font-semibold text-ink-950 transition hover:bg-ember-400 disabled:opacity-50"
            >
              {saving && <Spinner className="h-3.5 w-3.5 text-ink-950" />}
              Save changes
            </button>
          </div>
        </div>

        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        <Card title="Team Fortress 2" icon={<ShieldIcon className="h-4 w-4 text-zinc-500" />}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={tf2.tf2Path ? "good" : "warn"}>
              {tf2.tf2Path ? `Detected (${tf2.source})` : "Not detected"}
            </Badge>
            {tf2.tf2Path && (
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500">{tf2.tf2Path}</span>
            )}
            <button
              type="button"
              onClick={() => void detectNow()}
              disabled={detecting}
              className="ml-auto flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-white/20 disabled:opacity-50"
            >
              {detecting && <Spinner className="h-3 w-3" />}
              Detect again
            </button>
          </div>

          <div className="mt-3 flex gap-2">
            <input
              value={draft.tf2Path ?? ""}
              onChange={(event) => update("tf2Path", event.target.value || null)}
              placeholder="Override path, e.g. D:\Games\Team Fortress 2"
              spellCheck={false}
              className="h-8 min-w-0 flex-1 rounded-lg border border-white/8 bg-ink-900 px-2.5 font-mono text-[11.5px] text-zinc-200 placeholder:font-sans placeholder:text-zinc-600 focus:border-ember-500/50 focus:outline-none"
            />
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
            Leave empty to auto-detect through Steam. Save first, then Detect to apply an override.
          </p>

          {tf2.issues.length > 0 && (
            <ul className="mt-3 space-y-1 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2">
              {tf2.issues.map((issue) => (
                <li key={issue} className="flex gap-2 text-[11.5px] text-amber-300/90">
                  <span className="text-amber-500/60">•</span>
                  <span className="min-w-0 break-words">{issue}</span>
                </li>
              ))}
            </ul>
          )}

          {tf2.customPath && (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-ink-900/60 px-3 py-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-zinc-300">Mods folder</p>
                <p className="truncate font-mono text-[10.5px] text-zinc-500">{tf2.customPath}</p>
              </div>
              <button
                type="button"
                onClick={() => void openPath(tf2.customPath ?? "").catch(() => undefined)}
                className="flex shrink-0 items-center gap-1.5 rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5"
              >
                <FolderIcon className="h-3.5 w-3.5" /> Open
              </button>
            </div>
          )}

          {tf2.libraries.length > 0 && (
            <details className="group mt-3">
              <summary className="flex cursor-pointer items-center gap-1 text-[11.5px] text-zinc-500 hover:text-zinc-300">
                <ChevronIcon className="h-3 w-3 transition-transform group-open:rotate-90" />
                {tf2.libraries.length} Steam {tf2.libraries.length === 1 ? "library" : "libraries"}
              </summary>
              <ul className="mt-1.5 space-y-0.5 pl-4">
                {tf2.libraries.map((library) => (
                  <li key={library} className="truncate font-mono text-[10.5px] text-zinc-600">
                    {library}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>

        <Card title="Content">
          <div className="divide-y divide-white/5">
            <Toggle
              checked={draft.showNsfw}
              onChange={(value) => update("showNsfw", value)}
              label="Show NSFW submissions"
              description="GameBanana flags mature content. When off, those submissions are hidden from browse and search."
            />
            <Toggle
              checked={draft.blurNsfw}
              onChange={(value) => update("blurNsfw", value)}
              label="Blur NSFW thumbnails"
              description="Card art is blurred until you open the detail panel."
            />
          </div>
        </Card>

        <Card title="Network">
          <label className="block text-[12.5px] font-medium text-zinc-200" htmlFor="proxy">
            HTTP/SOCKS proxy
          </label>
          <input
            id="proxy"
            value={draft.proxy ?? ""}
            onChange={(event) => update("proxy", event.target.value || null)}
            placeholder="http://127.0.0.1:8080 (optional)"
            spellCheck={false}
            className="mt-1.5 h-8 w-full rounded-lg border border-white/8 bg-ink-900 px-2.5 font-mono text-[11.5px] text-zinc-200 placeholder:font-sans placeholder:text-zinc-600 focus:border-ember-500/50 focus:outline-none"
          />
          <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
            All GameBanana traffic goes through the Rust backend with a 10 req/s client-side budget. Requests are
            cached locally for five minutes.
          </p>
        </Card>

        <Card title="One-click installs" icon={<ShieldIcon className="h-4 w-4 text-zinc-500" />}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={scheme?.registered ? "good" : "warn"}>
              {scheme ? (scheme.registered ? "Registered" : "Not registered") : "Checking…"}
            </Badge>
            <span className="text-[11.5px] text-zinc-500">modfortress://</span>
            <button
              type="button"
              onClick={() => void setSchemeEnabled(!scheme?.registered)}
              disabled={schemeBusy || !scheme}
              className="ml-auto flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-white/20 disabled:opacity-50"
            >
              {schemeBusy && <Spinner className="h-3 w-3" />}
              {scheme?.registered ? "Turn off" : "Register"}
            </button>
          </div>

          <p className="mt-2 truncate font-mono text-[10.5px] text-zinc-600">
            {scheme?.command ?? "No handler is registered for the scheme."}
          </p>
          <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
            Lets GameBanana's Install button open ModFortress. Registered for the current user only, so it needs no
            admin rights — and it has to be re-run after the app moves on disk.
          </p>
        </Card>

        <Card title="Storage">
          <dl className="grid gap-2 text-[11.5px]">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-zinc-500">App data</dt>
              <dd className="truncate font-mono text-[10.5px] text-zinc-300">{status.dataDir}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-zinc-500">Catalog</dt>
              <dd className="truncate font-mono text-[10.5px] text-zinc-300">{status.dbPath}</dd>
            </div>
          </dl>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void openPath(status.dataDir).catch(() => undefined)}
              className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-white/20"
            >
              <FolderIcon className="h-3.5 w-3.5" /> Open data folder
            </button>
            <button
              type="button"
              onClick={() => void clearCache()}
              disabled={clearing}
              className="flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/5 disabled:opacity-50"
            >
              {clearing && <Spinner className="h-3 w-3" />}
              {cleared ? "Cache cleared" : "Clear response cache"}
            </button>
          </div>
        </Card>

        <Card title="About">
          <div className="flex items-center gap-3">
            <img src="/icon.png" alt="" className="h-10 w-10 rounded-lg ring-1 ring-white/10" />
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] font-semibold text-zinc-100">ModFortress v{status.version}</p>
              <p className="text-[11.5px] text-zinc-500">
                Unofficial TF2 mod manager. Catalog and downloads by GameBanana. MIT licence.
              </p>
            </div>
            <img src="/icons/tf2-logo.png" alt="Team Fortress 2" className="h-9 w-9 opacity-90" />
          </div>
          <p className="mt-2 text-[10.5px] leading-relaxed text-zinc-600">
            Team Fortress 2 and its artwork are property of Valve. This is an unofficial fan project, not affiliated
            with or endorsed by Valve.
          </p>
        </Card>
      </div>
    </div>
  );
}
