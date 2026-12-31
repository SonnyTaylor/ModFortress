import type { ModFile } from "../lib/types";

/** Does the archive contain programs? ModFortress never runs them, but say so. */
function describeWarning(code: string): string {
  if (/exe|script|binary/i.test(code)) return "Contains a program. ModFortress never runs it, and TF2 doesn't need it.";
  if (/nested/i.test(code)) return "Has more archives inside. Check the mod page for which part to use.";
  return `GameBanana flagged this file: ${code.replace(/[_-]+/g, " ")}.`;
}

/** Anything about a download worth knowing before installing it. */
export default function FileFacts({ file }: { file: ModFile }) {
  const verdict = file.avResult?.toLowerCase();
  const notes = file.warnings.map((warning) => describeWarning(warning.code));
  if (verdict && verdict !== "clean" && verdict !== "ok") notes.unshift(`Virus scan result: ${file.avResult}.`);
  if (/\.rar$/i.test(file.fileName)) notes.unshift("ModFortress can't open .rar files yet. Download it and extract it yourself.");
  if (notes.length === 0) return null;
  return (
    <ul className="mt-1.5 space-y-0.5 text-[13px] text-strange">
      {[...new Set(notes)].map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}
