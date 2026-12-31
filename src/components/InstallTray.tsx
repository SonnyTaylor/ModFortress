import { formatBytes } from "../lib/format";
import { dismissJob, useInstalls, type InstallJob } from "../lib/installs";
import { dismissToast, useToasts } from "../lib/toast";
import { CloseIcon } from "./icons";

const PHASES: Record<InstallJob["phase"], string> = {
  queued: "Starting",
  downloading: "Downloading",
  verifying: "Checking the download",
  extracting: "Unpacking",
  installing: "Installing",
  done: "Installed. It loads next time you start TF2.",
  error: "Not installed",
};

function Card({ bad, onClose, children }: { bad: boolean; onClose?: () => void; children: React.ReactNode }) {
  return (
    <div
      role={bad ? "alert" : "status"}
      className={`pointer-events-auto flex items-start gap-3 rounded-[6px] border-2 bg-well px-4 py-3 shadow-2xl ${
        bad ? "border-broken" : "border-tan"
      }`}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Dismiss" className="rounded p-0.5 text-muted hover:text-cream">
          <CloseIcon className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** Installs in progress and short messages, bottom right. */
export default function InstallTray() {
  const jobs = useInstalls();
  const toasts = useToasts();

  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[360px] flex-col gap-2">
      {toasts.map((toast) => (
        <Card key={toast.id} bad={toast.bad} onClose={() => dismissToast(toast.id)}>
          <p className="max-h-40 overflow-y-auto whitespace-pre-line break-words">{toast.message}</p>
        </Card>
      ))}
      {jobs.slice(0, 4).map((job) => {
        const active = job.phase !== "done" && job.phase !== "error";
        const percent = job.total > 0 ? Math.min(100, (job.received / job.total) * 100) : 0;
        return (
          <Card key={job.id} bad={job.phase === "error"} onClose={active ? undefined : () => dismissJob(job.id)}>
            <p className="truncate font-semibold">{job.name}</p>
            <p className="max-h-32 overflow-y-auto break-words text-[13px] text-muted">
              {job.phase === "error" ? job.error : PHASES[job.phase]}
              {job.phase === "downloading" && job.total > 0 && ` ${formatBytes(job.received)} of ${formatBytes(job.total)}`}
            </p>
            {active && (
              <div className="mt-2 h-2 overflow-hidden rounded-[3px] bg-slot">
                <div className="h-full bg-unique transition-[width]" style={{ width: `${percent}%` }} />
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
