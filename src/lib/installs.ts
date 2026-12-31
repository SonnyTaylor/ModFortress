import { useSyncExternalStore } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import { api } from "./api";
import { refreshLibrary } from "./library";
import type { InstallPhase, InstallProgress, InstallReport } from "./types";

export interface InstallJob {
  id: string;
  modId: number;
  name: string;
  phase: InstallPhase;
  received: number;
  total: number;
  message: string | null;
  startedAt: number;
  finishedAt: number | null;
  folderName?: string;
  path?: string;
  error?: string;
}

let jobs: InstallJob[] = [];
const listeners = new Set<() => void>();
let unlisten: UnlistenFn | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function patch(id: string, changes: Partial<InstallJob>) {
  jobs = jobs.map((job) => (job.id === id ? { ...job, ...changes } : job));
  notify();
}

async function ensureProgressListener() {
  if (unlisten) return;
  unlisten = await listen<InstallProgress>("install-progress", (event) => {
    const progress = event.payload;
    patch(progress.jobId, {
      phase: progress.phase,
      received: progress.received,
      total: progress.total,
      message: progress.message,
    });
  });
}

/** Run one install with an entry in the tray. Never throws: the tray shows errors. */
async function runJob(
  prefix: string,
  name: string,
  modId: number,
  work: (jobId: string) => Promise<InstallReport>,
): Promise<boolean> {
  await ensureProgressListener();

  const id = newJobId(prefix);
  jobs = [
    {
      id,
      modId,
      name,
      phase: "queued",
      received: 0,
      total: 0,
      message: null,
      startedAt: Date.now(),
      finishedAt: null,
    },
    ...jobs,
  ];
  notify();

  try {
    const report = await work(id);
    patch(id, {
      phase: "done",
      finishedAt: Date.now(),
      folderName: report.folderName,
      path: report.path,
      received: report.bytes,
      total: report.bytes,
    });
    // Successful installs dismiss themselves; failures stay until dismissed.
    window.setTimeout(() => dismissJob(id), 6000);
    await refreshLibrary();
    return true;
  } catch (err) {
    patch(id, {
      phase: "error",
      finishedAt: Date.now(),
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

function newJobId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function dismissJob(id: string) {
  jobs = jobs.filter((job) => job.id !== id);
  notify();
}

export function startInstall(name: string, section: string, modId: number, fileId: number) {
  return runJob("job", name, modId, (id) => api.installMod(id, section, modId, fileId));
}

/** Import an archive the user dropped onto the window. */
export function startLocalImport(name: string, path: string) {
  return runJob("local", name, 0, (id) => api.importLocalArchive(id, path));
}

/** Install mastercomfig, or replace the installed copy. */
export function startMastercomfigInstall(name: string, preset: string, addons: string[]) {
  return runJob("comfig", name, 0, (id) => api.installMastercomfig(id, preset, addons));
}

/** Replace a mod with a newer upload, keeping its place and enabled state. */
export function startModUpdate(name: string, modId: number, path: string, fileId: number) {
  return runJob("update", name, modId, (id) => api.updateMod(id, path, fileId));
}

/** Surface a rejected drop in the tray instead of inventing a second toast system. */
export function reportImportError(name: string, message: string) {
  const id = newJobId("reject");
  jobs = [
    {
      id,
      modId: 0,
      name,
      phase: "error",
      received: 0,
      total: 0,
      message: null,
      startedAt: Date.now(),
      finishedAt: Date.now(),
      error: message,
    },
    ...jobs,
  ];
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): InstallJob[] {
  return jobs;
}

export function useInstalls(): InstallJob[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function hasActiveInstall(jobs: InstallJob[], modId: number): boolean {
  return jobs.some(
    (job) => job.modId === modId && job.phase !== "done" && job.phase !== "error",
  );
}
