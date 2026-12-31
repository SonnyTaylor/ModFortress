import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";

import { cn } from "../lib/format";
import { CloseIcon } from "./icons";

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn("h-4 w-4 shrink-0 animate-spin", className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
      <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const BUTTON_TONES = {
  primary: "bg-red text-white hover:enabled:bg-red-light",
  plain: "bg-tan text-cream hover:enabled:bg-armed",
  quiet: "text-muted hover:enabled:bg-slot hover:enabled:text-cream",
  danger: "bg-red text-white ring-2 ring-broken",
};

export function Button({
  tone = "plain",
  busy = false,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof BUTTON_TONES; busy?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={cn(
        "inline-flex min-h-9 items-center justify-center gap-2 rounded-[5px] px-3.5 py-1.5 text-[13.5px] font-semibold transition-colors disabled:opacity-45",
        BUTTON_TONES[tone],
        className,
      )}
      {...rest}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-[5px] transition-colors disabled:opacity-45",
        checked ? "bg-red" : "bg-well",
      )}
    >
      <span
        className={cn(
          "absolute top-1 h-4 w-[18px] rounded-[3px] transition-[left]",
          checked ? "left-[22px] bg-cream" : "left-1 bg-tan-light",
        )}
      />
    </button>
  );
}

const NOTICE_TONES = {
  info: "border-tan",
  warn: "border-strange",
  bad: "border-broken",
  good: "border-genuine",
};

/** A message with an optional way forward. */
export function Notice({
  tone = "info",
  children,
  action,
  onDismiss,
}: {
  tone?: keyof typeof NOTICE_TONES;
  children: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
}) {
  return (
    <div
      role={tone === "bad" ? "alert" : undefined}
      className={cn("flex items-center gap-4 rounded-[5px] border-2 bg-well px-4 py-2.5", NOTICE_TONES[tone])}
    >
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {action}
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss" className="rounded p-1 text-muted hover:text-cream">
          <CloseIcon className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, message, action }: { title: string; message?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
      <p className="font-display text-[20px]">{title}</p>
      {message && <p className="text-muted">{message}</p>}
      {action}
    </div>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center justify-center gap-2.5 py-16 text-muted">
      <Spinner /> {children}
    </div>
  );
}

export function PageHeader({ title, summary, children }: { title: string; summary?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex shrink-0 items-center gap-4 px-6 pb-4 pt-5">
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-[28px]">{title}</h1>
        {summary && <p className="mt-1 text-muted">{summary}</p>}
      </div>
      {children}
    </header>
  );
}

export function TextInput({ className, ...rest }: ComponentProps<"input">) {
  return (
    <input
      spellCheck={false}
      className={cn(
        "h-10 w-full min-w-0 rounded-[5px] border-2 border-line bg-well px-3 text-[14px] text-cream placeholder:text-tan-light focus:border-tan-light focus:outline-none",
        className,
      )}
      {...rest}
    />
  );
}

/** Mod artwork, or a stand-in when it has none. */
export function Artwork({ src, className }: { src?: string | null; className?: string }) {
  return src ? (
    <img src={src} alt="" draggable={false} loading="lazy" className={cn("h-full w-full object-cover", className)} />
  ) : (
    <span className="flex h-full w-full items-center justify-center bg-slot">
      <img src="/icons/tf2-logo.png" alt="" draggable={false} className="h-10 w-10 opacity-40" />
    </span>
  );
}

export function ClassIcons({ classes }: { classes: string[] }) {
  if (classes.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {classes.map((key) => (
        <img key={key} src={`/icons/${key}.png`} alt={key} title={key} className="h-5 w-5 rounded-[3px]" />
      ))}
    </span>
  );
}
