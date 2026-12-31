import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { SavedSession } from "../types/layout";
import { isDuplicateName } from "../utils/nameUtils";

const STORAGE_KEY = "vsxterm.saved_sessions.v1";

const DEFAULT_SESSIONS: SavedSession[] = [
  {
    id: "preset-rebex",
    name: "Rebex Sandbox",
    host: "test.rebex.net",
    port: 22,
    username: "demo",
    authType: "password",
    term: "xterm-256color",
  },
];

function loadInitialSessions(): SavedSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SESSIONS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_SESSIONS;
    return parsed.map((item) => ({
      ...item,
      authType: item.authType ?? (item.keyPath ? "key" : "password"),
    }));
  } catch {
    return DEFAULT_SESSIONS;
  }
}

function persistSessions(sessions: SavedSession[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    // Ignore storage errors
  }
}

interface SessionStoreState {
  sessions: SavedSession[];
  addSession: (session: Omit<SavedSession, "id"> & { id?: string }) => SavedSession;
  updateSession: (id: string, patch: Partial<Omit<SavedSession, "id">>) => void;
  removeSession: (id: string) => void;
}

export const useSessionStore = create<SessionStoreState>((set, get) => ({
  sessions: loadInitialSessions(),

  addSession: (input) => {
    const effectiveName = input.name.trim() || `${input.username}@${input.host}`;
    if (isDuplicateName(useSessionStore.getState().sessions, effectiveName)) {
      throw new Error(`Session name "${input.name.trim()}" already exists`);
    }
    const created: SavedSession = {
      id: input.id ?? crypto.randomUUID(),
      name: input.name.trim() || `${input.username}@${input.host}`,
      host: input.host.trim(),
      port: input.port || 22,
      username: input.username.trim(),
      authType: input.authType,
      keyPath: input.keyPath?.trim() || undefined,
      hasSavedPassword: input.hasSavedPassword ?? false,
      hasSavedPassphrase: input.hasSavedPassphrase ?? false,
      term: input.term || "xterm-256color",
      startupAction: input.startupAction,
    };

    set((s) => {
      const next = [...s.sessions, created];
      persistSessions(next);
      return { sessions: next };
    });
    return created;
  },

  updateSession: (id, patch) =>
    set((s) => {
      if ("name" in patch && typeof patch.name === "string") {
        if (isDuplicateName(get().sessions, patch.name, id)) {
          throw new Error(`A session named "${patch.name.trim()}" already exists.`);
        }
      }
      if ("name" in patch && typeof patch.name === "string") {
        if (isDuplicateName(get().sessions, patch.name, id)) {
          throw new Error(`A session named "${patch.name.trim()}" already exists.`);
        }
      }
      const next = s.sessions.map((item) =>
        item.id === id
          ? {
            ...item,
            ...patch,
            keyPath:
              "keyPath" in patch ? patch.keyPath?.trim() || undefined : item.keyPath,
          }
          : item
      );
      persistSessions(next);
      return { sessions: next };
    }),

  removeSession: (id) => {
    invoke("secret_delete", { sessionId: id, kind: "password" }).catch(() => { });
    invoke("secret_delete", { sessionId: id, kind: "passphrase" }).catch(() => { });
    set((s) => {
      const next = s.sessions.filter((item) => item.id !== id);
      persistSessions(next);
      return { sessions: next };
    });
  },
}));