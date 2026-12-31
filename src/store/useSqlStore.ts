import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { SqlConnection } from "../types/sql";

const STORAGE_KEY = "vsxterm.sql_connections.v1";

function loadInitial(): SqlConnection[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
  
function persist(items: SqlConnection[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
}

interface SqlStoreState {
  connections: SqlConnection[];
  addConnection: (item: Omit<SqlConnection, "id"> & { id?: string }) => SqlConnection;
  updateConnection: (id: string, patch: Partial<Omit<SqlConnection, "id">>) => void;
  removeConnection: (id: string) => void;
}

export const useSqlStore = create<SqlStoreState>((set) => ({
  connections: loadInitial(),
  addConnection: (input) => {
    const item: SqlConnection = {
      ...input,
      id: input.id ?? crypto.randomUUID(),
      name: input.name.trim(),
      username: input.username.trim(),
      hostname: input.hostname?.trim() || undefined,
      databaseName: input.databaseName?.trim() || undefined,
      jdbcUrl: input.jdbcUrl?.trim() || undefined,
    };
    set((state) => {
      const next = [...state.connections, item];
      persist(next);
      return { connections: next };
    });
    return item;
  },
  updateConnection: (id, patch) =>
    set((state) => {
      const next = state.connections.map((item) =>
        item.id === id ? { ...item, ...patch } : item
      );
      persist(next);
      return { connections: next };
    }),
  removeConnection: (id) => {
    invoke("secret_delete", { sessionId: `sql:${id}`, kind: "password" }).catch(() => {});
    set((state) => {
      const next = state.connections.filter((item) => item.id !== id);
      persist(next);
      return { connections: next };
    });
  },
}));
