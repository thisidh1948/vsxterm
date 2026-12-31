import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  Clock,
  Code2,
  History,
  Pencil,
  Play,
  Plus,
  Radio,
  Search,
  Square,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useSnippetStore } from "../store/useSnippetStore";
import { isDuplicateName } from "../utils/nameUtils";
import type { CommandSnippet, MacroStep, TerminalMacro } from "../types/snippets";

interface Props {
  activeSessionId: string | null;
  allSessionIds: string[];
}

function formatMacroPreview(steps: MacroStep[]): string {
  const combined = steps.map((s) => s.data).join("");
  const readable = combined
    .replace(/\x1b\[A/g, "↑")
    .replace(/\x1b\[B/g, "↓")
    .replace(/\x1b\[C/g, "→")
    .replace(/\x1b\[D/g, "←")
    .replace(/\r\n|\r|\n/g, " ↵ ")
    .replace(/\t/g, " ⇥ ")
    .replace(/\x7f|\b/g, "⌫")
    .replace(/\x03/g, "^C")
    .replace(/\x04/g, "^D")
    .replace(/[\x00-\x1f]/g, "·")
    .trim();
  return readable || "(empty)";
}

export function SnippetsPanel({ activeSessionId, allSessionIds }: Props) {
  const {
    snippets,
    macros,
    isRecording,
    recordedSteps,
    pendingMacroSteps,
    addSnippet,
    updateSnippet,
    removeSnippet,
    saveParamHistory,
    removeParamHistory,
    startRecording,
    stopRecording,
    discardPendingMacro,
    savePendingMacro,
    renameMacro,
    removeMacro,
  } = useSnippetStore();

  const [mode, setMode] = useState<"snippets" | "macros">("snippets");
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ranSnippetId, setRanSnippetId] = useState<string | null>(null);

  // Snippet editor state
  const [editingSnippetId, setEditingSnippetId] = useState<string | "new" | null>(null);
  const [snipName, setSnipName] = useState("");
  const [snipHasParams, setSnipHasParams] = useState(false);
  const [snipParams, setSnipParams] = useState("");
  const [snipCommand, setSnipCommand] = useState("");
  const [snipEnter, setSnipEnter] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [paramDialog, setParamDialog] = useState<{
    snippet: CommandSnippet;
    broadcast: boolean;
    values: string[];
  } | null>(null);
  const [paramHistorySelection, setParamHistorySelection] = useState("");

  // Macro state
  const [macroNameDraft, setMacroNameDraft] = useState("");
  const [renamingMacroId, setRenamingMacroId] = useState<string | null>(null);
  const [macroRenameVal, setMacroRenameVal] = useState("");
  const [timedPlayback, setTimedPlayback] = useState(false);
  const [playingMacroId, setPlayingMacroId] = useState<string | null>(null);

  const enc = useMemo(() => new TextEncoder(), []);
  const cancelPlayRef = useRef(false);
  const ranTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      cancelPlayRef.current = true;
      if (ranTimerRef.current !== null) {
        window.clearTimeout(ranTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (pendingMacroSteps) {
      const currentMacros = useSnippetStore.getState().macros;
      let n = currentMacros.length + 1;
      while (isDuplicateName(currentMacros, `Macro ${n}`)) {
        n++;
      }
      setMacroNameDraft(`Macro ${n}`);
      setMode("macros");
    }
  }, [pendingMacroSteps]);

  const filteredSnippets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return snippets;
    return snippets.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.command.toLowerCase().includes(q) ||
        s.params.some((param) => param.toLowerCase().includes(q))
    );
  }, [snippets, search]);

  const filteredMacros = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return macros;
    return macros.filter((m) => m.name.toLowerCase().includes(q));
  }, [macros, search]);

  const hasActive = Boolean(activeSessionId);
  const isMultiPane = allSessionIds.length > 1;

  const openNewSnippetForm = () => {
    setMode("snippets");
    setEditingSnippetId("new");
    setSnipName("");
    setSnipHasParams(false);
    setSnipParams("");
    setSnipCommand("");
    setSnipEnter(true);
    setConfirmDeleteId(null);
    setError(null);
  };

  const openEditSnippetForm = (s: CommandSnippet) => {
    setEditingSnippetId(s.id);
    setSnipName(s.name);
    setSnipHasParams(s.hasParams);
    setSnipParams(s.params.join(", "));
    setSnipCommand(s.command);
    setSnipEnter(s.appendEnter);
    setConfirmDeleteId(null);
    setError(null);
  };

  const handleSaveSnippet = (e: React.FormEvent) => {
    e.preventDefault();
    if (!snipCommand.trim()) {
      setError("Command text cannot be empty.");
      return;
    }

    const effectiveName =
      snipName.trim() ||
      snipCommand.trim().split(/\r?\n/)[0].slice(0, 32).trim();
    if (!effectiveName) {
      setError("Enter a snippet name or command.");
      return;
    }
    const params = snipParams
      .split(",")
      .map((param) => param.trim())
      .filter((param, index, values) => param && values.indexOf(param) === index);
    if (snipHasParams && params.length === 0) {
      setError("Enter at least one parameter name.");
      return;
    }

    const excludeId =
      editingSnippetId === "new" ? undefined : (editingSnippetId ?? undefined);
    if (isDuplicateName(snippets, effectiveName, excludeId)) {
      setError(`A snippet named "${effectiveName}" already exists.`);
      return;
    }

    try {
      if (editingSnippetId === "new") {
        addSnippet({
          name: effectiveName,
          command: snipCommand,
          hasParams: snipHasParams,
          params,
          appendEnter: snipEnter,
        });
      } else if (editingSnippetId) {
        updateSnippet(editingSnippetId, {
          name: effectiveName,
          command: snipCommand,
          hasParams: snipHasParams,
          params,
          appendEnter: snipEnter,
        });
      }
      setEditingSnippetId(null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const runSnippet = async (
    snippet: CommandSnippet,
    broadcast: boolean,
    providedValues?: string[]
  ) => {
    const targets = broadcast
      ? allSessionIds
      : activeSessionId
        ? [activeSessionId]
        : [];
    if (targets.length === 0) return;

    if (snippet.hasParams && providedValues === undefined) {
      setParamHistorySelection("");
      setParamDialog({
        snippet,
        broadcast,
        values: snippet.params.map(
          (_, index) => snippet.paramHistory?.[0]?.[index] ?? ""
        ),
      });
      return;
    }

    const values = providedValues ?? [];
    if (snippet.hasParams && values.length !== snippet.params.length) {
      setError("Enter a value for every parameter.");
      return;
    }
    setError(null);

    let normalized = snippet.command;
    snippet.params.forEach((param, index) => {
      normalized = normalized.split(`\${${param}}`).join(values[index] ?? "");
    });
    normalized = normalized.replace(/\r?\n/g, "\r");
    const payload = snippet.appendEnter ? `${normalized}\r` : normalized;
    const bytes = Array.from(enc.encode(payload));

    try {
      await Promise.all(
        targets.map((sid) => invoke("ssh_write", { sessionId: sid, data: bytes }))
      );
      if (snippet.hasParams) {
        saveParamHistory(snippet.id, values);
      }
      setRanSnippetId(snippet.id);
      if (ranTimerRef.current !== null) {
        window.clearTimeout(ranTimerRef.current);
      }
      ranTimerRef.current = window.setTimeout(() => {
        setRanSnippetId((prev) => (prev === snippet.id ? null : prev));
        ranTimerRef.current = null;
      }, 650);
    } catch (err) {
      setError(String(err));
    }
  };

  const runMacro = async (macro: TerminalMacro, broadcast: boolean) => {
    const targets = broadcast
      ? allSessionIds
      : activeSessionId
        ? [activeSessionId]
        : [];
    if (targets.length === 0 || macro.steps.length === 0) return;

    setError(null);
    cancelPlayRef.current = false;
    setPlayingMacroId(macro.id);

    try {
      for (let i = 0; i < macro.steps.length; i++) {
        if (cancelPlayRef.current) break;
        const step = macro.steps[i];
        const waitMs = timedPlayback ? step.delayMs : i > 0 ? 15 : 0;
        if (waitMs > 0) {
          await new Promise((res) => window.setTimeout(res, waitMs));
          if (cancelPlayRef.current) break;
        }
        const bytes = Array.from(enc.encode(step.data));
        await Promise.all(
          targets.map((sid) => invoke("ssh_write", { sessionId: sid, data: bytes }))
        );
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setPlayingMacroId(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col p-2 text-xs select-none">
      {paramDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setParamDialog(null);
          }}
        >
          <div className="w-full max-w-sm rounded border border-neutral-700 bg-neutral-950 p-3 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <div className="font-medium text-neutral-100">
                Run {paramDialog.snippet.name}
              </div>
              <button
                type="button"
                title="Close"
                onClick={() => setParamDialog(null)}
                className="rounded p-0.5 text-neutral-400 hover:bg-neutral-800"
              >
                <X className="h-3 w-3" />
              </button>
            </div>

            {paramDialog.snippet.paramHistory.length > 0 && (
              <label className="mb-2 flex items-center gap-2 text-[11px] text-neutral-400">
                <History className="h-3 w-3" />
                History
                <select
                  className="min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-neutral-200"
                  value={paramHistorySelection}
                  onChange={(e) => {
                    setParamHistorySelection(e.target.value);
                    const index = Number(e.target.value);
                    if (!Number.isInteger(index)) return;
                    const entry = paramDialog.snippet.paramHistory[index];
                    if (entry) {
                      setParamDialog({
                        ...paramDialog,
                        values: paramDialog.snippet.params.map(
                          (_, paramIndex) => entry[paramIndex] ?? ""
                        ),
                      });
                    }
                  }}
                >
                  <option value="">Select saved values</option>
                  {paramDialog.snippet.paramHistory.map((entry, index) => (
                    <option key={index} value={index}>
                      {entry.join(" | ")}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  title="Delete selected parameter history"
                  aria-label="Delete selected parameter history"
                  disabled={paramHistorySelection === ""}
                  onClick={() => {
                    const index = Number(paramHistorySelection);
                    if (!Number.isInteger(index)) return;
                    removeParamHistory(paramDialog.snippet.id, index);
                    setParamDialog({
                      ...paramDialog,
                      snippet: {
                        ...paramDialog.snippet,
                        paramHistory: paramDialog.snippet.paramHistory.filter(
                          (_, historyIndex) => historyIndex !== index
                        ),
                      },
                    });
                    setParamHistorySelection("");
                  }}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-neutral-500 hover:bg-rose-600/20 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </label>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const values = paramDialog.snippet.params.map(
                  (_, index) => paramDialog.values[index]?.trim() ?? ""
                );
                if (values.some((value) => !value)) {
                  setError("Enter a value for every parameter.");
                  return;
                }
                setParamDialog(null);
                void runSnippet(paramDialog.snippet, paramDialog.broadcast, values);
              }}
              className="flex flex-col gap-2"
            >
              {paramDialog.snippet.params.map((param, index) => (
                <label key={param} className="flex flex-col gap-1 text-[11px] text-neutral-400">
                  <span>{param}</span>
                  <input
                    autoFocus={index === 0}
                    className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-neutral-100 outline-none focus:border-sky-500"
                    value={paramDialog.values[index] ?? ""}
                    onChange={(e) => {
                      const values = [...paramDialog.values];
                      values[index] = e.target.value;
                      setParamDialog({ ...paramDialog, values });
                    }}
                  />
                </label>
              ))}
              <div className="mt-1 flex justify-end gap-1">
                <button
                  type="button"
                  onClick={() => setParamDialog(null)}
                  className="rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-300 hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-1 rounded bg-sky-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
                >
                  <Play className="h-3 w-3 fill-current" />
                  Run
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Sub-mode switcher */}
      <div className="mb-2 grid shrink-0 grid-cols-2 rounded border border-neutral-800 bg-neutral-950 p-0.5">
        <button
          type="button"
          onClick={() => setMode("snippets")}
          className={`flex items-center justify-center gap-1 rounded py-1 text-[11px] font-medium transition-colors ${mode === "snippets"
              ? "bg-neutral-800 text-sky-400"
              : "text-neutral-400 hover:text-neutral-200"
            }`}
        >
          <Code2 className="h-3 w-3" />
          Snippets ({snippets.length})
        </button>
        <button
          type="button"
          onClick={() => setMode("macros")}
          className={`flex items-center justify-center gap-1 rounded py-1 text-[11px] font-medium transition-colors ${mode === "macros"
              ? "bg-neutral-800 text-sky-400"
              : "text-neutral-400 hover:text-neutral-200"
            }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${isRecording ? "animate-pulse bg-rose-500" : "bg-neutral-600"
              }`}
          />
          Macros ({macros.length})
        </button>
      </div>

      {/* Search + inline Add (Snippets) or Fast/Timed toggle (Macros) */}
      <div className="mb-2 flex shrink-0 items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-neutral-500" />
          <input
            className="w-full rounded border border-neutral-800 bg-neutral-950 py-1 pr-2 pl-6.5 text-[11px] text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-sky-500"
            placeholder={mode === "snippets" ? "Filter snippets" : "Filter macros"}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {mode === "snippets" ? (
          <button
            type="button"
            title="Add snippet"
            onClick={openNewSnippetForm}
            className="flex shrink-0 items-center gap-1 rounded bg-sky-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add</span>
          </button>
        ) : (
          <button
            type="button"
            title={
              timedPlayback
                ? "Replay original keystroke timing (capped at 1.5s)"
                : "Fast replay (15ms step interval)"
            }
            onClick={() => setTimedPlayback((v) => !v)}
            className="flex shrink-0 items-center gap-1 rounded border border-neutral-700 bg-neutral-800 px-2 py-1 text-[11px] text-neutral-200 hover:bg-neutral-700"
          >
            {timedPlayback ? (
              <>
                <Clock className="h-3 w-3 text-sky-400" />
                Timed
              </>
            ) : (
              <>
                <Zap className="h-3 w-3 text-sky-400" />
                Fast
              </>
            )}
          </button>
        )}
      </div>

      {error && (
        <div className="mb-2 flex shrink-0 items-start justify-between gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-300">
          <span className="min-w-0 break-words">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="shrink-0 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* SNIPPETS VIEW */}
      {mode === "snippets" && (
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
          {editingSnippetId !== null && (
            <form
              onSubmit={handleSaveSnippet}
              className="flex shrink-0 flex-col gap-1.5 rounded border border-sky-500/50 bg-neutral-950 p-2"
            >
              <input
                autoFocus
                className="rounded border border-neutral-800 bg-neutral-900 px-2 py-1 text-[11px] text-neutral-100 outline-none focus:border-sky-500"
                placeholder="Snippet name"
                value={snipName}
                onChange={(e) => setSnipName(e.target.value)}
              />
              <input
                className="rounded border border-neutral-800 bg-neutral-900 px-2 py-1 text-[11px] text-neutral-100 outline-none focus:border-sky-500"
                placeholder="Parameters (comma-separated, e.g. tests, fiber)"
                value={snipParams}
                onChange={(e) => setSnipParams(e.target.value)}
                disabled={!snipHasParams}
              />
              <textarea
                rows={3}
                className="resize-y rounded border border-neutral-800 bg-neutral-900 px-2 py-1 font-mono text-[11px] text-neutral-100 outline-none focus:border-sky-500"
                placeholder="Command(s) to send..."
                value={snipCommand}
                onChange={(e) => setSnipCommand(e.target.value)}
              />
              <div className="flex items-center justify-between pt-0.5">
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-[11px] text-neutral-400">
                    <input
                      type="checkbox"
                      checked={snipHasParams}
                      onChange={(e) => setSnipHasParams(e.target.checked)}
                      className="h-3 w-3 accent-sky-500"
                    />
                    Has Params
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-neutral-400">
                    <input
                      type="checkbox"
                      checked={snipEnter}
                      onChange={(e) => setSnipEnter(e.target.checked)}
                      className="h-3 w-3 accent-sky-500"
                    />
                    Send Enter
                  </label>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingSnippetId(null);
                      setError(null);
                    }}
                    className="rounded border border-neutral-700 px-2 py-0.5 text-[11px] text-neutral-300 hover:bg-neutral-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex items-center gap-1 rounded bg-sky-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-sky-500"
                  >
                    <Check className="h-3 w-3" />
                    Save
                  </button>
                </div>
              </div>
            </form>
          )}

          {filteredSnippets.map((s) => {
            const justRan = ranSnippetId === s.id;
            return (
              <div
                key={s.id}
                role="button"
                tabIndex={hasActive ? 0 : -1}
                title={
                  hasActive
                    ? `Click to run: ${s.command}`
                    : "Connect to a terminal to run"
                }
                onClick={() => {
                  if (hasActive) runSnippet(s, false);
                }}
                onKeyDown={(e) => {
                  if (hasActive && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    runSnippet(s, false);
                  }
                }}
                className={`group flex flex-col gap-1 rounded border px-2 py-1.5 transition-colors ${justRan
                    ? "border-emerald-500/60 bg-neutral-900"
                    : hasActive
                      ? "cursor-pointer border-neutral-800 bg-neutral-950/70 hover:border-sky-500/50 hover:bg-neutral-900/90"
                      : "cursor-not-allowed border-neutral-800 bg-neutral-950/50 opacity-75"
                  }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="truncate font-medium text-neutral-200">
                      {s.name}
                    </span>
                    <button
                      type="button"
                      disabled={!hasActive}
                      title={hasActive ? "Run snippet" : "Connect to a terminal first"}
                      onClick={(e) => {
                        e.stopPropagation();
                        runSnippet(s, false);
                      }}
                      className={`inline-flex shrink-0 items-center justify-center rounded p-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${justRan
                          ? "bg-emerald-600 text-white"
                          : "bg-neutral-800 text-neutral-400 hover:bg-neutral-700 hover:text-neutral-200"
                        }`}
                    >
                      {justRan ? (
                        <Check className="h-2.5 w-2.5" />
                      ) : (
                        <Play className="h-2.5 w-2.5 fill-current" />
                      )}
                    </button>
                    {s.hasParams && (
                      <span className="shrink-0 rounded bg-neutral-800 px-1 py-0.5 text-[9px] text-neutral-400">
                        {s.params.join(", ")}
                      </span>
                    )}
                  </div>

                  {confirmDeleteId === s.id ? (
                    <div
                      className="flex shrink-0 items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          removeSnippet(s.id);
                          setConfirmDeleteId(null);
                        }}
                        className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500"
                      >
                        Del
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded p-0.5 text-neutral-400 hover:bg-neutral-800"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-0.5">
                      {s.hasParams && (
                        <button
                          type="button"
                          disabled={!hasActive}
                          title="Parameter history"
                          onClick={(e) => {
                            e.stopPropagation();
                            setParamHistorySelection("");
                            setParamDialog({
                              snippet: s,
                              broadcast: false,
                              values: s.params.map(
                                (_, index) => s.paramHistory?.[0]?.[index] ?? ""
                              ),
                            });
                          }}
                          className="inline-flex items-center justify-center rounded p-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-sky-400 disabled:opacity-40"
                        >
                          <History className="h-3 w-3" />
                        </button>
                      )}
                      {isMultiPane && (
                        <button
                          type="button"
                          disabled={!hasActive}
                          title={`Broadcast to all ${allSessionIds.length} panes in this tab`}
                          onClick={(e) => {
                            e.stopPropagation();
                            runSnippet(s, true);
                          }}
                          className="inline-flex items-center gap-0.5 rounded border border-neutral-700 bg-neutral-800 px-1 py-0.5 text-[9px] font-medium text-amber-300 hover:bg-neutral-700 disabled:opacity-40"
                        >
                          <Radio className="h-2.5 w-2.5" />
                          {allSessionIds.length}
                        </button>
                      )}
                      <button
                        type="button"
                        title="Edit snippet"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditSnippetForm(s);
                        }}
                        className="hidden rounded p-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-white group-hover:inline-flex"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Delete snippet"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(s.id);
                        }}
                        className="hidden rounded p-0.5 text-neutral-500 hover:bg-rose-600/20 hover:text-rose-400 group-hover:inline-flex"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>

                <pre
                  title={s.command}
                  className="truncate rounded bg-neutral-900/90 px-1.5 py-0.5 font-mono text-[10px] text-neutral-400"
                >
                  {s.command.replace(/\r?\n/g, " ; ")}
                  {s.appendEnter ? " ↵" : ""}
                </pre>
              </div>
            );
          })}

          {filteredSnippets.length === 0 && (
            <div className="px-2 py-6 text-center text-[11px] text-neutral-500">
              No snippets match. Click <span className="text-sky-400">+ Add</span> above to create one.
            </div>
          )}
        </div>
      )}

      {/* MACROS VIEW */}
      {mode === "macros" && (
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
          {/* Recorder control box */}
          <div className="shrink-0 rounded border border-neutral-800 bg-neutral-950 p-2">
            {isRecording ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-rose-400">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                    Recording ({recordedSteps.length} step{recordedSteps.length === 1 ? "" : "s"})
                  </span>
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="flex items-center gap-1 rounded bg-rose-600 px-2 py-1 text-[10px] font-medium text-white hover:bg-rose-500"
                  >
                    <Square className="h-2.5 w-2.5" />
                    Stop
                  </button>
                </div>
                <p className="truncate font-mono text-[10px] text-neutral-400">
                  {recordedSteps.length === 0
                    ? "Click inside the active terminal and type..."
                    : formatMacroPreview(recordedSteps)}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  disabled={!hasActive}
                  onClick={startRecording}
                  className="flex w-full items-center justify-center gap-1.5 rounded bg-rose-600/90 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span className="h-2 w-2 rounded-full bg-white" />
                  Record Macro
                </button>
                <p className="text-[10px] text-neutral-500">
                  Avoid typing passwords while recording — macros are saved locally.
                </p>
              </div>
            )}
          </div>

          {/* Save freshly recorded macro */}
          {pendingMacroSteps && !isRecording && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const name = macroNameDraft.trim();
                if (!name) {
                  setError("Macro name cannot be empty.");
                  return;
                }
                if (isDuplicateName(macros, name)) {
                  setError(`A macro named "${name}" already exists.`);
                  return;
                }
                try {
                  savePendingMacro(name);
                  setError(null);
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                }
              }}
              className="flex shrink-0 flex-col gap-1.5 rounded border border-sky-500/50 bg-neutral-950 p-2"
            >
              <span className="text-[10px] font-medium text-sky-400">
                Save recorded macro ({pendingMacroSteps.length} steps)
              </span>
              <input
                autoFocus
                className="rounded border border-neutral-800 bg-neutral-900 px-2 py-1 text-[11px] text-neutral-100 outline-none focus:border-sky-500"
                placeholder="Macro name"
                value={macroNameDraft}
                onChange={(e) => setMacroNameDraft(e.target.value)}
              />
              <div className="truncate font-mono text-[10px] text-neutral-500">
                {formatMacroPreview(pendingMacroSteps)}
              </div>
              <div className="flex justify-end gap-1">
                <button
                  type="button"
                  onClick={() => {
                    discardPendingMacro();
                    setError(null);
                  }}
                  className="rounded border border-neutral-700 px-2 py-0.5 text-[11px] text-neutral-300 hover:bg-neutral-800"
                >
                  Discard
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-1 rounded bg-sky-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-sky-500"
                >
                  <Check className="h-3 w-3" />
                  Save
                </button>
              </div>
            </form>
          )}

          {/* Saved macros list */}
          {filteredMacros.map((m) => {
            const isPlaying = playingMacroId === m.id;
            const isRenaming = renamingMacroId === m.id;
            const canPlay = hasActive && !playingMacroId && !isRecording;
            const preview = formatMacroPreview(m.steps);

            return (
              <div
                key={m.id}
                role={isRenaming ? undefined : "button"}
                tabIndex={!isRenaming && canPlay ? 0 : -1}
                title={
                  isRenaming
                    ? undefined
                    : canPlay
                      ? `Click to play: ${preview}`
                      : isPlaying
                        ? "Playing macro..."
                        : "Connect to a terminal to play"
                }
                onClick={() => {
                  if (!isRenaming && canPlay) {
                    runMacro(m, false);
                  }
                }}
                onKeyDown={(e) => {
                  if (!isRenaming && canPlay && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    runMacro(m, false);
                  }
                }}
                className={`group flex flex-col gap-1 rounded border px-2 py-1.5 transition-colors ${isPlaying
                    ? "border-sky-500/60 bg-neutral-900"
                    : canPlay
                      ? "cursor-pointer border-neutral-800 bg-neutral-950/70 hover:border-sky-500/50 hover:bg-neutral-900/90"
                      : "border-neutral-800 bg-neutral-950/60"
                  }`}
              >
                {isRenaming ? (
                  <form
                    onClick={(e) => e.stopPropagation()}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = macroRenameVal.trim();
                      if (!name) {
                        setError("Macro name cannot be empty.");
                        return;
                      }
                      if (isDuplicateName(macros, name, m.id)) {
                        setError(`A macro named "${name}" already exists.`);
                        return;
                      }
                      try {
                        renameMacro(m.id, name);
                        setRenamingMacroId(null);
                        setError(null);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : String(err));
                      }
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      autoFocus
                      className="min-w-0 flex-1 rounded border border-sky-500/70 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-neutral-100 outline-none"
                      value={macroRenameVal}
                      onChange={(e) => setMacroRenameVal(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="rounded bg-sky-600 p-0.5 text-white hover:bg-sky-500"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingMacroId(null);
                        setError(null);
                      }}
                      className="rounded p-0.5 text-neutral-400 hover:bg-neutral-800"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span className="truncate font-medium text-neutral-200">
                        {m.name}
                      </span>
                      {isPlaying ? (
                        <button
                          type="button"
                          title="Stop playback"
                          onClick={(e) => {
                            e.stopPropagation();
                            cancelPlayRef.current = true;
                          }}
                          className="inline-flex shrink-0 items-center justify-center rounded bg-rose-600 p-1 text-white hover:bg-rose-500"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!canPlay}
                          title={canPlay ? "Play macro" : "Connect to a terminal first"}
                          onClick={(e) => {
                            e.stopPropagation();
                            runMacro(m, false);
                          }}
                          className="inline-flex shrink-0 items-center justify-center rounded bg-sky-600/90 p-1 text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Play className="h-2.5 w-2.5 fill-current" />
                        </button>
                      )}
                      <span className="shrink-0 font-mono text-[9px] text-neutral-500">
                        {m.steps.length}
                      </span>
                    </div>

                    {confirmDeleteId === m.id ? (
                      <div
                        className="flex shrink-0 items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            removeMacro(m.id);
                            setConfirmDeleteId(null);
                          }}
                          className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500"
                        >
                          Del
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded p-0.5 text-neutral-400 hover:bg-neutral-800"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex shrink-0 items-center gap-0.5">
                        {!isPlaying && isMultiPane && (
                          <button
                            type="button"
                            disabled={!canPlay}
                            title={`Play on all ${allSessionIds.length} panes`}
                            onClick={(e) => {
                              e.stopPropagation();
                              runMacro(m, true);
                            }}
                            className="inline-flex items-center gap-0.5 rounded border border-neutral-700 bg-neutral-800 px-1 py-0.5 text-[9px] font-medium text-amber-300 hover:bg-neutral-700 disabled:opacity-40"
                          >
                            <Radio className="h-2.5 w-2.5" />
                            {allSessionIds.length}
                          </button>
                        )}
                        <button
                          type="button"
                          title="Rename macro"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingMacroId(m.id);
                            setMacroRenameVal(m.name);
                            setConfirmDeleteId(null);
                          }}
                          className="hidden rounded p-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-white group-hover:inline-flex"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Delete macro"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(m.id);
                          }}
                          className="hidden rounded p-0.5 text-neutral-500 hover:bg-rose-600/20 hover:text-rose-400 group-hover:inline-flex"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="truncate rounded bg-neutral-900/90 px-1.5 py-0.5 font-mono text-[10px] text-neutral-400">
                  {preview}
                </div>
              </div>
            );
          })}

          {filteredMacros.length === 0 && !pendingMacroSteps && !isRecording && (
            <div className="px-2 py-6 text-center text-[11px] text-neutral-500">
              No saved macros yet. Click <span className="text-rose-400">Record Macro</span> above to capture a sequence.
            </div>
          )}
        </div>
      )}
    </div>
  );
}