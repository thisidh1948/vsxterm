import type { Note } from "./NotesPanel";
import { StickyNote } from "lucide-react";

interface Props {
  note: Note;
  onUpdate: (patch: Partial<Pick<Note, "title" | "content">>) => void;
}

export function NoteWorkspace({ note, onUpdate }: Props) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-neutral-950">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-neutral-800 px-3">
        <StickyNote className="h-4 w-4 shrink-0 text-amber-400/90" />
        <input
          value={note.title}
          onChange={(event) => onUpdate({ title: event.target.value })}
          className="min-w-0 flex-1 bg-transparent text-sm font-medium text-neutral-100 outline-none"
          placeholder="Untitled"
          aria-label="Note name"
        />
        <span className="text-[10px] text-neutral-600">Saved locally</span>
      </div>
      <textarea
        value={note.content}
        onChange={(event) => onUpdate({ content: event.target.value })}
        spellCheck
        placeholder="Start writing..."
        className="min-h-0 flex-1 resize-none bg-neutral-950 px-5 py-4 font-mono text-[13px] leading-6 text-neutral-200 outline-none placeholder:text-neutral-700"
      />
    </div>
  );
}
