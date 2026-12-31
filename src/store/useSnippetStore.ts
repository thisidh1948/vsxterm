import { create } from "zustand";
import { isDuplicateName } from "../utils/nameUtils";
import type { CommandSnippet, MacroStep, TerminalMacro } from "../types/snippets";

const SNIPPETS_KEY = "vsxterm.snippets.v1";
const MACROS_KEY = "vsxterm.macros.v1";
const MAX_STEP_DELAY_MS = 1500;

let lastKeystrokeAt: number | null = null;

export interface SnippetInput {
  name: string;
  command: string;
  hasParams: boolean;
  params: string[];
  paramHistory?: string[][];
  appendEnter: boolean;
}

interface SnippetStoreState {
  snippets: CommandSnippet[];
  macros: TerminalMacro[];
  isRecording: boolean;
  recordedSteps: MacroStep[];
  pendingMacroSteps: MacroStep[] | null;

  addSnippet: (input: SnippetInput) => void;
  updateSnippet: (id: string, patch: Partial<SnippetInput>) => void;
  removeSnippet: (id: string) => void;
  saveParamHistory: (id: string, values: string[]) => void;
  removeParamHistory: (id: string, index: number) => void;

  startRecording: () => void;
  stopRecording: () => void;
  captureKeystroke: (data: string) => void;
  discardPendingMacro: () => void;
  savePendingMacro: (name: string) => void;

  addMacro: (input: { name: string; steps: MacroStep[] }) => void;
  updateMacro: (
    id: string,
    patch: Partial<Pick<TerminalMacro, "name" | "steps">>
  ) => void;
  renameMacro: (id: string, name: string) => void;
  removeMacro: (id: string) => void;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeSteps(raw: unknown): MacroStep[] {
  if (!Array.isArray(raw)) return [];
  const steps: MacroStep[] = [];
  for (const s of raw) {
    if (!isObject(s) || typeof s.data !== "string" || !s.data) continue;
    const delayRaw = Number(s.delayMs ?? 0);
    const delayMs = Number.isFinite(delayRaw)
      ? Math.min(MAX_STEP_DELAY_MS, Math.max(0, Math.round(delayRaw)))
      : 0;
    steps.push({ data: s.data, delayMs });
  }
  return steps;
}

function loadSnippets(): CommandSnippet[] {
  try {
    const raw = localStorage.getItem(SNIPPETS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: CommandSnippet[] = [];
    for (const item of parsed) {
      if (!isObject(item)) continue;
      if (typeof item.id !== "string" || typeof item.command !== "string") continue;
      if (!item.command.trim()) continue;
      const rawName = typeof item.name === "string" ? item.name.trim() : "";
      const name =
        rawName || item.command.trim().split(/\r?\n/)[0].slice(0, 32).trim();
      if (!name) continue;
      const hasParams =
        typeof item.hasParams === "boolean"
          ? item.hasParams
          : false;
      const params = Array.isArray(item.params)
        ? item.params
            .filter((value): value is string => typeof value === "string")
            .map((value) => value.trim())
            .filter(Boolean)
        : [];
      const paramHistory = Array.isArray(item.paramHistory)
        ? item.paramHistory
            .filter((entry) => Array.isArray(entry))
            .map((entry) =>
              entry
                .filter((value): value is string => typeof value === "string")
                .map((value) => value.trim())
            )
            .filter((entry) => entry.length > 0)
            .slice(0, 20)
        : [];
      result.push({
        id: item.id,
        name,
        command: item.command,
        hasParams,
        params,
        paramHistory,
        appendEnter:
          typeof item.appendEnter === "boolean" ? item.appendEnter : true,
      });
    }
    return result;
  } catch {
    return [];
  }
}

function loadMacros(): TerminalMacro[] {
  try {
    const raw = localStorage.getItem(MACROS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: TerminalMacro[] = [];
    for (const item of parsed) {
      if (!isObject(item) || typeof item.id !== "string") continue;
      const steps = sanitizeSteps(item.steps);
      if (steps.length === 0) continue;
      const rawName = typeof item.name === "string" ? item.name.trim() : "";
      result.push({
        id: item.id,
        name: rawName || "Macro",
        steps,
        createdAt:
          typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
            ? item.createdAt
            : Date.now(),
      });
    }
    return result;
  } catch {
    return [];
  }
}

function persistSnippets(snippets: CommandSnippet[]): void {
  try {
    localStorage.setItem(SNIPPETS_KEY, JSON.stringify(snippets));
  } catch {
    // Ignore storage quota or serialization errors
  }
}

function persistMacros(macros: TerminalMacro[]): void {
  try {
    localStorage.setItem(MACROS_KEY, JSON.stringify(macros));
  } catch {
    // Ignore storage quota or serialization errors
  }
}

function nextDefaultMacroName(macros: ReadonlyArray<TerminalMacro>): string {
  let n = macros.length + 1;
  while (isDuplicateName(macros, `Macro ${n}`)) {
    n++;
  }
  return `Macro ${n}`;
}

export const useSnippetStore = create<SnippetStoreState>((set, get) => ({
  snippets: loadSnippets(),
  macros: loadMacros(),
  isRecording: false,
  recordedSteps: [],
  pendingMacroSteps: null,

  addSnippet: (input) => {
    if (!input.command.trim()) {
      throw new Error("Command text cannot be empty.");
    }
    const effectiveName =
      input.name.trim() ||
      input.command.trim().split(/\r?\n/)[0].slice(0, 32).trim();
    if (!effectiveName) {
      throw new Error("Enter a snippet name or command.");
    }
    if (isDuplicateName(get().snippets, effectiveName)) {
      throw new Error(`A snippet named "${effectiveName}" already exists.`);
    }

    const created: CommandSnippet = {
      id: crypto.randomUUID(),
      name: effectiveName,
      command: input.command,
      hasParams: input.hasParams,
      params: input.params,
      paramHistory: input.paramHistory ?? [],
      appendEnter: input.appendEnter,
    };

    const next = [...get().snippets, created];
    persistSnippets(next);
    set({ snippets: next });
  },

  updateSnippet: (id, patch) => {
    const current = get().snippets;
    const existing = current.find((s) => s.id === id);
    if (!existing) return;

    const command =
      "command" in patch && typeof patch.command === "string"
        ? patch.command
        : existing.command;
    if (!command.trim()) {
      throw new Error("Command text cannot be empty.");
    }

    const rawName =
      "name" in patch && typeof patch.name === "string"
        ? patch.name.trim()
        : existing.name;
    const effectiveName =
      rawName || command.trim().split(/\r?\n/)[0].slice(0, 32).trim();
    if (!effectiveName) {
      throw new Error("Enter a snippet name or command.");
    }
    if (isDuplicateName(current, effectiveName, id)) {
      throw new Error(`A snippet named "${effectiveName}" already exists.`);
    }

    const hasParams =
      "hasParams" in patch && typeof patch.hasParams === "boolean"
        ? patch.hasParams
        : existing.hasParams;
    const params =
      "params" in patch && Array.isArray(patch.params)
        ? patch.params
            .map((value) => value.trim())
            .filter((value, index, values) => value && values.indexOf(value) === index)
        : existing.params;
    const appendEnter =
      "appendEnter" in patch && typeof patch.appendEnter === "boolean"
        ? patch.appendEnter
        : existing.appendEnter;
    const paramHistory =
      "paramHistory" in patch && Array.isArray(patch.paramHistory)
        ? patch.paramHistory
            .filter((entry) => entry.length > 0)
            .slice(0, 20)
        : existing.paramHistory;

    const next = current.map((s) =>
      s.id === id
        ? {
            ...s,
            name: effectiveName,
            command,
            hasParams,
            params,
            paramHistory,
            appendEnter,
          }
        : s
    );
    persistSnippets(next);
    set({ snippets: next });
  },

  removeSnippet: (id) => {
    const next = get().snippets.filter((s) => s.id !== id);
    persistSnippets(next);
    set({ snippets: next });
  },

  saveParamHistory: (id, values) => {
    const cleaned = values.map((value) => value.trim());
    if (cleaned.some((value) => !value)) return;
    const next = get().snippets.map((snippet) => {
      if (snippet.id !== id) return snippet;
      const withoutDuplicate = (snippet.paramHistory ?? []).filter(
        (entry) => entry.length !== cleaned.length ||
          entry.some((value, index) => value !== cleaned[index])
      );
      return {
        ...snippet,
        paramHistory: [cleaned, ...withoutDuplicate].slice(0, 20),
      };
    });
    persistSnippets(next);
    set({ snippets: next });
  },

  removeParamHistory: (id, index) => {
    const next = get().snippets.map((snippet) => {
      if (snippet.id !== id) return snippet;
      return {
        ...snippet,
        paramHistory: (snippet.paramHistory ?? []).filter(
          (_, historyIndex) => historyIndex !== index
        ),
      };
    });
    persistSnippets(next);
    set({ snippets: next });
  },

  startRecording: () => {
    lastKeystrokeAt = null;
    set({ isRecording: true, recordedSteps: [], pendingMacroSteps: null });
  },

  stopRecording: () => {
    lastKeystrokeAt = null;
    set((state) => ({
      isRecording: false,
      recordedSteps: [],
      pendingMacroSteps:
        state.recordedSteps.length > 0 ? state.recordedSteps : null,
    }));
  },

  captureKeystroke: (data) => {
    if (!data || !get().isRecording) return;
    const now = Date.now();
    const delayMs =
      lastKeystrokeAt === null
        ? 0
        : Math.min(MAX_STEP_DELAY_MS, Math.max(0, now - lastKeystrokeAt));
    lastKeystrokeAt = now;
    set((state) => ({
      recordedSteps: [...state.recordedSteps, { data, delayMs }],
    }));
  },

  discardPendingMacro: () => {
    lastKeystrokeAt = null;
    set({ pendingMacroSteps: null });
  },

  savePendingMacro: (name) => {
    const pending = get().pendingMacroSteps;
    if (!pending || pending.length === 0) {
      set({ pendingMacroSteps: null });
      return;
    }

    const currentMacros = get().macros;
    const trimmed = name.trim() || nextDefaultMacroName(currentMacros);
    if (isDuplicateName(currentMacros, trimmed)) {
      throw new Error(`A macro named "${trimmed}" already exists.`);
    }

    const created: TerminalMacro = {
      id: crypto.randomUUID(),
      name: trimmed,
      steps: pending,
      createdAt: Date.now(),
    };
    const next = [...currentMacros, created];
    persistMacros(next);
    set({ macros: next, pendingMacroSteps: null });
  },

  addMacro: (input) => {
    const steps = sanitizeSteps(input.steps);
    if (steps.length === 0) {
      throw new Error("Macro must contain at least one step.");
    }

    const currentMacros = get().macros;
    const trimmed = input.name.trim() || nextDefaultMacroName(currentMacros);
    if (isDuplicateName(currentMacros, trimmed)) {
      throw new Error(`A macro named "${trimmed}" already exists.`);
    }

    const created: TerminalMacro = {
      id: crypto.randomUUID(),
      name: trimmed,
      steps,
      createdAt: Date.now(),
    };
    const next = [...currentMacros, created];
    persistMacros(next);
    set({ macros: next });
  },

  updateMacro: (id, patch) => {
    const currentMacros = get().macros;
    const nextName =
      "name" in patch && typeof patch.name === "string"
        ? patch.name.trim()
        : undefined;

    if (nextName !== undefined) {
      if (!nextName) {
        throw new Error("Macro name cannot be empty.");
      }
      if (isDuplicateName(currentMacros, nextName, id)) {
        throw new Error(`A macro named "${nextName}" already exists.`);
      }
    }

    const nextSteps =
      "steps" in patch && patch.steps !== undefined
        ? sanitizeSteps(patch.steps)
        : undefined;

    if (nextSteps !== undefined && nextSteps.length === 0) {
      throw new Error("Macro must contain at least one step.");
    }

    const next = currentMacros.map((m) =>
      m.id === id
        ? {
            ...m,
            name: nextName !== undefined ? nextName : m.name,
            steps: nextSteps !== undefined ? nextSteps : m.steps,
          }
        : m
    );
    persistMacros(next);
    set({ macros: next });
  },

  renameMacro: (id, name) => {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error("Macro name cannot be empty.");
    }
    if (isDuplicateName(get().macros, trimmed, id)) {
      throw new Error(`A macro named "${trimmed}" already exists.`);
    }

    const next = get().macros.map((m) =>
      m.id === id ? { ...m, name: trimmed } : m
    );
    persistMacros(next);
    set({ macros: next });
  },

  removeMacro: (id) => {
    const next = get().macros.filter((m) => m.id !== id);
    persistMacros(next);
    set({ macros: next });
  },
}));