import { cn, formatBytes } from "../lib/format";
import { dismissJob, useInstalls, type InstallJob } from "../lib/installs";
import { CloseIcon } from "./icons";
import { Spinner } from "./ui";

const PHASE_LABEL: Record<InstallJob["phase"], string> = {
  queued: "Starting…",
  downloading: "Downloading",
  verifying: "Verifying checksum",
  extracting: "Extracting archive",
  installing: "Installing into tf/custom",
  done: "Installed",
  error: "Install failed",
};

function JobCard({ job }: { job: InstallJob }) {
  const active = job.phase !== "done" && job.phase !== "error";
  const percent =
    job.total > 0 ? Math.min(100, Math.max(2, (job.received / job.total) * 100)) : null;

  return (
    <div className="pointer-events-auto rounded-xl border border-white/10 bg-ink-850/95 shadow-xl shadow-black/40 backdrop-blur">
      <div className="flex items-start gap-2 px-3 pt-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-medium text-zinc-100">{job.name}</p>
          <p
            className={cn(
              "mt-0.5 text-[10.5px]",
              job.phase === "error" ? "text-red-300" : "text-zinc-500",
            )}
          >
            {PHASE_LABEL[job.phase]}
            {job.phase === "downloading" && job.total > 0
              ? ` · ${formatBytes(job.received)} / ${formatBytes(job.total)}`
              : ""}
            {job.phase === "done" && job.folderName ? ` · ${job.folderName}` : ""}
          </p>
        </div>
        {active ? (
          <Spinner className="mt-0.5 h-3.5 w-3.5" />
        ) : (
          <button
            type="button"
            onClick={() => dismissJob(job.id)}
            className="rounded p-0.5 text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200"
            aria-label="Dismiss"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="px-3 pb-2.5 pt-2">
        {job.phase === "error" ? (
          <p className="max-h-16 overflow-y-auto rounded-md bg-red-500/10 px-2 py-1.5 text-[10.5px] leading-relaxed text-red-200">
            {job.error}
          </p>
        ) : (
          <div className="h-1.5 overflow-hidden rounded-full bg-white/8">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-200",
                job.phase === "done" ? "bg-emerald-400" : "bg-ember-500",
                active && percent == null && "w-1/3 animate-pulse",
              )}
              style={percent != null ? { width: `${percent}%` } : undefined}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default function InstallTray() {
  const jobs = useInstalls();
  if (jobs.length === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex w-[360px] -translate-x-1/2 flex-col gap-2">
      {jobs.slice(0, 3).map((job) => (
        <JobCard key={job.id} job={job} />
      ))}
    </div>
  );
}
