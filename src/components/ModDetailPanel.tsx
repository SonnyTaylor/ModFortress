import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes, formatCount, formatDate } from "../lib/format";
import { hasActiveInstall, startInstall, useInstalls } from "../lib/installs";
import { useLibrary } from "../lib/library";
import { complain } from "../lib/toast";
import type { ModDetail, Requirement } from "../lib/types";
import FileFacts from "./FileFacts";
import { Button, Loading, Notice } from "./ui";
import { CloseIcon } from "./icons";

function importanceOf(requirement: Requirement): string {
  if (requirement.importance === 2 || /recommended/i.test(requirement.name)) return "Recommended";
  if (requirement.importance === 3 || /optional/i.test(requirement.name)) return "Optional";
  return "Required";
}

export default function ModDetailPanel({
  section,
  id,
  canInstall,
  onClose,
  onShowInstalled,
}: {
  section: string;
  id: number;
  canInstall: boolean;
  onClose: () => void;
  onShowInstalled: () => void;
}) {
  const [detail, setDetail] = useState<ModDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [imageIndex, setImageIndex] = useState(0);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const installing = hasActiveInstall(useInstalls(), id);
  const installed = (useLibrary().entries ?? []).some(
    (entry) => entry.manifest?.modId === id && entry.manifest.section === section,
  );

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api
      .modDetail(section, id)
      .then((value) => {
        if (!cancelled) setDetail(value);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [section, id, attempt]);

  const imageCount = detail?.images.length ?? 0;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (imageCount < 2) return;
      if (event.key === "ArrowRight") setImageIndex((index) => (index + 1) % imageCount);
      if (event.key === "ArrowLeft") setImageIndex((index) => (index - 1 + imageCount) % imageCount);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, imageCount]);

  // Keyboard focus moves into the panel, and back to the card afterwards.
  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);

  const hero = detail?.images[imageIndex];
  const files = detail?.files.filter((file) => !file.isArchived) ?? [];
  const summary = detail?.summary;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-well/75" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={summary?.name ?? "Mod details"}
        className="sheet-in fixed inset-y-0 right-0 z-50 w-[640px] max-w-[92vw] overflow-y-auto bg-panel shadow-2xl"
      >
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="fixed right-5 top-3 z-10 rounded-[5px] bg-well p-2 hover:bg-armed"
        >
          <CloseIcon className="h-5 w-5" />
        </button>

        {!detail && !error && <Loading>Loading details…</Loading>}
        {error && (
          <div className="p-6 pt-16">
            <Notice tone="bad" action={<Button onClick={() => setAttempt((value) => value + 1)}>Try again</Button>}>
              {error}
            </Notice>
          </div>
        )}

        {detail && summary && (
          <>
            {hero && (
              <img
                src={hero.full ?? hero.large ?? hero.medium ?? ""}
                alt={hero.caption ?? ""}
                className="aspect-video w-full bg-well object-contain"
              />
            )}
            {imageCount > 1 && (
              <div className="flex gap-1.5 overflow-x-auto bg-well px-4 py-2">
                {detail.images.map((image, index) => (
                  <button
                    key={index}
                    type="button"
                    onClick={() => setImageIndex(index)}
                    aria-label={`Picture ${index + 1}`}
                    className={cn(
                      "h-12 w-20 shrink-0 overflow-hidden rounded-[4px] border-2",
                      index === imageIndex ? "border-cream" : "border-transparent opacity-60 hover:opacity-100",
                    )}
                  >
                    <img src={image.small ?? image.medium ?? ""} alt="" loading="lazy" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            )}

            <div className={cn("space-y-6 p-6", !hero && "pt-14")}>
              <div>
                <h2 className="select-text text-[26px] font-extrabold leading-tight">{summary.name}</h2>
                <p className="mt-1.5 text-muted">
                  {[
                    summary.submitter && `By ${summary.submitter.name}`,
                    summary.downloadCount != null && `${formatCount(summary.downloadCount)} downloads`,
                    summary.likeCount != null && `${formatCount(summary.likeCount)} likes`,
                    summary.dateModified && `updated ${formatDate(summary.dateModified)}`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              </div>

              {summary.isObsolete && <Notice tone="warn">The author marked this as obsolete. It may no longer work.</Notice>}
              {installed && (
                <Notice tone="good" action={<Button onClick={onShowInstalled}>Show in Backpack</Button>}>
                  You have this installed.
                </Notice>
              )}
              {!canInstall && <Notice tone="warn">Choose your TF2 folder in Settings before installing mods.</Notice>}

              {detail.requirements.length > 0 && (
                <section>
                  <h3 className="font-display text-[18px]">Needs</h3>
                  <ul className="mt-2 space-y-1">
                    {detail.requirements.map((requirement, index) => (
                      <li key={index} className="flex gap-3">
                        <span className="w-28 shrink-0 text-muted">{importanceOf(requirement)}</span>
                        {requirement.url ? (
                          <button
                            type="button"
                            onClick={() => void openUrl(requirement.url ?? "").catch(complain)}
                            className="text-left underline decoration-tan underline-offset-2 hover:decoration-cream"
                          >
                            {requirement.name}
                          </button>
                        ) : (
                          <span>{requirement.name}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section>
                <h3 className="font-display text-[18px]">{files.length > 1 ? "Pick a file" : "Download"}</h3>
                {files.length === 0 && <p className="mt-2 text-muted">The author hasn't attached any files.</p>}
                <ul className="mt-2 space-y-2">
                  {files.map((file) => {
                    const rar = /\.rar$/i.test(file.fileName);
                    return (
                      <li key={file.id} className="rounded-[6px] bg-slot px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="break-words font-semibold">{file.fileName}</p>
                            <p className="text-[13px] text-muted">
                              {formatBytes(file.size)}
                              {file.dateAdded ? `, ${formatDate(file.dateAdded)}` : ""}
                            </p>
                          </div>
                          {!rar && (
                            <Button
                              tone="primary"
                              busy={installing}
                              disabled={!canInstall}
                              onClick={() => void startInstall(summary.name, section, summary.id, file.id)}
                            >
                              {installed ? "Install a copy" : "Install"}
                            </Button>
                          )}
                          {rar && file.downloadUrl && (
                            <Button onClick={() => void openUrl(file.downloadUrl ?? "").catch(complain)}>Download</Button>
                          )}
                        </div>
                        <FileFacts file={file} />
                      </li>
                    );
                  })}
                </ul>
              </section>

              {detail.description && (
                <section>
                  <h3 className="font-display text-[18px]">About</h3>
                  <p className="mt-2 max-w-[70ch] whitespace-pre-line break-words leading-relaxed">{detail.description}</p>
                </section>
              )}

              <Button onClick={() => void openUrl(summary.profileUrl).catch(complain)}>Open on GameBanana</Button>
            </div>
          </>
        )}
      </aside>
    </>
  );
}
