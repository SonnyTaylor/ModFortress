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

export function dismissJob(id: string) {
  jobs = jobs.filter((job) => job.id !== id);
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
