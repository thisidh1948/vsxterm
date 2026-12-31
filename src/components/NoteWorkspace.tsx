import type { Note } from "./NotesPanel";
import { useSettingsStore } from "../store/useSettingsStore";

interface Props {
  note: Note;
  onUpdate: (patch: Partial<Pick<Note, "title" | "content">>) => void;
}

export function NoteWorkspace({ note, onUpdate }: Props) {
  const terminalFontSize = useSettingsStore((s) => s.settings.fontSize);
  const terminalFontFamily = useSettingsStore((s) => s.settings.fontFamily);
  const terminalLineHeight = useSettingsStore((s) => s.settings.lineHeight);

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-neutral-950"
      style={{
        fontSize: `${terminalFontSize}px`,
        fontFamily: terminalFontFamily,
        lineHeight: terminalLineHeight,
      }}
    >
      <textarea
        value={note.content}
        onChange={(event) => onUpdate({ content: event.target.value })}
        spellCheck
        placeholder="Start writing..."
        className="min-h-0 flex-1 resize-none bg-neutral-950 px-5 py-4 font-mono text-neutral-200 outline-none placeholder:text-neutral-700"
        style={{
          fontSize: `${terminalFontSize}px`,
          lineHeight: `${Math.round(terminalFontSize * terminalLineHeight)}px`,
          fontFamily: terminalFontFamily,
        }}
      />
    </div>
  );
}
