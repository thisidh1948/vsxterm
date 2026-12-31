import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { useSessionStore } from "../store/useSessionStore";
import { useSnippetStore } from "../store/useSnippetStore";
import type { SavedSession } from "../types/layout";
import type { CommandSnippet, MacroStep, TerminalMacro } from "../types/snippets";
import { makeUniqueName, normalizeName } from "./nameUtils";

export type ConflictMode = "skip" | "rename" | "overwrite";

export interface ExportSelection {
  sessions: boolean;
  snippets: boolean;
  macros: boolean;
}

interface ExportedSession {
  name: string;
  host: string;
  port: number;
  username: string;
  authType: "password" | "key";
  keyPath?: string;
  term?: string;
}

interface ExportedSnippet {
  name: string;
  command: string;
  hasParams: boolean;
  params: string[];
  paramHistory: string[][];
  appendEnter: boolean;
}

interface ExportedMacro {
  name: string;
  steps: MacroStep[];
}

export interface VsxtermConfigExport {
  format: "vsxterm-config";
  version: 1;
  exportedAt: string;
  sessions?: ExportedSession[];
  snippets?: ExportedSnippet[];
  macros?: ExportedMacro[];
}

export interface SectionCounts {
  added: number;
  renamed: number;
  overwritten: number;
  skipped: number;
  invalid: number;
}

export interface ExportResult {
  filePath: string;
  sessions: number;
  snippets: number;
  macros: number;
}

export interface ImportResult {
  filePath: string;
  sessions: SectionCounts;
  snippets: SectionCounts;
  macros: SectionCounts;
}

function emptyCounts(): SectionCounts {
  return { added: 0, renamed: 0, overwritten: 0, skipped: 0, invalid: 0 };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSession(raw: unknown): ExportedSession | null {
  if (!isObject(raw)) return null;
  const host = typeof raw.host === "string" ? raw.host.trim() : "";
  const username = typeof raw.username === "string" ? raw.username.trim() : "";
  if (!host || !username) return null;

  const portNum = raw.port === undefined ? 22 : Number(raw.port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;

  const authType: "password" | "key" = raw.authType === "key" ? "key" : "password";
  const keyPath =
    typeof raw.keyPath === "string" && raw.keyPath.trim()
      ? raw.keyPath.trim()
      : undefined;
  const term =
    typeof raw.term === "string" && raw.term.trim() ? raw.term.trim() : undefined;
  const rawName = typeof raw.name === "string" ? raw.name.trim() : "";
  const name = rawName || `${username}@${host}`;

  return { name, host, port: portNum, username, authType, keyPath, term };
}

function parseSnippet(raw: unknown): ExportedSnippet | null {
  if (!isObject(raw)) return null;
  const command = typeof raw.command === "string" ? raw.command : "";
  if (!command.trim()) return null;

  const rawName = typeof raw.name === "string" ? raw.name.trim() : "";
  const name = rawName || command.trim().split(/\r?\n/)[0].slice(0, 32).trim();
  if (!name) return null;

  const hasParams = typeof raw.hasParams === "boolean" ? raw.hasParams : false;
  const params = Array.isArray(raw.params)
    ? raw.params
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter((value, index, values) => value && values.indexOf(value) === index)
    : [];
  const paramHistory = Array.isArray(raw.paramHistory)
    ? raw.paramHistory
        .filter((entry): entry is unknown[] => Array.isArray(entry))
        .map((entry) =>
          entry
            .filter((value): value is string => typeof value === "string")
            .map((value) => value.trim())
        )
        .filter((entry) => entry.length > 0)
        .slice(0, 20)
    : [];
  const appendEnter = typeof raw.appendEnter === "boolean" ? raw.appendEnter : true;

  return { name, command, hasParams, params, paramHistory, appendEnter };
}

function parseMacro(raw: unknown): ExportedMacro | null {
  if (!isObject(raw)) return null;
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) return null;

  const steps: MacroStep[] = [];
  for (const s of raw.steps) {
    if (!isObject(s) || typeof s.data !== "string" || !s.data) continue;
    const delayRaw = Number(s.delayMs ?? 0);
    const delayMs = Number.isFinite(delayRaw)
      ? Math.min(1500, Math.max(0, Math.round(delayRaw)))
      : 0;
    steps.push({ data: s.data, delayMs });
  }
  if (steps.length === 0) return null;

  const rawName = typeof raw.name === "string" ? raw.name.trim() : "";
  const name = rawName || "Macro";
  return { name, steps };
}

export async function exportConfiguration(
  selection: ExportSelection
): Promise<ExportResult | null> {
  if (!selection.sessions && !selection.snippets && !selection.macros) {
    throw new Error("Select at least one category to export.");
  }

  const dateStamp = new Date().toISOString().slice(0, 10);
  const selected = await save({
    title: "Export VSXterm Configuration",
    defaultPath: `vsxterm-backup-${dateStamp}.json`,
    filters: [{ name: "JSON Backup", extensions: ["json"] }],
  });

  if (typeof selected !== "string" || !selected.trim()) {
    return null;
  }

  const { sessions } = useSessionStore.getState();
  const { snippets, macros } = useSnippetStore.getState();

  const payload: VsxtermConfigExport = {
    format: "vsxterm-config",
    version: 1,
    exportedAt: new Date().toISOString(),
  };

  if (selection.sessions) {
    payload.sessions = sessions.map((s) => ({
      name: s.name,
      host: s.host,
      port: s.port,
      username: s.username,
      authType: s.authType,
      ...(s.keyPath ? { keyPath: s.keyPath } : {}),
      ...(s.term ? { term: s.term } : {}),
    }));
  }

  if (selection.snippets) {
    payload.snippets = snippets.map((s) => ({
      name: s.name,
      command: s.command,
      hasParams: s.hasParams,
      params: s.params,
      paramHistory: s.paramHistory,
      appendEnter: s.appendEnter,
    }));
  }

  if (selection.macros) {
    payload.macros = macros.map((m) => ({
      name: m.name,
      steps: m.steps,
    }));
  }

  await invoke("local_write_text_file", {
    path: selected,
    contents: JSON.stringify(payload, null, 2),
  });

  return {
    filePath: selected,
    sessions: payload.sessions?.length ?? 0,
    snippets: payload.snippets?.length ?? 0,
    macros: payload.macros?.length ?? 0,
  };
}

export async function importConfiguration(
  conflictMode: ConflictMode
): Promise<ImportResult | null> {
  const selected = await open({
    title: "Import VSXterm Configuration",
    multiple: false,
    directory: false,
    filters: [{ name: "JSON Backup", extensions: ["json"] }],
  });

  if (typeof selected !== "string" || !selected.trim()) {
    return null;
  }

  const rawText = await invoke<string>("local_read_text_file", { path: selected });
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Selected file is not valid JSON.");
  }

  if (!isObject(parsed)) {
    throw new Error("Invalid backup file format (expected a JSON object).");
  }

  const hasKnownArrays =
    Array.isArray(parsed.sessions) ||
    Array.isArray(parsed.snippets) ||
    Array.isArray(parsed.macros);

  if (parsed.format !== "vsxterm-config" && !hasKnownArrays) {
    throw new Error(
      "File does not appear to be a VSXterm configuration backup."
    );
  }

  const sessionStore = useSessionStore.getState();
  const snippetStore = useSnippetStore.getState();

  const sessionStats = emptyCounts();
  const snippetStats = emptyCounts();
  const macroStats = emptyCounts();

  // Import sessions
  if (Array.isArray(parsed.sessions)) {
    const byName = new Map<string, SavedSession>(
      sessionStore.sessions.map((s) => [normalizeName(s.name), s])
    );

    for (const rawItem of parsed.sessions) {
      const item = parseSession(rawItem);
      if (!item) {
        sessionStats.invalid++;
        continue;
      }

      const norm = normalizeName(item.name);
      const existing = byName.get(norm);

      if (!existing) {
        const created: SavedSession = {
          id: crypto.randomUUID(),
          name: item.name,
          host: item.host,
          port: item.port,
          username: item.username,
          authType: item.authType,
          keyPath: item.keyPath,
          term: item.term,
          hasSavedPassword: false,
          hasSavedPassphrase: false,
        };
        sessionStore.addSession(created);
        byName.set(norm, created);
        sessionStats.added++;
      } else if (conflictMode === "skip") {
        sessionStats.skipped++;
      } else if (conflictMode === "rename") {
        const uniqueName = makeUniqueName(item.name, byName.keys(), "number");
        const created: SavedSession = {
          id: crypto.randomUUID(),
          name: uniqueName,
          host: item.host,
          port: item.port,
          username: item.username,
          authType: item.authType,
          keyPath: item.keyPath,
          term: item.term,
          hasSavedPassword: false,
          hasSavedPassphrase: false,
        };
        sessionStore.addSession(created);
        byName.set(normalizeName(uniqueName), created);
        sessionStats.renamed++;
      } else {
        // Overwrite: preserve saved credential flags only if the target endpoint matches
        const sameEndpoint =
          existing.host === item.host &&
          existing.port === item.port &&
          existing.username === item.username &&
          existing.authType === item.authType;

        const patch: Partial<SavedSession> = {
          name: item.name,
          host: item.host,
          port: item.port,
          username: item.username,
          authType: item.authType,
          keyPath: item.keyPath,
          term: item.term,
          ...(sameEndpoint
            ? {}
            : { hasSavedPassword: false, hasSavedPassphrase: false }),
        };
        sessionStore.updateSession(existing.id, patch);
        byName.set(norm, { ...existing, ...patch });
        sessionStats.overwritten++;
      }
    }
  }

  // Import snippets
  if (Array.isArray(parsed.snippets)) {
    const byName = new Map<string, CommandSnippet>(
      snippetStore.snippets.map((s) => [normalizeName(s.name), s])
    );

    for (const rawItem of parsed.snippets) {
      const item = parseSnippet(rawItem);
      if (!item) {
        snippetStats.invalid++;
        continue;
      }

      const norm = normalizeName(item.name);
      const existing = byName.get(norm);

      if (!existing) {
        snippetStore.addSnippet(item);
        const addedEntry = useSnippetStore
          .getState()
          .snippets.find((s) => normalizeName(s.name) === norm);
        if (addedEntry) byName.set(norm, addedEntry);
        snippetStats.added++;
      } else if (conflictMode === "skip") {
        snippetStats.skipped++;
      } else if (conflictMode === "rename") {
        const uniqueName = makeUniqueName(item.name, byName.keys(), "number");
        const renamedItem = { ...item, name: uniqueName };
        snippetStore.addSnippet(renamedItem);
        const addedEntry = useSnippetStore
          .getState()
          .snippets.find((s) => normalizeName(s.name) === normalizeName(uniqueName));
        if (addedEntry) byName.set(normalizeName(uniqueName), addedEntry);
        snippetStats.renamed++;
      } else {
        snippetStore.updateSnippet(existing.id, item);
        byName.set(norm, { ...existing, ...item });
        snippetStats.overwritten++;
      }
    }
  }

  // Import macros
  if (Array.isArray(parsed.macros)) {
    const byName = new Map<string, TerminalMacro>(
      snippetStore.macros.map((m) => [normalizeName(m.name), m])
    );

    for (const rawItem of parsed.macros) {
      const item = parseMacro(rawItem);
      if (!item) {
        macroStats.invalid++;
        continue;
      }

      const norm = normalizeName(item.name);
      const existing = byName.get(norm);

      if (!existing) {
        snippetStore.addMacro(item);
        const addedEntry = useSnippetStore
          .getState()
          .macros.find((m) => normalizeName(m.name) === norm);
        if (addedEntry) byName.set(norm, addedEntry);
        macroStats.added++;
      } else if (conflictMode === "skip") {
        macroStats.skipped++;
      } else if (conflictMode === "rename") {
        const uniqueName = makeUniqueName(item.name, byName.keys(), "number");
        snippetStore.addMacro({ ...item, name: uniqueName });
        const addedEntry = useSnippetStore
          .getState()
          .macros.find((m) => normalizeName(m.name) === normalizeName(uniqueName));
        if (addedEntry) byName.set(normalizeName(uniqueName), addedEntry);
        macroStats.renamed++;
      } else {
        snippetStore.updateMacro(existing.id, item);
        byName.set(norm, { ...existing, ...item });
        macroStats.overwritten++;
      }
    }
  }

  return {
    filePath: selected,
    sessions: sessionStats,
    snippets: snippetStats,
    macros: macroStats,
  };
}