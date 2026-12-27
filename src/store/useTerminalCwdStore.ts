import { create } from "zustand";

export type CwdSource = "osc7" | "prompt";

export interface TerminalCwdEntry {
  path: string;
  source: CwdSource;
}

interface TerminalCwdState {
  bySession: Record<string, TerminalCwdEntry>;
  setCwd: (sessionId: string, path: string, source: CwdSource) => void;
  clearCwd: (sessionId: string) => void;
}

export const useTerminalCwdStore = create<TerminalCwdState>((set) => ({
  bySession: {},

  setCwd: (sessionId, path, source) =>
    set((state) => {
      const cleaned = path.trim();
      if (!cleaned) return state;
      const existing = state.bySession[sessionId];
      if (existing && existing.path === cleaned && existing.source === source) {
        return state;
      }
      // Once exact OSC 7 data is seen, don't let prompt heuristics overwrite it
      if (existing?.source === "osc7" && source === "prompt") {
        return state;
      }
      return {
        bySession: {
          ...state.bySession,
          [sessionId]: { path: cleaned, source },
        },
      };
    }),

  clearCwd: (sessionId) =>
    set((state) => {
      if (!(sessionId in state.bySession)) return state;
      const next = { ...state.bySession };
      delete next[sessionId];
      return { bySession: next };
    }),
}));