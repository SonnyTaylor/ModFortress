import { useSyncExternalStore } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import { api } from "./api";
import type { DeepLink } from "./types";

/**
 * Queue of one-click links waiting for the user to confirm them.
 *
 * The Rust side owns the queue, so this drains it instead of trusting the event
 * payload: on cold start the webview may attach its listener after the link has
 * already arrived.
 */
let queue: DeepLink[] = [];
const listeners = new Set<() => void>();
let unlisten: UnlistenFn | null = null;

function notify() {
  for (const listener of listeners) listener();
}

async function drain() {
  try {
    const incoming = await api.takePendingDeepLinks();
    if (incoming.length > 0) {
      queue = [...queue, ...incoming];
      notify();
    }
  } catch {
    // No queue is the normal case, not an error worth surfacing.
  }
}

/** Listen for links and pick up anything that arrived before we were ready. */
export async function initDeepLinks(): Promise<UnlistenFn> {
  if (!unlisten) {
    unlisten = await listen("deep-link-received", () => void drain());
  }
  await drain();
  return () => {
    void unlisten?.();
    unlisten = null;
  };
}

export function dismissDeepLink(index = 0) {
  queue = queue.filter((_, position) => position !== index);
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): DeepLink[] {
  return queue;
}

export function useDeepLinks(): DeepLink[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
