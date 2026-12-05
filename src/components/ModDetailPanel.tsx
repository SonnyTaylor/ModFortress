import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes, formatCount, formatDate, fileExtension } from "../lib/format";
import { hasActiveInstall, startInstall, useInstalls } from "../lib/installs";
import type { GameBananaImage, ModDetail, ModFile, Requirement } from "../lib/types";
import { Badge, ErrorBanner, Spinner } from "./ui";
import { CloseIcon, DownloadIcon, ExternalIcon, ShieldIcon } from "./icons";

function warningLabel(code: string): string {
  return code.replace(/[_-]+/g, " ").replace(/^\w/, (char) => char.toUpperCase());
}

function importanceLabel(requirement: Requirement): string {
  if (requirement.importance === 1) return "Required";
  if (requirement.importance === 2) return "Recommended";
  if (requirement.importance === 3) return "Optional";
  const lower = requirement.name.toLowerCase();
  if (lower.includes("optional")) return "Optional";
  if (lower.includes("recommended")) return "Recommended";
  return "Required";
}

function FileRow({
  file,
  installing,
  onInstall,
}: {
  file: ModFile;
  installing: boolean;
  onInstall: () => void;
}) {
  const clean = file.avResult?.toLowerCase() === "clean";
  const warn = file.warnings.length > 0;

  return (
    <div className="rounded-lg border border-white/5 bg-ink-850/70 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-zinc-400">
              {fileExtension(file.fileName) || "FILE"}
            </span>
            <p className="truncate text-[12.5px] font-medium text-zinc-100" title={file.fileName}>
              {file.fileName}
            </p>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">
            {formatBytes(file.size)}
            {file.dateAdded ? ` · ${formatDate(file.dateAdded)}` : ""}
            {file.downloadCount != null ? ` · ${formatCount(file.downloadCount)} downloads` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            title="Download only"
            disabled={!file.downloadUrl}
            onClick={() => {
              if (file.downloadUrl) void openUrl(file.downloadUrl).catch(() => undefined);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-zinc-300 transition hover:border-white/20 hover:text-zinc-100 disabled:opacity-40"
          >
            <DownloadIcon className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={installing}
            onClick={onInstall}
            className="flex items-center gap-1.5 rounded-md bg-ember-500 px-2.5 py-1 text-[11px] font-semibold text-ink-950 transition hover:bg-ember-400 disabled:opacity-60"
          >
            {installing && <Spinner className="h-3 w-3 text-ink-950" />}
            Install
          </button>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {clean && <Badge tone="good">AV clean</Badge>}
        {!clean && file.avResult && <Badge tone="warn">AV: {file.avResult}</Badge>}
        {file.warnings.map((warning) => (
          <Badge key={warning.code} tone="warn">
            {warningLabel(warning.code)}
          </Badge>
        ))}
        {!warn && file.analysisResult === "ok" && <Badge tone="neutral">Archive OK</Badge>}
        {file.md5 && (
          <span className="ml-auto font-mono text-[10px] text-zinc-600" title={file.md5}>
            md5 {file.md5.slice(0, 10)}…
          </span>
        )}
      </div>

      {warn && (
        <p className="mt-2 rounded-md bg-amber-500/5 px-2 py-1.5 text-[11px] text-amber-300/90">
          This archive contains executable files. ModFortress will never run them.
        </p>
      )}
    </div>
  );
}

export default function ModDetailPanel({
  section,
  id,
  onClose,
}: {
  section: string;
  id: number;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<ModDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeImage, setActiveImage] = useState(0);
  const jobs = useInstalls();
  const installing = hasActiveInstall(jobs, id);

  const installFile = (file: ModFile) => {
    if (!detail) return;
    void startInstall(detail.summary.name, section, detail.summary.id, file.id);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveImage(0);
    api
      .modDetail(section, id)
      .then((value) => {
        if (!cancelled) setDetail(value);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [section, id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const images: GameBananaImage[] = detail?.images ?? [];
  const hero = images[activeImage] ?? images[0];
  const files = detail?.files.filter((file) => !file.isArchived) ?? [];

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px]" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={detail?.summary.name ?? "Mod details"}
        className="animate-slide-in fixed right-0 top-0 z-50 flex h-full w-[560px] max-w-[92vw] flex-col border-l border-white/10 bg-ink-900 shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-white/5 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            {loading ? "Loading…" : (detail?.summary.category?.name ?? section)}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/5 hover:text-zinc-100"
            aria-label="Close details"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading && (
            <div className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-zinc-500">
              <Spinner />
              Fetching mod details…
            </div>
          )}

          {error && (
            <div className="p-4">
              <ErrorBanner message={error} />
            </div>
          )}

          {detail && (
            <div className="animate-fade-in">
              {hero && (
                <div className="relative bg-black">
                  <img
                    src={hero.full ?? hero.large ?? hero.medium ?? ""}
                    alt={hero.caption ?? ""}
                    className="max-h-[300px] w-full object-cover"
                  />
                </div>
              )}

              {images.length > 1 && (
                <div className="no-scrollbar flex gap-1.5 overflow-x-auto px-4 pt-3">
                  {images.map((image, index) => (
                    <button
                      key={index}
                      type="button"
                      onClick={() => setActiveImage(index)}
                      className={cn(
                        "h-14 w-24 shrink-0 overflow-hidden rounded-md border transition",
                        index === activeImage
                          ? "border-ember-500/60 opacity-100"
                          : "border-white/5 opacity-60 hover:opacity-100",
                      )}
                    >
                      <img
                        src={image.small ?? image.medium ?? ""}
                        alt=""
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    </button>
                  ))}
                </div>
              )}

              <div className="px-4 pb-2 pt-4">
                <div className="flex items-start gap-2">
                  <h2 className="font-display min-w-0 flex-1 text-[19px] leading-snug text-cream">
                    {detail.summary.name}
                  </h2>
                  {detail.isNsfw && <Badge tone="bad">NSFW</Badge>}
                  {detail.summary.isObsolete && <Badge tone="bad">Obsolete</Badge>}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-zinc-500">
                  {detail.summary.submitter && (
                    <span className="text-zinc-400">by {detail.summary.submitter.name}</span>
                  )}
                  {detail.summary.version && <span>v{detail.summary.version}</span>}
                  {detail.summary.dateModified && <span>updated {formatDate(detail.summary.dateModified)}</span>}
                  {detail.summary.downloadCount != null && (
                    <span>{formatCount(detail.summary.downloadCount)} downloads</span>
                  )}
                  {detail.summary.likeCount != null && (
                    <span>{formatCount(detail.summary.likeCount)} likes</span>
                  )}
                </div>

                {detail.requirements.length > 0 && (
                  <div className="mt-4 rounded-lg border border-white/5 bg-ink-850/60 p-3">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      <ShieldIcon className="h-3.5 w-3.5" /> Requirements
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {detail.requirements.map((requirement, index) => {
                        const importance = importanceLabel(requirement);
                        return (
                          <li key={`${requirement.name}-${index}`} className="flex items-start gap-2 text-[12px]">
                            <Badge tone={importance === "Required" ? "bad" : importance === "Recommended" ? "warn" : "neutral"}>
                              {importance}
                            </Badge>
                            <span className="min-w-0 flex-1 text-zinc-300">{requirement.name}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                <div className="mt-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Description</p>
                  <p className="mt-1.5 whitespace-pre-line text-[12.5px] leading-relaxed text-zinc-300">
                    {detail.description || "No description provided."}
                  </p>
                </div>

                <div className="mt-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Files ({files.length})
                  </p>
                  <div className="mt-2 space-y-2">
                    {files.length === 0 && (
                      <p className="rounded-lg border border-white/5 bg-ink-850/60 px-3 py-2.5 text-[12px] text-zinc-500">
                        No downloadable files are attached to this submission.
                      </p>
                    )}
                    {files.map((file) => (
                      <FileRow
                        key={file.id}
                        file={file}
                        installing={installing}
                        onInstall={() => installFile(file)}
                      />
                    ))}
                  </div>
                </div>

                {detail.archivedFiles.length > 0 && (
                  <p className="mt-3 text-[11px] text-zinc-600">
                    {detail.archivedFiles.length} archived version
                    {detail.archivedFiles.length === 1 ? "" : "s"} not shown.
                  </p>
                )}

                <p className="mt-4 rounded-lg border border-dashed border-white/10 px-3 py-2 text-[11px] leading-relaxed text-zinc-500">
                  Installs unpack into <span className="font-mono text-zinc-400">tf/custom/&lt;order&gt;_&lt;slug&gt;</span>{" "}
                  with a manifest, so you can disable or remove it from the Installed tab later.
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-white/5 px-4 py-3">
          <button
            type="button"
            disabled={!detail?.summary.profileUrl}
            onClick={() => {
              if (detail?.summary.profileUrl) void openUrl(detail.summary.profileUrl).catch(() => undefined);
            }}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-[12px] font-medium text-zinc-200 transition hover:border-white/20 hover:bg-white/10 disabled:opacity-40"
          >
            <ExternalIcon className="h-3.5 w-3.5" />
            Open on GameBanana
          </button>
          <button
            type="button"
            disabled={!files[0] || installing}
            onClick={() => {
              const file = files[0];
              if (file) installFile(file);
            }}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-ember-500 px-3 py-2 text-[12px] font-semibold text-ink-950 transition hover:bg-ember-400 disabled:opacity-40"
          >
            {installing ? <Spinner className="h-3.5 w-3.5 text-ink-950" /> : <DownloadIcon className="h-3.5 w-3.5" />}
            {installing ? "Installing…" : "Install latest"}
          </button>
        </div>
      </aside>
    </>
  );
}
