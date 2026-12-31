/** Shown while a file is dragged over the window. `App` handles the drop. */
export default function DropOverlay({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-well/85 p-8">
      <div className="flex h-full w-full flex-col items-center justify-center rounded-[10px] border-4 border-dashed border-unique">
        <p className="font-display text-[36px]">Drop to install</p>
        <p className="mt-2 text-[16px] text-muted">.zip, .7z or .vpk</p>
      </div>
    </div>
  );
}
