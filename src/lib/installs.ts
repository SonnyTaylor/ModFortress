import { useSyncExternalStore } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import { api } from "./api";
import type { InstallPhase, InstallProgress } from "./types";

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

export async function startInstall(
  name: string,
  section: string,
  modId: number,
  fileId: number,
): Promise<void> {
  await ensureProgressListener();

  const id = `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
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
    const report = await api.installMod(id, section, modId, fileId);
    patch(id, {
      phase: "done",
      finishedAt: Date.now(),
      folderName: report.folderName,
      path: report.path,
      received: report.bytes,
      total: report.bytes,
    });
    // Successful installs dismiss themselves; failures stay until dismissed.
    window.setTimeout(() => dismissJob(id), 8000);
  } catch (err) {
    patch(id, {
      phase: "error",
      finishedAt: Date.now(),
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function newJobId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function dismissJob(id: string) {
  jobs = jobs.filter((job) => job.id !== id);
  notify();
}

/**
 * Import an archive the user dropped onto the window. Same tray and phases as a
 * download, minus the network.
 */
export async function startLocalImport(name: string, path: string): Promise<void> {
  await ensureProgressListener();

  const id = newJobId("local");
  jobs = [
    {
      id,
      modId: 0,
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
    const report = await api.importLocalArchive(id, path);
    patch(id, {
      phase: "done",
      finishedAt: Date.now(),
      folderName: report.folderName,
      path: report.path,
      received: report.bytes,
      total: report.bytes,
    });
    window.setTimeout(() => dismissJob(id), 8000);
  } catch (err) {
    patch(id, {
      phase: "error",
      finishedAt: Date.now(),
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Install or update mastercomfig. Same tray as a mod install; the backend
 * downloads the release archive and lays out the cfg tree.
 */
export async function startMastercomfigInstall(
  name: string,
  preset: string,
  addons: string[],
): Promise<void> {
  await ensureProgressListener();

  const id = newJobId("comfig");
  jobs = [
    {
      id,
      modId: 0,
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
    const report = await api.installMastercomfig(id, preset, addons);
    patch(id, {
      phase: "done",
      finishedAt: Date.now(),
      folderName: report.folderName,
      path: report.path,
      received: report.bytes,
      total: report.bytes,
    });
    window.setTimeout(() => dismissJob(id), 8000);
  } catch (err) {
    patch(id, {
      phase: "error",
      finishedAt: Date.now(),
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Replace an installed mod with a newer GameBanana upload. The backend keeps the
 * folder name, so the load order and enabled state survive the swap.
 */
export async function startModUpdate(
  name: string,
  path: string,
  fileId: number,
): Promise<void> {
  await ensureProgressListener();

  const id = newJobId("update");
  jobs = [
    {
      id,
      modId: 0,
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
    const report = await api.updateMod(id, path, fileId);
    patch(id, {
      phase: "done",
      finishedAt: Date.now(),
      folderName: report.folderName,
      path: report.path,
      received: report.bytes,
      total: report.bytes,
    });
    window.setTimeout(() => dismissJob(id), 8000);
  } catch (err) {
    patch(id, {
      phase: "error",
      finishedAt: Date.now(),
      error: err instanceof Error ? err.message : String(err),
    });
  }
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
