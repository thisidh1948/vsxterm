import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Code2,
  Columns2,
  Copy,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  Info,
  KeyRound,
  LayoutGrid,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plug,
  Plus,
  Radio,
  Rows2,
  Search,
  Settings,
  StickyNote,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { useWorkspaceStore } from "./store/useWorkspaceStore";
import { useSessionStore } from "./store/useSessionStore";
import { useSnippetStore } from "./store/useSnippetStore";
import { getThemeById, isLightColor, useSettingsStore } from "./store/useSettingsStore";
import { SplitWorkspace } from "./components/SplitWorkspace";
import { SftpBrowser } from "./components/SftpBrowser";
import { SnippetsPanel } from "./components/SnippetsPanel";
import { LocalFilesPanel } from "./components/LocalFilesPanel";
import { SettingsModal } from "./components/SettingsModal";
import { HostKeyModal } from "./components/HostKeyModal";
import {
  ConnectModal,
  type ConnectModalMode,
  type ConnectSubmitPayload,
} from "./components/ConnectModal";
import { collectLeaves, computeLayout, findAdjacentPane } from "./utils/layoutTree";
import { isDuplicateName, makeUniqueName } from "./utils/nameUtils";
import type {
  SavedSession,
  SessionConnectConfig,
  SidebarTab,
  SplitDirection,
} from "./types/layout";
import "./App.css";
import { AboutModal } from "./components/AboutModal";
import { WindowControls } from "./components/WindowControls";
import { ConfirmDeleteModal } from "./components/ConfirmDeleteModal";
import { NotesPanel, type Note } from "./components/NotesPanel";
import { NoteWorkspace } from "./components/NoteWorkspace";
import { SqlConnectionsPanel } from "./components/SqlConnectionsPanel";
import { SqlConnectionModal } from "./components/SqlConnectionModal";
import { useSqlStore } from "./store/useSqlStore";
import type { SqlConnection } from "./types/sql";
import { FileEditorWorkspace, type OpenFile } from "./components/FileEditorWorkspace";

interface ModalState {
  mode: ConnectModalMode;
  tabId?: string;
  targetPaneId?: string;
  initial?: Partial<SessionConnectConfig>;
  initialSaved?: SavedSession | null;
}

function parseQuickConnect(raw: string): Partial<SessionConnectConfig> {
  const value = raw.trim();
  if (!value) return {};
  const atIdx = value.indexOf("@");
  const username = atIdx > 0 ? value.slice(0, atIdx) : "";
  const hostPort = atIdx >= 0 ? value.slice(atIdx + 1) : value;
  const colonIdx = hostPort.lastIndexOf(":");
  if (colonIdx > 0 && /^\d+$/.test(hostPort.slice(colonIdx + 1))) {
    return {
      username,
      host: hostPort.slice(0, colonIdx),
      port: Number(hostPort.slice(colonIdx + 1)),
    };
  }
  return { username, host: hostPort, port: 22 };
}

function savedToConnectConfig(
  s: SavedSession,
  defaultTerm: string
): SessionConnectConfig {
  return {
    savedSessionId: s.id,
    authType: s.authType,
    name: s.name,
    host: s.host,
    port: s.port,
    username: s.username,
    keyPath: s.keyPath,
    term: s.term ?? defaultTerm,
    startupAction: s.startupAction,
  };
}

function canConnectDirectly(s: SavedSession): boolean {
  if (s.authType === "key") return Boolean(s.keyPath);
  return Boolean(s.hasSavedPassword);
}

const SIDEBAR_TITLES: Record<SidebarTab, string> = {
  sessions: "Sessions",
  sql: "SQL Connections",
  notes: "Notes",
  sftp: "SFTP",
  snippets: "Snippets & Macros",
  local: "Local Files",
};

const SIDEBAR_WIDTH_KEY = "vsxterm.sidebarWidth.v1";
const DEFAULT_SIDEBAR_WIDTH = 288;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 720;

function clampSidebarWidth(width: number): number {
  const viewportCap =
    typeof window !== "undefined"
      ? Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.6))
      : MAX_SIDEBAR_WIDTH;
  const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, viewportCap);
  return Math.min(maxAllowed, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

function loadSidebarWidth(): number {
  try {
    const raw = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_SIDEBAR_WIDTH;
    return clampSidebarWidth(parsed);
  } catch {
    return DEFAULT_SIDEBAR_WIDTH;
  }
}

export default function App() {
  const {
    tabs,
    activeTabId,
    openTab,
    setActiveTab,
    setActivePane,
    splitActivePane,
    toggleBroadcast,
    closeTab,
  } = useWorkspaceStore();

  const { sessions, addSession, updateSession, removeSession } = useSessionStore();
  const { connections: sqlConnections, addConnection, updateConnection } = useSqlStore();
  const isRecordingMacro = useSnippetStore((s) => s.isRecording);
  const settings = useSettingsStore((s) => s.settings);

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("sessions");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(loadSidebarWidth);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;

  const [searchQuery, setSearchQuery] = useState("");
  const [quickConnect, setQuickConnect] = useState("");
  const [modal, setModal] = useState<ModalState | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [settingsSection, setSettingsSection] = useState<"general" | "backup">("general");
  const [sqlModal, setSqlModal] = useState<SqlConnection | null | false>(false);
  const [confirmDeleteSsh, setConfirmDeleteSsh] = useState<SavedSession | null>(null);
  const [notes, setNotes] = useState<Note[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem("vsxterm.notes.v1") || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [noteTabs, setNoteTabs] = useState<string[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [fileTabs, setFileTabs] = useState<OpenFile[]>([]);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [fileDirty, setFileDirty] = useState<Record<string, boolean>>({});

  const openSettings = (section: "general" | "backup" = "general") => {
    setSettingsSection(section);
    setShowSettings(true);
  };

  useEffect(() => {
    const onResize = () => {
      setSidebarWidth((prev) => {
        const next = clampSidebarWidth(prev);
        sidebarWidthRef.current = next;
        return next === prev ? prev : next;
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const cleanupOnUnload = () => {
      void invoke("sftp_cleanup_temp_files", { maxAgeSeconds: 0 }).catch(() => {});
    };
    window.addEventListener("beforeunload", cleanupOnUnload);
    return () => window.removeEventListener("beforeunload", cleanupOnUnload);
  }, []);

  const persistSidebarWidth = (width: number) => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
    } catch {
      // Ignore storage errors
    }
  };

  const handleSidebarResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const handle = e.currentTarget;
    const startX = e.clientX;
    const startWidth =
      sidebarRef.current?.getBoundingClientRect().width ?? sidebarWidthRef.current;

    handle.setPointerCapture(e.pointerId);
    setIsResizingSidebar(true);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let finished = false;
    const onMove = (ev: PointerEvent) => {
      const nextWidth = clampSidebarWidth(startWidth + (ev.clientX - startX));
      sidebarWidthRef.current = nextWidth;
      setSidebarWidth(nextWidth);
    };

    const onUp = () => {
      if (finished) return;
      finished = true;
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      handle.removeEventListener("lostpointercapture", onUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setIsResizingSidebar(false);
      persistSidebarWidth(sidebarWidthRef.current);
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
    handle.addEventListener("lostpointercapture", onUp);
  };

  const handleSidebarResizeReset = () => {
    const next = clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    sidebarWidthRef.current = next;
    setSidebarWidth(next);
    persistSidebarWidth(next);
  };

  const activeTheme = useMemo(
    () => getThemeById(settings.themeId),
    [settings.themeId]
  );

  useEffect(() => {
    document.documentElement.dataset.theme = isLightColor(activeTheme.background)
      ? "light"
      : "dark";
    document.documentElement.style.setProperty(
      "--terminal-bg",
      activeTheme.background ?? "#000000",
    )
  }, [activeTheme]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId]
  );

  const activePaneLeaves = useMemo(
    () => (activeTab ? collectLeaves(activeTab.root) : []),
    [activeTab]
  );

  const activeSessionIds = useMemo(
    () => activePaneLeaves.map((l) => l.sessionId),
    [activePaneLeaves]
  );

  const activeLeaf = useMemo(
    () => activePaneLeaves.find((l) => l.paneId === activeTab?.activePaneId) ?? null,
    [activePaneLeaves, activeTab]
  );

  const totalSessions = useMemo(
    () => tabs.reduce((sum, t) => sum + collectLeaves(t.root).length, 0),
    [tabs]
  );

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.host.toLowerCase().includes(q) ||
        s.username.toLowerCase().includes(q)
    );
  }, [sessions, searchQuery]);

  const selectSidebarPanel = (target: SidebarTab) => {
    if (target === "local" && settings.localOpenExternally) {
      invoke("local_open_in_explorer", {
        path: settings.localDefaultPath.trim() || null,
        revealFile: false,
      }).catch((err) => {
        console.error("Failed to open local folder:", err);
      });
      return;
    }

    if (sidebarOpen && sidebarTab === target) {
      setSidebarOpen(false);
    } else {
      setSidebarTab(target);
      setSidebarOpen(true);
    }
  };

  const openNewConnectionModal = (initial?: Partial<SessionConnectConfig>) => {
    setModal({
      mode: "new-tab",
      initial: { term: settings.defaultTerm, ...initial },
      initialSaved: null,
    });
  };

  const openSqlConnectionModal = (initial?: SqlConnection | null) =>
    setSqlModal(initial ?? null);

  const saveSqlConnection = (
    connection: Omit<SqlConnection, "id"> & { id?: string; password?: string },
    savePassword: boolean
  ) => {
    const { password: _password, ...stored } = connection;
    const existing = sqlConnections.some((item) => item.id === connection.id);
    if (existing) {
      updateConnection(connection.id!, {
        ...stored,
        passwordSaved: savePassword,
      });
    } else {
      addConnection({ ...stored, passwordSaved: savePassword });
    }
    setSqlModal(false);
  };

  const persistNotes = (next: Note[]) => {
    setNotes(next);
    try {
      localStorage.setItem("vsxterm.notes.v1", JSON.stringify(next));
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  };

  const openNote = (note: Note) => {
    setNoteTabs((current) =>
      current.includes(note.id) ? current : [...current, note.id]
    );
    setActiveNoteId(note.id);
    setActiveFileId(null);
  };

  const updateNote = (noteId: string, patch: Partial<Pick<Note, "title" | "content">>) => {
    persistNotes(
      notes.map((note) =>
        note.id === noteId
          ? { ...note, ...patch, updatedAt: Date.now() }
          : note
      )
    );
  };

  const closeNoteTab = (noteId: string) => {
    setNoteTabs((current) => {
      const next = current.filter((id) => id !== noteId);
      if (activeNoteId === noteId) {
        setActiveNoteId(next[next.length - 1] ?? null);
      }
      return next;
    });
  };

  const openFile = (file: Omit<OpenFile, "id">) => {
    const id = `${file.kind}:${file.sessionId ?? ""}:${file.path}`;
    setFileTabs((current) => {
      const existing = current.find((item) => item.id === id);
      return existing ? current : [...current, { ...file, id }];
    });
    setActiveFileId(id);
    setActiveNoteId(null);
  };

  const closeFileTab = (fileId: string) => {
    setFileTabs((current) => current.filter((file) => file.id !== fileId));
    setFileDirty((current) => {
      const next = { ...current };
      delete next[fileId];
      return next;
    });
    if (activeFileId === fileId) {
      const remaining = fileTabs.filter((file) => file.id !== fileId);
      setActiveFileId(remaining[remaining.length - 1]?.id ?? null);
    }
  };

  const duplicateSqlConnection = (connection: SqlConnection) => {
    const existingNames = sqlConnections.map((item) => item.name);
    let copyNumber = 1;
    let name = `${connection.name} Copy`;
    while (existingNames.includes(name)) {
      copyNumber++;
      name = `${connection.name} Copy ${copyNumber}`;
    }

    const duplicate = addConnection({
      ...connection,
      id: undefined,
      name,
      passwordSaved: connection.passwordSaved,
    });

    if (connection.passwordSaved) {
      invoke<string | null>("secret_load", {
        sessionId: `sql:${connection.id}`,
        kind: "password",
      })
        .then((password) => {
          if (password) {
            return invoke("secret_set", {
              sessionId: `sql:${duplicate.id}`,
              kind: "password",
              value: password,
            });
          }
        })
        .catch(() => {});
    }
  };

  const connectSqlConnection = async (connection: SqlConnection, enteredPassword?: string) => {
    let password = enteredPassword;
    if (connection.passwordSaved) {
      password =
        await invoke<string | null>("secret_load", {
          sessionId: `sql:${connection.id}`,
          kind: "password",
        }).catch(() => null) ?? undefined;
    }
    useWorkspaceStore.getState().openTab({
      kind: "sql",
      savedSessionId: `sql:${connection.id}`,
      authType: "password",
      name: connection.name,
      host: connection.hostname ?? "",
      port: connection.port ?? 0,
      username: connection.username,
      password,
      databaseType: connection.databaseType,
      jdbcUrl: connection.jdbcUrl,
      databaseName: connection.databaseName,
    });
  };

  const openSplitModal = (
    tabId: string,
    targetPaneId: string,
    direction: SplitDirection,
    saved?: SavedSession | null
  ) => {
    setActivePane(tabId, targetPaneId);
    setModal({
      mode: direction === "row" ? "split-row" : "split-column",
      tabId,
      targetPaneId,
      initial: saved
        ? savedToConnectConfig(saved, settings.defaultTerm)
        : { term: settings.defaultTerm },
      initialSaved: saved ?? null,
    });
  };

  const handleDuplicateSession = (s: SavedSession) => {
    const uniqueName = makeUniqueName(
      s.name,
      sessions.map((x) => x.name),
      "copy"
    );
    setModal({
      mode: "save-only",
      initial: {
        savedSessionId: undefined,
        authType: s.authType,
        name: uniqueName,
        host: s.host,
        port: s.port,
        username: s.username,
        keyPath: s.keyPath,
        term: s.term ?? settings.defaultTerm,
        startupAction: s.startupAction,
      },
      initialSaved: null,
    });
  };

  const handleSavedSessionLaunch = (
    s: SavedSession,
    target: "new-tab" | "split-row" | "split-column"
  ) => {
    if (canConnectDirectly(s)) {
      const cfg = savedToConnectConfig(s, settings.defaultTerm);
      if (target === "new-tab") {
        openTab(cfg);
      } else if (activeTab) {
        splitActivePane(activeTab.id, target === "split-row" ? "row" : "column", cfg);
      }
      return;
    }

    if (target !== "new-tab" && activeTab) {
      openSplitModal(
        activeTab.id,
        activeTab.activePaneId,
        target === "split-row" ? "row" : "column",
        s
      );
    } else {
      setModal({
        mode: "new-tab",
        initial: savedToConnectConfig(s, settings.defaultTerm),
        initialSaved: s,
      });
    }
  };

  const handleSavedSecretChanged = (
    sessionId: string,
    kind: "password" | "passphrase",
    exists: boolean
  ) => {
    updateSession(
      sessionId,
      kind === "password" ? { hasSavedPassword: exists } : { hasSavedPassphrase: exists }
    );
  };

  const handleModalSubmit = async ({
    config,
    saveSession,
    saveSecret,
    secretValue,
  }: ConnectSubmitPayload) => {
    let savedId = config.savedSessionId;
    const secretKind = config.authType === "key" ? "passphrase" : "password";
    const shouldPersist =
      saveSession ||
      saveSecret ||
      modal?.mode === "edit-saved" ||
      modal?.mode === "save-only";
    const effectiveName = config.name?.trim() || `${config.username}@${config.host}`;

    if (shouldPersist) {
      const excludeId =
        savedId && sessions.some((s) => s.id === savedId) ? savedId : undefined;
      if (isDuplicateName(sessions, effectiveName, excludeId)) {
        throw new Error(`A session named "${effectiveName}" already exists.`);
      }

      if (savedId && sessions.some((s) => s.id === savedId)) {
        if (saveSecret && secretValue) {
          await invoke("secret_set", {
            sessionId: savedId,
            kind: secretKind,
            value: secretValue,
          });
        }
        updateSession(savedId, {
          name: effectiveName,
          host: config.host,
          port: config.port,
          username: config.username,
          authType: config.authType,
          keyPath: config.keyPath,
          term: config.term,
          startupAction: config.startupAction,
          ...(saveSecret && secretValue
            ? secretKind === "password"
              ? { hasSavedPassword: true }
              : { hasSavedPassphrase: true }
            : {}),
        });
      } else {
        savedId = crypto.randomUUID();
        if (saveSecret && secretValue) {
          await invoke("secret_set", {
            sessionId: savedId,
            kind: secretKind,
            value: secretValue,
          });
        }
        addSession({
          id: savedId,
          name: effectiveName,
          host: config.host,
          port: config.port,
          username: config.username,
          authType: config.authType,
          keyPath: config.keyPath,
          term: config.term,
          startupAction: config.startupAction,
          hasSavedPassword: saveSecret && secretKind === "password" && Boolean(secretValue),
          hasSavedPassphrase:
            saveSecret && secretKind === "passphrase" && Boolean(secretValue),
        });
      }
    }

    const finalConfig: SessionConnectConfig = {
      ...config,
      name: effectiveName,
      savedSessionId: savedId,
      password: saveSecret && secretKind === "password" ? undefined : config.password,
      keyPassphrase:
        saveSecret && secretKind === "passphrase" ? undefined : config.keyPassphrase,
    };

    if (modal?.mode === "new-tab") {
      openTab(finalConfig);
    } else if (
      (modal?.mode === "split-row" || modal?.mode === "split-column") &&
      modal.tabId &&
      modal.targetPaneId
    ) {
      setActivePane(modal.tabId, modal.targetPaneId);
      splitActivePane(
        modal.tabId,
        modal.mode === "split-row" ? "row" : "column",
        finalConfig
      );
    }

    setModal(null);
  };

  const handleQuickConnectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    openNewConnectionModal(parseQuickConnect(quickConnect));
  };

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const isFormInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          (target.tagName === "TEXTAREA" &&
            !target.classList.contains("xterm-helper-textarea")));

      if (ev.ctrlKey && !ev.shiftKey && ev.key === ",") {
        ev.preventDefault();
        if (!modal && !showInfo) {
          setSettingsSection("general");
          setShowSettings((v) => !v);
        }
        return;
      }

      if (isFormInput || modal || showSettings || showInfo) return;

      const state = useWorkspaceStore.getState();
      const tab = state.tabs.find((t) => t.id === state.activeTabId);
      const defaultTerm = useSettingsStore.getState().settings.defaultTerm;
      const lower = ev.key.toLowerCase();

      if (ev.ctrlKey && ev.shiftKey && lower === "t") {
        ev.preventDefault();
        setModal({
          mode: "new-tab",
          initial: { term: defaultTerm },
          initialSaved: null,
        });
        return;
      }

      if (!tab) return;

      if (ev.ctrlKey && ev.shiftKey) {
        if (lower === "d") {
          ev.preventDefault();
          setModal({
            mode: "split-row",
            tabId: tab.id,
            targetPaneId: tab.activePaneId,
            initial: { term: defaultTerm },
            initialSaved: null,
          });
        } else if (lower === "e") {
          ev.preventDefault();
          setModal({
            mode: "split-column",
            tabId: tab.id,
            targetPaneId: tab.activePaneId,
            initial: { term: defaultTerm },
            initialSaved: null,
          });
        } else if (lower === "z") {
          ev.preventDefault();
          state.toggleZoom(tab.id, tab.activePaneId);
        } else if (lower === "b") {
          ev.preventDefault();
          state.toggleBroadcast(tab.id);
        } else if (lower === "w") {
          ev.preventDefault();
          state.closePaneInTab(tab.id, tab.activePaneId);
        }
        return;
      }

      if (ev.altKey && ev.key.startsWith("Arrow")) {
        const dirMap: Record<string, "left" | "right" | "up" | "down"> = {
          ArrowLeft: "left",
          ArrowRight: "right",
          ArrowUp: "up",
          ArrowDown: "down",
        };
        const dir = dirMap[ev.key];
        if (!dir) return;
        ev.preventDefault();
        const { panes } = computeLayout(tab.root);
        const nextId = findAdjacentPane(panes, tab.activePaneId, dir);
        if (nextId) state.setActivePane(tab.id, nextId);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modal, showSettings, showInfo]);

  const currentPaneConfig = useMemo(() => {
    if (!modal?.tabId || !modal.targetPaneId) return null;
    const t = tabs.find((x) => x.id === modal.tabId);
    if (!t) return null;
    return collectLeaves(t.root).find((l) => l.paneId === modal.targetPaneId)?.config ?? null;
  }, [modal, tabs]);

  const activeHostLabel = activeLeaf
    ? `${activeLeaf.config.username}@${activeLeaf.config.host}`
    : null;

  const railPanels: {
    id: SidebarTab;
    title: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
      { id: "sessions", title: "SSH Sessions", icon: LayoutGrid },
      { id: "sql", title: "SQL Connections", icon: Database },
      { id: "sftp", title: "SFTP Browser", icon: FolderOpen },
      { id: "snippets", title: "Snippets & Macros", icon: Code2 },
      {
        id: "local",
        title: settings.localOpenExternally
          ? "Open Local Folder in File Explorer"
          : "Local Files (This PC)",
        icon: HardDrive,
      },
      { id: "notes", title: "Notes", icon: StickyNote },
    ];

  return (
    <div className="app-shell flex h-screen w-screen flex-col bg-neutral-950 text-neutral-100">
      {/* Top Header Bar */}
      <header
        data-tauri-drag-region
        className="app-titlebar flex h-9 shrink-0 select-none items-center border-b border-neutral-800 bg-neutral-950 pl-3 pr-0"
      >
        <div className="flex items-center gap-2">
          <img
            src="/vsxterm.png"
            alt="VSXterm"
            className="pointer-events-none h-6 w-6 object-contain"
          />
          <span className="pointer-events-none text-xs font-semibold text-neutral-100">
            VSXterm
          </span>
          <span className="rounded border border-neutral-700 bg-neutral-950 px-1.5 py-0.5 font-mono text-[10px] text-neutral-400">
            v2.0.1
          </span>
        </div>
        <div data-tauri-drag-region className="h-full min-w-4 flex-1" />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openNewConnectionModal()}
            className="flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500"
          >
            <Plus className="h-3.5 w-3.5" />
            Connect
          </button>

          <form onSubmit={handleQuickConnectSubmit} className="hidden sm:block">
            <input
              className="w-56 rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1 font-mono text-[11px] text-neutral-100 outline-none placeholder:text-neutral-500 focus:border-sky-500"
              placeholder="Quick connect: user@host:22"
              value={quickConnect}
              onChange={(e) => setQuickConnect(e.target.value)}
            />
          </form>
        </div>
        {/* Native-style window controls */}
        <div className="h-4 w-px shrink-0 bg-neutral-800" />
        <WindowControls />
      </header>

      {/* Main Content Area */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Far-Left Vertical Activity Rail */}
        <nav className="app-activity-bar flex w-11 shrink-0 flex-col items-center justify-between border-r border-neutral-800 bg-neutral-950 py-2 select-none">
          <div className="flex flex-col items-center gap-2">
            {railPanels.map(({ id, title, icon: Icon }) => {
              const active =
                sidebarOpen &&
                sidebarTab === id &&
                !(id === "local" && settings.localOpenExternally);
              return (
                <button
                  key={id}
                  type="button"
                  title={title}
                  onClick={() => selectSidebarPanel(id)}
                  className={`relative flex h-8 w-8 items-center justify-center rounded transition-colors ${active
                    ? "bg-neutral-800 text-sky-400"
                    : "text-neutral-500 hover:bg-neutral-900 hover:text-neutral-200"
                    }`}
                >
                  {active && (
                    <span className="absolute -left-[6px] h-5 w-[2px] rounded-r bg-sky-500" />
                  )}
                  <Icon className="h-4 w-4" />
                  {id === "snippets" && isRecordingMacro && (
                    <span
                      title="Macro recording in progress"
                      className="absolute top-1 right-1 h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500"
                    />
                  )}
                </button>
              );
            })}

            <div className="my-0.5 w-5 border-t border-neutral-800" />

            <button
              type="button"
              title="Terminals (hide sidebar)"
              onClick={() => setSidebarOpen(false)}
              className={`relative flex h-8 w-8 items-center justify-center rounded transition-colors ${!sidebarOpen
                ? "bg-neutral-800 text-sky-400"
                : "text-neutral-500 hover:bg-neutral-900 hover:text-neutral-200"
                }`}
            >
              {!sidebarOpen && (
                <span className="absolute -left-[6px] h-5 w-[2px] rounded-r bg-sky-500" />
              )}
              <Terminal className="h-4 w-4" />
            </button>
          </div>
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              title="About VSXterm"
              onClick={() => setShowInfo(true)}
              className={`flex h-8 w-8 items-center justify-center rounded transition-colors ${showInfo
                ? "bg-neutral-800 text-sky-400"
                : "text-neutral-500 hover:bg-neutral-900 hover:text-neutral-200"
                }`}
            >
              <Info className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="Settings (Ctrl+,)"
              onClick={() => openSettings("general")}
              className={`flex h-8 w-8 items-center justify-center rounded transition-colors ${showSettings
                ? "bg-neutral-800 text-sky-400"
                : "text-neutral-500 hover:bg-neutral-900 hover:text-neutral-200"
                }`}
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </nav>

        {/* Collapsible & Resizable Left Sidebar */}
        {sidebarOpen && (
          <>
            <aside
              ref={sidebarRef}
              style={
                {
                  width: `${sidebarWidth}px`,
                  "--vsx-sidebar-font-size": `${settings.fontSize}px`,
                } as React.CSSProperties
              }
              className="app-sidebar flex shrink-0 flex-col overflow-hidden border-r border-neutral-800 bg-neutral-900/70 select-none"
            >
              {/* Compact Sidebar Header */}
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-neutral-800 px-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[10px] font-semibold tracking-wider text-neutral-400 uppercase">
                    {SIDEBAR_TITLES[sidebarTab]}
                  </span>
                  {sidebarTab === "snippets" && isRecordingMacro && (
                    <span className="rounded bg-rose-500/20 px-1 py-0.5 text-[9px] font-medium text-rose-400">
                      REC
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  title="Collapse sidebar"
                  onClick={() => setSidebarOpen(false)}
                  className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </button>
              </div>

              {sidebarTab === "sessions" && (
                <div className="flex min-h-0 flex-1 flex-col p-2.5">
                  {/* Search Input */}
                  <div className="mb-2.5 flex items-center gap-1">
                    <div className="relative min-w-0 flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
                      <input
                        className="w-full rounded border border-neutral-800 bg-neutral-950 py-1.5 pr-2 pl-8 text-xs text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-sky-500"
                        placeholder="Search sessions"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      title="Export / Import configuration"
                      onClick={() => openSettings("backup")}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-sky-400"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Add saved session"
                      onClick={() =>
                        setModal({
                          mode: "save-only",
                          initial: { term: settings.defaultTerm },
                          initialSaved: null,
                        })
                      }
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-sky-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Saved Session List */}
                  <div className="flex flex-1 flex-col gap-1 overflow-y-auto">
                    {filteredSessions.map((s) => (
                      <div
                        key={s.id}
                        onClick={() => handleSavedSessionLaunch(s, "new-tab")}
                        className="group flex cursor-pointer items-center justify-between gap-2 rounded border border-transparent px-2 py-1.5 text-xs transition-colors hover:border-neutral-800 hover:bg-neutral-800/70"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {s.authType === "key" ? (
                            <KeyRound className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                          ) : (
                            <Lock className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-neutral-200">
                                {s.name}
                              </span>
                            </div>
                            <div className="truncate font-mono text-[10px] text-neutral-500">
                              {s.username}@{s.host}:{s.port}
                            </div>
                          </div>
                        </div>

                        <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                          {activeTab && (
                            <>
                              <button
                                type="button"
                                title="Open in Split Right"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSavedSessionLaunch(s, "split-row");
                                }}
                                className="rounded p-1 text-neutral-400 hover:bg-neutral-700 hover:text-white"
                              >
                                <Columns2 className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title="Open in Split Down"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSavedSessionLaunch(s, "split-column");
                                }}
                                className="rounded p-1 text-neutral-400 hover:bg-neutral-700 hover:text-white"
                              >
                                <Rows2 className="h-3 w-3" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            title="Duplicate session"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDuplicateSession(s);
                            }}
                            className="rounded p-1 text-neutral-400 hover:bg-neutral-700 hover:text-white"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Edit session / password / key"
                            onClick={(e) => {
                              e.stopPropagation();
                              setModal({
                                mode: "edit-saved",
                                initial: savedToConnectConfig(s, settings.defaultTerm),
                                initialSaved: s,
                              });
                            }}
                            className="rounded p-1 text-neutral-400 hover:bg-neutral-700 hover:text-white"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Delete saved session"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteSsh(s);
                            }}
                            className="rounded p-1 text-neutral-500 hover:bg-rose-600/20 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}

                    {filteredSessions.length === 0 && (
                      <div className="px-2 py-4 text-center text-[11px] text-neutral-500">
                        No sessions found. Click <span className="text-sky-400">+</span> to add one.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {sidebarTab === "sql" && (
                <SqlConnectionsPanel
                  onAdd={() => openSqlConnectionModal(null)}
                  onEdit={(connection) => openSqlConnectionModal(connection)}
                  onConnect={(connection) => void connectSqlConnection(connection)}
                  onDuplicate={duplicateSqlConnection}
                />
              )}

              {sidebarTab === "notes" && (
                <NotesPanel
                  onOpenNote={openNote}
                  onCreateNote={(note) => {
                    persistNotes([note, ...notes]);
                    openNote(note);
                  }}
                  onDeleteNote={(note) => {
                    persistNotes(notes.filter((item) => item.id !== note.id));
                    closeNoteTab(note.id);
                  }}
                  onDuplicateNote={(note) => {
                    persistNotes([note, ...notes]);
                    openNote(note);
                  }}
                />
              )}

              {sidebarTab === "sftp" && (
                <SftpBrowser
                  sessionId={activeLeaf?.sessionId ?? null}
                  savedSessionKey={activeLeaf?.config.savedSessionId ?? null}
                  hostLabel={activeHostLabel}
                  unavailableReason={
                    activeLeaf?.config.kind === "sql"
                      ? "SFTP is available for SSH sessions only. Select an SSH session to browse remote files."
                      : null
                  }
                  onOpenFile={openFile}
                />
              )}

              {sidebarTab === "snippets" && (
                <SnippetsPanel
                  activeSessionId={activeLeaf?.sessionId ?? null}
                  allSessionIds={activeSessionIds}
                />
              )}

              {sidebarTab === "local" && (
                <LocalFilesPanel
                  defaultPath={settings.localDefaultPath}
                  activeSessionId={activeLeaf?.sessionId ?? null}
                  savedSessionKey={activeLeaf?.config.savedSessionId ?? null}
                  activeHostLabel={activeHostLabel}
                  onOpenSettings={() => openSettings("general")}
                  onOpenFile={openFile}
                />
              )}
            </aside>

            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              title="Drag to resize · Double-click to reset"
              onPointerDown={handleSidebarResizeStart}
              onDoubleClick={handleSidebarResizeReset}
              className="group relative z-20 -mx-[3px] flex w-[6px] shrink-0 cursor-col-resize items-center justify-center touch-none select-none"
            >
              <div
                className={`h-full w-[2px] transition-colors ${isResizingSidebar
                  ? "bg-sky-500"
                  : "bg-transparent group-hover:bg-sky-500/80"
                  }`}
              />
            </div>
          </>
        )}

        {/* Right Workspace Column */}
        <div className="app-workspace flex min-w-0 flex-1 flex-col bg-neutral-950">
          {/* Numbered Tab Bar + Right Split Toolbar */}
          <div className="app-tabbar flex h-9 shrink-0 items-center justify-between border-b border-neutral-800 bg-neutral-900 select-none">
            <div className="flex h-full min-w-0 flex-1 items-center overflow-x-auto">
              {!sidebarOpen && (
                <button
                  type="button"
                  title="Expand sidebar"
                  onClick={() => setSidebarOpen(true)}
                  className="flex h-full shrink-0 items-center border-r border-neutral-800 px-2.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                >
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                </button>
              )}

              {fileTabs.map((file) => {
                const isActive = activeFileId === file.id;
                return (
                  <div
                    key={file.id}
                    onClick={() => {
                      setActiveNoteId(null);
                      setActiveFileId(file.id);
                    }}
                    className={`app-tab group flex h-full max-w-[230px] shrink-0 cursor-pointer items-center gap-2 border-r border-neutral-800 px-3 text-xs ${isActive ? "active bg-neutral-950 text-white" : "text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-200"}`}
                  >
                    <Pencil className="h-3 w-3 shrink-0 text-sky-400" />
                    <span className="truncate font-mono">
                      {fileDirty[file.id] ? "● " : ""}{file.title}
                    </span>
                    <button
                      type="button"
                      title="Close File"
                      onClick={(event) => {
                        event.stopPropagation();
                        closeFileTab(file.id);
                      }}
                      className="ml-auto rounded p-0.5 text-neutral-500 hover:bg-neutral-700 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}

              {noteTabs.map((noteId) => {
                const note = notes.find((item) => item.id === noteId);
                if (!note) return null;
                const isActive = activeNoteId === noteId;
                return (
                  <div
                    key={`note-${noteId}`}
                    onClick={() => setActiveNoteId(noteId)}
                    className={`app-tab group flex h-full max-w-[230px] shrink-0 cursor-pointer items-center gap-2 border-r border-neutral-800 px-3 text-xs ${isActive ? "active bg-neutral-950 text-white" : "text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-200"}`}
                  >
                    <StickyNote className="h-3 w-3 shrink-0 text-amber-400/80" />
                    <span className="truncate">{note.title || "Untitled"}</span>
                    <button
                      type="button"
                      title="Close Note"
                      onClick={(event) => {
                        event.stopPropagation();
                        closeNoteTab(noteId);
                      }}
                      className="ml-auto rounded p-0.5 text-neutral-500 hover:bg-neutral-700 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}

              {tabs.map((tab, idx) => {
                const isActive = tab.id === activeTabId;
                const tabLeaves = collectLeaves(tab.root);
                const paneCount = tabLeaves.length;
                const isSqlTab = tabLeaves.length > 0 && tabLeaves.every(
                  (leaf) => leaf.config.kind === "sql"
                );
                return (
                  <div
                    key={tab.id}
                    onClick={() => {
                      setActiveNoteId(null);
                      setActiveFileId(null);
                      setActiveTab(tab.id);
                    }}
                    className={`app-tab group flex h-full max-w-[230px] shrink-0 cursor-pointer items-center gap-2 border-r border-neutral-800 px-3 text-xs transition-colors ${isActive
                      ? "active bg-neutral-950 text-white"
                      : "text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-200"
                      }`}
                  >
                    <span className="font-mono text-[10px] text-neutral-500">
                      {idx + 1}.
                    </span>
                    {isSqlTab ? (
                      <Database
                        className="h-3.5 w-3.5 shrink-0 text-sky-400"
                        aria-label="SQL database session"
                      />
                    ) : (
                      <Terminal
                        className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                        aria-label="Terminal session"
                      />
                    )}
                    <span className="truncate font-mono">{tab.title}</span>
                    {paneCount > 1 && (
                      <span className="rounded bg-neutral-800 px-1 py-0.5 text-[10px] text-sky-400">
                        {paneCount}×
                      </span>
                    )}
                    <button
                      type="button"
                      title="Close Tab"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.id);
                      }}
                      className="ml-auto rounded p-0.5 text-neutral-500 hover:bg-neutral-700 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                title="New Connection (Ctrl+Shift+T)"
                onClick={() => openNewConnectionModal()}
                className="flex h-full shrink-0 items-center px-2.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Right-Anchored Toolbar */}
            <div className="flex h-full shrink-0 items-center gap-0.5 border-l border-neutral-800 px-2">
              {activeTab && activePaneLeaves.length > 1 && (
                <button
                  type="button"
                  title="Broadcast input to all panes (Ctrl+Shift+B)"
                  onClick={() => toggleBroadcast(activeTab.id)}
                  className={`rounded p-1.5 transition-colors hover:bg-neutral-800 ${activeTab.broadcastEnabled
                    ? "text-amber-400"
                    : "text-neutral-400 hover:text-white"
                    }`}
                >
                  <Radio className="h-3.5 w-3.5" />
                </button>
              )}
              {activeTab && (
                <>
                  <button
                    type="button"
                    title="Split Right with different connection (Ctrl+Shift+D)"
                    onClick={() =>
                      openSplitModal(activeTab.id, activeTab.activePaneId, "row")
                    }
                    className="rounded p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Split Down with different connection (Ctrl+Shift+E)"
                    onClick={() =>
                      openSplitModal(activeTab.id, activeTab.activePaneId, "column")
                    }
                    className="rounded p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                  >
                    <Rows2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
              <button
                type="button"
                title="New Connection (Ctrl+Shift+T)"
                onClick={() => openNewConnectionModal()}
                className="rounded p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Main Split-Pane Terminal Canvas */}
          <main className="app-workspace-area relative min-h-0 flex-1 overflow-hidden">
            {tabs.length > 0 && (
              <div className={activeFileId || activeNoteId ? "hidden h-full w-full" : "h-full w-full"}>
              {tabs.map((tab) => (
                <div
                  key={tab.id}
                  className={tab.id === activeTabId ? "h-full w-full" : "hidden"}
                >
                  <SplitWorkspace
                    tab={tab}
                    isTabActive={tab.id === activeTabId && !showSettings && !showInfo && !modal}
                    theme={activeTheme}
                    fontSize={settings.fontSize}
                    terminalSettings={settings}
                  />
                </div>
              ))}
              </div>
            )}
            {tabs.length === 0 && !activeFileId && !activeNoteId && (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
                <Terminal className="h-8 w-8 text-sky-500/80" />
                <div>
                  <p className="text-sm font-semibold text-neutral-200">VSXterm Ready</p>
                  <p className="mt-1 text-xs text-neutral-500">
                    Connect with a password or private key, or select a saved host on the left.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openNewConnectionModal()}
                  className="flex items-center gap-2 rounded bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
                >
                  <Plug className="h-4 w-4" />
                  Connect to Server
                </button>
                <p className="text-[11px] text-neutral-600">
                  Ctrl+Shift+T New Tab · Ctrl+Shift+D Split Right · Ctrl+Shift+E Split Down · Ctrl+, Settings
                </p>
              </div>
            )}
            {activeFileId &&
              (() => {
                const activeFile = fileTabs.find((file) => file.id === activeFileId);
                return activeFile ? (
                  <div className="absolute inset-0">
                    <FileEditorWorkspace
                      file={activeFile}
                      onClose={() => closeFileTab(activeFile.id)}
                      onDirtyChange={(dirty) =>
                        setFileDirty((current) =>
                          current[activeFile.id] === dirty
                            ? current
                            : { ...current, [activeFile.id]: dirty }
                        )
                      }
                    />
                  </div>
                ) : null;
              })()}
            {activeNoteId &&
              (() => {
                const activeNote = notes.find((note) => note.id === activeNoteId);
                return activeNote ? (
                  <div className="absolute inset-0">
                    <NoteWorkspace
                      note={activeNote}
                      onUpdate={(patch) => updateNote(activeNote.id, patch)}
                    />
                  </div>
                ) : null;
              })()}
          </main>
        </div>
      </div>

      {/* Bottom Status Bar */}
      <footer className="app-statusbar flex h-6 shrink-0 items-center justify-between border-t border-neutral-800 bg-neutral-900 px-3 text-[11px] text-neutral-400 select-none">
        <div className="flex min-w-0 items-center gap-2.5 truncate">
          {activeLeaf ? (
            <>
              {activeLeaf.config.kind === "sql" ? (
                <Database
                  className="h-3.5 w-3.5 shrink-0 text-sky-400"
                  aria-label="SQL database session"
                />
              ) : (
                <Terminal
                  className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                  aria-label="Terminal session"
                />
              )}
              <span className="font-mono text-neutral-200">{activeLeaf.config.host}</span>
              <span className="text-neutral-600">·</span>
              <span className="truncate font-mono">
                {activeLeaf.config.username}@{activeLeaf.config.host}:{activeLeaf.config.port}
              </span>
              <span className="text-neutral-600">·</span>
              <span>{activeLeaf.config.authType === "key" ? "KEY" : "PWD"}</span>
              <span className="text-neutral-600">·</span>
              <span>{activePaneLeaves.length} pane(s)</span>
            </>
          ) : (
            <span>Ready</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3 font-mono text-[10px] text-neutral-500">
          {isRecordingMacro && <span className="text-rose-400">REC</span>}
          {activeTab?.broadcastEnabled && activePaneLeaves.length > 1 && (
            <span className="text-amber-400">BROADCAST ON</span>
          )}
          <span>VSXterm v2.0.1</span>
          <span>
            {totalSessions} {totalSessions === 1 ? "session" : "sessions"}
          </span>
        </div>
      </footer>

      {modal && (
        <ConnectModal
          mode={modal.mode}
          initial={modal.initial}
          initialSaved={modal.initialSaved}
          currentPaneConfig={currentPaneConfig}
          savedSessions={sessions}
          onSavedSecretChanged={handleSavedSecretChanged}
          onClose={() => setModal(null)}
          onSubmit={handleModalSubmit}
        />
      )}

      {sqlModal !== false && (
        <SqlConnectionModal
          initial={sqlModal}
          onClose={() => setSqlModal(false)}
          onSave={saveSqlConnection}
          onConnect={(connection, password) => {
            setSqlModal(false);
            void connectSqlConnection(connection, password);
          }}
        />
      )}

      {confirmDeleteSsh && (
        <ConfirmDeleteModal
          title="Delete SSH session"
          description={`Delete "${confirmDeleteSsh.name}"? This will also remove its saved password and passphrase.`}
          onCancel={() => setConfirmDeleteSsh(null)}
          onConfirm={() => {
            try {
              localStorage.removeItem(`vsxterm.savedPaths.sftp.${confirmDeleteSsh.id}`);
              localStorage.removeItem(`vsxterm.savedPaths.sftpUpload.${confirmDeleteSsh.id}`);
              localStorage.removeItem(`vsxterm.sftpLastPath.${confirmDeleteSsh.id}`);
            } catch {
              // Ignore storage errors
            }
            removeSession(confirmDeleteSsh.id);
            setConfirmDeleteSsh(null);
          }}
        />
      )}

      {showSettings && (
        <SettingsModal
          initialSection={settingsSection}
          onClose={() => setShowSettings(false)}
        />
      )}
      {showSettings && (
        <SettingsModal
          initialSection={settingsSection}
          onClose={() => setShowSettings(false)}
        />
      )}
      {showInfo && <AboutModal onClose={() => setShowInfo(false)} />}
      <HostKeyModal />
    </div>
  );
}