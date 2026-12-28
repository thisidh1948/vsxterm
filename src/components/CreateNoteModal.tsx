import { useEffect, useState } from "react";
import { StickyNote, X } from "lucide-react";

interface Props {
  existingNames: string[];
  onCancel: () => void;
  onCreate: (name: string) => void;
}

export function CreateNoteModal({ existingNames, onCancel, onCreate }: Props) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a note name.");
      return;
    }
    if (existingNames.some((item) => item.toLowerCase() === trimmed.toLowerCase())) {
      setError("A note with this name already exists.");
      return;
    }
    onCreate(trimmed);
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
      onMouseDown={onCancel}
    >
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex h-11 items-center justify-between border-b border-neutral-800 px-4">
          <div className="flex items-center gap-2 text-sm font-medium text-neutral-100">
            <StickyNote className="h-4 w-4 text-amber-400" />
            Create note
          </div>
          <button
            type="button"
            title="Cancel"
            onClick={onCancel}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-4 py-4">
          <label className="block text-xs text-neutral-400">
            Note name
            <input
              autoFocus
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(null);
              }}
              placeholder="e.g. Deployment checklist"
              className="mt-1.5 w-full rounded-md border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 outline-none placeholder:text-neutral-600 focus:border-sky-500"
            />
          </label>
          {error && (
            <div className="mt-2 text-[11px] text-rose-400">{error}</div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-neutral-800 px-4 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
          >
            Create note
          </button>
        </div>
      </form>
    </div>
  );
}
