import { useCallback, useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes, formatCount } from "../lib/format";
import { startInstall } from "../lib/installs";
import type { DeepLink, ModDetail, ModFile } from "../lib/types";
import { Badge, ErrorBanner, Spinner } from "./ui";

const PROFILE_BASE: Record<string, string> = {
  Mod: "mods",
  Sound: "sounds",
  Spray: "sprays",
  Script: "scripts",
};

/** Nothing is downloaded until the user has seen this and pressed Install. */
export default function DeepLinkSheet({
  link,
  onDismiss,
}: {
  link: DeepLink;
  onDismiss: () => void;
}) {
  const [detail, setDetail] = useState<ModDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [alreadyInstalled, setAlreadyInstalled] = useState(false);
  const [selected, setSelected] = useState<number | null>(link.fileId);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [value, installed] = await Promise.all([
        api.modDetail(link.section, link.modId),
        api.scanCustom().catch(() => []),
      ]);
      setDetail(value);
      setAlreadyInstalled(installed.some((entry) => entry.manifest?.modId === link.modId));
      // Honour the file in the link; otherwise default to the mod's newest file.
      setSelected((current) =>
        current != null && value.files.some((file) => file.id === current)
          ? current
          : (value.files[0]?.id ?? null),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [link.section, link.modId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDismiss]);

  const file: ModFile | null = useMemo(
    () => detail?.files.find((candidate) => candidate.id === selected) ?? detail?.files[0] ?? null,
    [detail, selected],
  );

  const linkFileMissing =
    detail != null && link.fileId != null && !detail.files.some((f) => f.id === link.fileId);

  const warnings = file?.warnings ?? [];
  const avClean = file?.avState ? /clean|ok|safe/i.test(file.avState) : null;

  async function confirm() {
    if (!detail || !file) return;
    setBusy(true);
    try {
      await startInstall(detail.summary.name, link.section, link.modId, file.id);
      onDismiss();
    } finally {
      setBusy(false);
    }
  }

  const thumbnail =
    detail?.summary.thumbnail?.large ??
    detail?.summary.thumbnail?.medium ??
    detail?.summary.thumbnail?.small ??
    null;

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="deeplink-title"
        className="animate-fade-in panel-texture flex max-h-[86vh] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-ink-850 shadow-2xl shadow-black/60"
      >
        <div className="flex items-center gap-2 border-b border-white/8 px-5 py-3">
          <span className="font-display text-[11px] tracking-[0.18em] text-ember-400">
            ONE-CLICK INSTALL
          </span>
          <Badge tone="neutral" className="ml-1">
            {link.section}
          </Badge>
          <button
            type="button"
            onClick={onDismiss}
            className="ml-auto rounded p-1 text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200"
            aria-label="Cancel"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading && (
            <div className="flex items-center gap-2 py-10 text-sm text-zinc-500">
              <Spinner /> Loading mod {link.modId}…
            </div>
          )}

          {!loading && error && (
            <div className="space-y-3">
              <ErrorBanner message={error} onRetry={() => void load()} />
              <button
                type="button"
                onClick={() =>
                  void openUrl(
                    `https://gamebanana.com/${PROFILE_BASE[link.section] ?? "mods"}/${link.modId}`,
                  ).catch(() => undefined)
                }
                className="text-[11.5px] text-zinc-400 underline decoration-white/20 underline-offset-2 hover:text-zinc-200"
              >
                Open this mod on GameBanana
              </button>
            </div>
          )}

          {!loading && !error && detail && (
            <div className="space-y-4">
              <div className="flex gap-3">
                {thumbnail ? (
                  <img
                    src={thumbnail}
                    alt=""
                    className="h-[72px] w-[72px] shrink-0 rounded-lg object-cover ring-1 ring-white/10"
                  />
                ) : (
                  <div className="h-[72px] w-[72px] shrink-0 rounded-lg bg-white/5 ring-1 ring-white/10" />
                )}
                <div className="min-w-0">
                  <p id="deeplink-title" className="truncate text-[15px] font-semibold text-cream">
                    {detail.summary.name}
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px] text-zinc-500">
                    {detail.summary.category?.name ?? "Uncategorised"}
                    {detail.summary.submitter ? ` · ${detail.summary.submitter.name}` : ""}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {formatCount(detail.summary.downloadCount)} downloads
                  </p>
                </div>
              </div>

              {alreadyInstalled && (
                <p className="rounded-md border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-200">
                  This mod already looks installed — continuing adds a second copy.
                </p>
              )}

              {linkFileMissing && (
                <p className="rounded-md border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-200">
                  The linked file is no longer offered. Pick a file below instead.
                </p>
              )}

              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                  File
                </p>
                {detail.files.length === 0 ? (
                  <p className="text-[12px] text-red-300">
                    This mod has no downloadable files.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {detail.files.map((candidate) => {
                      const active = candidate.id === file?.id;
                      return (
                        <li key={candidate.id}>
                          <button
                            type="button"
                            onClick={() => setSelected(candidate.id)}
                            className={cn(
                              "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left transition",
                              active
                                ? "border-ember-500/40 bg-ember-500/10"
                                : "border-white/8 bg-white/[0.02] hover:border-white/15 hover:bg-white/5",
                            )}
                          >
                            <span
                              className={cn(
                                "h-3 w-3 shrink-0 rounded-full border",
                                active ? "border-ember-400 bg-ember-500" : "border-white/25",
                              )}
                              aria-hidden="true"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12px] text-zinc-100">
                                {candidate.fileName}
                              </span>
                              <span className="mt-0.5 block truncate text-[10.5px] text-zinc-500">
                                {formatBytes(candidate.size)}
                                {candidate.md5 ? ` · md5 ${candidate.md5.slice(0, 8)}…` : ""}
                              </span>
                            </span>
                            {candidate.id === link.fileId && (
                              <Badge tone="accent">linked</Badge>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {file && (
                <div className="flex flex-wrap items-center gap-2">
                  {avClean != null && (
                    <Badge tone={avClean ? "good" : "warn"}>
                      {avClean ? "AV clean" : `AV: ${file.avState}`}
                    </Badge>
                  )}
                  {file.md5 && <Badge tone="neutral">MD5 verified after download</Badge>}
                </div>
              )}

              {warnings.length > 0 && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2">
                  <p className="text-[11.5px] font-semibold text-red-200">
                    GameBanana's archive scan flagged this file
                  </p>
                  <ul className="mt-1 space-y-1">
                    {warnings.map((warning) => (
                      <li key={warning.code} className="text-[11px] text-red-200/85">
                        <span className="font-medium">{warning.code.replace(/_/g, " ")}</span>
                        {warning.paths.length > 0 && (
                          <span className="text-red-200/60"> — {warning.paths.join(", ")}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-[10.5px] text-red-200/60">
                    ModFortress never runs installers — the archive is only extracted.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-white/8 px-5 py-3">
          <p className="min-w-0 flex-1 truncate text-[10.5px] text-zinc-600">{link.raw}</p>
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 transition hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={busy || loading || !!error || !file}
            className="rounded-md bg-ember-500 px-4 py-1.5 text-[12px] font-semibold text-white transition hover:bg-ember-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Installing…" : "Install"}
          </button>
        </div>
      </div>
    </div>
  );
}
