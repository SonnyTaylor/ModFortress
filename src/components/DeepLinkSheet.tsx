import { useCallback, useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { api } from "../lib/api";
import { cn, formatBytes } from "../lib/format";
import { startInstall } from "../lib/installs";
import { useLibrary } from "../lib/library";
import { complain } from "../lib/toast";
import type { DeepLink, ModDetail } from "../lib/types";
import FileFacts from "./FileFacts";
import { Artwork, Button, Loading, Notice } from "./ui";

/** Nothing is downloaded until the user has seen this and pressed Install. */
export default function DeepLinkSheet({ link, onDismiss }: { link: DeepLink; onDismiss: () => void }) {
  const [detail, setDetail] = useState<ModDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const installed = (useLibrary().entries ?? []).some(
    (entry) => entry.manifest?.modId === link.modId && entry.manifest.section === link.section,
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const value = await api.modDetail(link.section, link.modId);
      setDetail(value);
      setChosen(value.files.find((file) => file.id === link.fileId)?.id ?? value.files[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [link.section, link.modId, link.fileId]);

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

  const file = detail?.files.find((candidate) => candidate.id === chosen) ?? null;
  const linkedFileGone =
    detail != null && link.fileId != null && !detail.files.some((candidate) => candidate.id === link.fileId);

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-well/80 p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Install from GameBanana"
        className="flex max-h-[86vh] w-full max-w-[540px] flex-col overflow-hidden rounded-[8px] bg-panel shadow-2xl"
      >
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
          <h2 className="font-display text-[24px]">Install this?</h2>

          {!detail && !error && <Loading>Loading details…</Loading>}
          {error && (
            <Notice tone="bad" action={<Button onClick={() => void load()}>Try again</Button>}>
              {error}
            </Notice>
          )}

          {detail && (
            <>
              <div className="flex gap-4">
                <span className="h-20 w-32 shrink-0 overflow-hidden rounded-[5px]">
                  <Artwork src={detail.summary.thumbnail?.medium ?? detail.summary.thumbnail?.small} />
                </span>
                <div className="min-w-0">
                  <p className="text-[17px] font-bold leading-snug">{detail.summary.name}</p>
                  {detail.summary.submitter && <p className="text-muted">By {detail.summary.submitter.name}</p>}
                  <button
                    type="button"
                    onClick={() => void openUrl(detail.summary.profileUrl).catch(complain)}
                    className="text-[13px] text-muted underline decoration-tan underline-offset-2 hover:text-cream"
                  >
                    See it on GameBanana
                  </button>
                </div>
              </div>

              {installed && <Notice tone="warn">You already have this. Installing it again adds a second copy.</Notice>}
              {linkedFileGone && <Notice tone="warn">The linked file was removed. Pick another one.</Notice>}
              {detail.files.length === 0 && <Notice tone="bad">The author hasn't attached any files.</Notice>}

              <div>
                {detail.files.map((candidate) => (
                  <label
                    key={candidate.id}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-[5px] px-3 py-2.5",
                      candidate.id === chosen ? "bg-slot" : "hover:bg-slot",
                    )}
                  >
                    <input
                      type="radio"
                      name="file"
                      checked={candidate.id === chosen}
                      onChange={() => setChosen(candidate.id)}
                      className="mt-1 h-4 w-4 shrink-0 accent-red"
                    />
                    <span className="min-w-0">
                      <span className="block break-words font-semibold">{candidate.fileName}</span>
                      <span className="block text-[13px] text-muted">{formatBytes(candidate.size)}</span>
                      <FileFacts file={candidate} />
                    </span>
                  </label>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 bg-base px-6 py-4">
          <Button tone="quiet" onClick={onDismiss}>
            Cancel
          </Button>
          <Button
            tone="primary"
            disabled={!detail || !file || /\.rar$/i.test(file.fileName)}
            onClick={() => {
              if (!detail || !file) return;
              void startInstall(detail.summary.name, link.section, link.modId, file.id);
              onDismiss();
            }}
          >
            Install
          </Button>
        </div>
      </div>
    </div>
  );
}
