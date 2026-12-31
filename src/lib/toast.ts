import { useSyncExternalStore } from "react";

export interface Toast {
  id: number;
  message: string;
  bad: boolean;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function set(next: Toast[]) {
  toasts = next;
  for (const listener of listeners) listener();
}

export function dismissToast(id: number) {
  set(toasts.filter((toast) => toast.id !== id));
}

/** Confirm something that happened. Goes away by itself. */
export function say(message: string) {
  const id = nextId++;
  set([...toasts, { id, message, bad: false }]);
  window.setTimeout(() => dismissToast(id), 5000);
}

/** Report a failure. Stays until dismissed. */
export function complain(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  set([...toasts.filter((toast) => toast.message !== message), { id: nextId++, message, bad: true }]);
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => toasts,
  );
}
