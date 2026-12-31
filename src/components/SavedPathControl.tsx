import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Star, Trash2 } from "lucide-react";

interface Props {
  storageKey: string;
  currentPath: string;
  onNavigate: (path: string) => void;
}

function readSavedPaths(storageKey: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(parsed)
      ? parsed
          .filter((path): path is string => typeof path === "string" && path.trim().length > 0)
          .slice(0, 20)
      : [];
  } catch {
    return [];
  }
}

export function SavedPathControl({ storageKey, currentPath, onNavigate }: Props) {
  const [savedPaths, setSavedPaths] = useState<string[]>(() => readSavedPaths(storageKey));
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSavedPaths(readSavedPaths(storageKey));
    setOpen(false);
  }, [storageKey]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const normalizedCurrent = currentPath.trim();
  const isSaved = useMemo(
    () => normalizedCurrent.length > 0 && savedPaths.includes(normalizedCurrent),
    [normalizedCurrent, savedPaths]
  );

  const persist = (paths: string[]) => {
    const limited = paths.slice(0, 20);
    setSavedPaths(limited);
    try {
      localStorage.setItem(storageKey, JSON.stringify(limited));
    } catch {
      // Ignore storage errors
    }
  };

  const toggleCurrent = () => {
    if (!normalizedCurrent) return;
    if (isSaved) {
      persist(savedPaths.filter((path) => path !== normalizedCurrent));
    } else {
      persist([normalizedCurrent, ...savedPaths.filter((path) => path !== normalizedCurrent)]);
    }
  };

  const removePath = (path: string) => {
    persist(savedPaths.filter((savedPath) => savedPath !== path));
  };

  return (
    <div ref={rootRef} className="relative flex shrink-0">
      <button
        type="button"
        title={isSaved ? "Remove current folder from saved paths" : "Save current folder"}
        onClick={toggleCurrent}
        className={`flex h-7 w-7 items-center justify-center rounded-l border border-neutral-800 bg-neutral-950 ${
          isSaved
            ? "text-amber-400"
            : "text-neutral-400 hover:bg-neutral-800 hover:text-amber-300"
        }`}
        disabled={!normalizedCurrent}
      >
        <Star className="h-3.5 w-3.5" fill={isSaved ? "currentColor" : "none"} />
      </button>
      <button
        type="button"
        title="Show saved paths"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex h-7 w-5 items-center justify-center rounded-r border border-l-0 border-neutral-800 bg-neutral-950 text-neutral-400 hover:bg-neutral-800 hover:text-white"
      >
        <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 max-h-56 w-72 overflow-y-auto rounded border border-neutral-700 bg-neutral-900 p-1 shadow-xl">
          {savedPaths.length === 0 ? (
            <div className="px-2 py-2 text-[10px] text-neutral-500">No saved paths</div>
          ) : (
            savedPaths.map((path) => (
              <div
                key={path}
                className="flex items-center gap-1 rounded hover:bg-neutral-800"
              >
                <button
                  type="button"
                  title={`Open ${path}`}
                  onClick={() => {
                    onNavigate(path);
                    setOpen(false);
                  }}
                  className="min-w-0 flex-1 px-2 py-1.5 text-left"
                >
                  <span className="block truncate font-mono text-[10px] text-neutral-200" title={path}>
                    {path}
                  </span>
                </button>
                <button
                  type="button"
                  title={`Remove ${path}`}
                  onClick={() => removePath(path)}
                  className="mr-1 rounded p-1 text-neutral-500 hover:bg-neutral-700 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
