/**
 * Full-window hint shown while a file is being dragged over the app. The drop
 * itself is handled in `App` via the webview drag-drop event.
 */
export default function DropOverlay({ active }: { active: boolean }) {
  if (!active) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-ink-950/75 backdrop-blur-sm">
      <div className="rounded-2xl border-2 border-dashed border-ember-500/60 bg-ink-850/95 px-12 py-9 text-center shadow-2xl shadow-black/50">
        <p className="font-display text-[13px] tracking-[0.2em] text-cream">DROP TO INSTALL</p>
        <p className="mt-2 text-[12px] text-zinc-400">
          .zip · .7z · .vpk — extracted straight into{" "}
          <span className="text-zinc-300">tf/custom</span>
        </p>
      </div>
    </div>
  );
}
