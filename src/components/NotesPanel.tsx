import { useEffect, useMemo, useState } from "react";
import { Copy, Plus, Search, StickyNote, Trash2 } from "lucide-react";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { CreateNoteModal } from "./CreateNoteModal";
import { useSettingsStore } from "../store/useSettingsStore";

interface Note {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
}

export type { Note };

const STORAGE_KEY = "vsxterm.notes.v1";

function loadNotes(): Note[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

interface NotesPanelProps {
  onOpenNote?: (note: Note) => void;
  onCreateNote?: (note: Note) => void;
  onDeleteNote?: (note: Note) => void;
  onDuplicateNote?: (note: Note) => void;
}

export function NotesPanel({ onOpenNote, onCreateNote, onDeleteNote, onDuplicateNote }: NotesPanelProps = {}) {
  const terminalFontSize = useSettingsStore((s) => s.settings.fontSize);
  const terminalFontFamily = useSettingsStore((s) => s.settings.fontFamily);
  const terminalLineHeight = useSettingsStore((s) => s.settings.lineHeight);
  const [notes, setNotes] = useState<Note[]>(loadNotes);
  const [activeId, setActiveId] = useState<string | null>(() => loadNotes()[0]?.id ?? null);
  const [search, setSearch] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<Note | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const persist = (next: Note[]) => {
    setNotes(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  };

  useEffect(() => {
    if (notes.length === 0) {
      setActiveId(null);
    } else if (!notes.some((note) => note.id === activeId)) {
      setActiveId(notes[0].id);
    }
  }, [notes, activeId]);

  const filteredNotes = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return notes;
    return notes.filter((note) =>
      `${note.title}\n${note.content}`.toLowerCase().includes(query)
    );
  }, [notes, search]);

  const createNote = () => {
    setShowCreate(true);
  };

  const createNamedNote = (title: string) => {
    const note: Note = {
      id: crypto.randomUUID(),
      title,
      content: "",
      updatedAt: Date.now(),
    };
    persist([note, ...notes]);
    setActiveId(note.id);
    setShowCreate(false);
    onCreateNote?.(note);
  };

  const duplicateNote = (note: Note) => {
    const copy: Note = {
      ...note,
      id: crypto.randomUUID(),
      title: `${note.title} Copy`,
      updatedAt: Date.now(),
    };
    persist([copy, ...notes]);
    setActiveId(copy.id);
    onDuplicateNote?.(copy);
  };

  const deleteNote = (note: Note) => {
    const next = notes.filter((item) => item.id !== note.id);
    persist(next);
    if (activeId === note.id) setActiveId(next[0]?.id ?? null);
    onDeleteNote?.(note);
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      style={{
        fontSize: `${terminalFontSize}px`,
        fontFamily: terminalFontFamily,
        lineHeight: terminalLineHeight,
      }}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-neutral-800 px-2.5">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search notes"
            className="w-full rounded border border-neutral-800 bg-neutral-950 py-1.5 pr-2 pl-7 text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-sky-500"
            style={{ fontSize: `${terminalFontSize}px` }}
          />
        </div>
        <button
          type="button"
          title="New note"
          onClick={createNote}
          className="rounded p-1.5 text-neutral-500 hover:bg-neutral-800 hover:text-sky-400"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {filteredNotes.map((note) => (
            <div
              key={note.id}
              className={`group mb-1 flex w-full items-center gap-1.5 rounded px-2 py-2 text-left ${
                activeId === note.id
                  ? "bg-neutral-800 text-neutral-100"
                  : "text-neutral-400 hover:bg-neutral-900 hover:text-neutral-200"
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setActiveId(note.id);
                  onOpenNote?.(note);
                }}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                <StickyNote className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{note.title || "Untitled"}</span>
                  {note.content.trim() && (
                    <span className="block truncate text-neutral-500">
                      {note.content}
                    </span>
                  )}
                </span>
              </button>
              <button
                type="button"
                title="Duplicate note"
                onClick={() => duplicateNote(note)}
                className="hidden rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-sky-400 group-hover:block"
              >
                <Copy className="h-3 w-3" />
              </button>
              <button
                type="button"
                title="Delete note"
                onClick={() => setConfirmDelete(note)}
                className="hidden rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-rose-400 group-hover:block"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
          {filteredNotes.length === 0 && (
            <div className="px-2 py-8 text-center text-neutral-600">
              {notes.length === 0 ? "No notes" : "No matches"}
            </div>
          )}
      </div>

      {confirmDelete && (
        <ConfirmDeleteModal
          title="Delete note"
          description={`Delete "${confirmDelete.title || "Untitled"}"?`}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            deleteNote(confirmDelete);
            setConfirmDelete(null);
          }}
        />
      )}
      {showCreate && (
        <CreateNoteModal
          existingNames={notes.map((note) => note.title)}
          onCancel={() => setShowCreate(false)}
          onCreate={createNamedNote}
        />
      )}
    </div>
  );
}
