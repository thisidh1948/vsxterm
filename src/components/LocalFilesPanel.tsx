import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  File,
  Folder,
  FolderOpen,
  FolderPlus,
  Home,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Upload,
  X,
} from "lucide-react";
import { useTerminalCwdStore } from "../store/useTerminalCwdStore";
import { SavedPathControl } from "./SavedPathControl";

interface LocalEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  modified_ms: number | null;
  readonly: boolean;
}

interface LocalDirListing {
  current_path: string;
  parent_path: string | null;
  entries: LocalEntry[];
  used_fallback: boolean;
  fallback_reason: string | null;
}

interface UploadResult {
  local_path: string;
  remote_path: string;
  file_name: string;
  bytes_uploaded: number;
}

const LOCAL_LAST_PATH_KEY = "vsxterm.localFiles.lastPath.v1";

interface Props {
  defaultPath: string;
  activeSessionId: string | null;
  savedSessionKey: string | null;
  activeHostLabel: string | null;
  onOpenSettings: () => void;
  onOpenFile: (file: { title: string; kind: "local"; path: string }) => void;
}

function localPathBreadcrumbs(path: string): Array<{ label: string; path: string }> {
  const clean = path.trim();
  if (!clean) return [];

  if (/^[A-Za-z]:[\\/]/.test(clean)) {
    const drive = clean.slice(0, 2);
    const rest = clean.slice(3).split(/[\\/]+/).filter(Boolean);
    const items = [{ label: `${drive}\\`, path: `${drive}\\` }];
    let prefix = `${drive}\\`;
    rest.forEach((part) => {
      prefix = `${prefix}${part}\\`;
      items.push({ label: part, path: prefix.replace(/\\+$/, "") });
    });
    return items;
  }

  const separator = clean.includes("\\") ? "\\" : "/";
  const absolute = clean.startsWith("/") || clean.startsWith("\\");
  const parts = clean.split(/[\\/]+/).filter(Boolean);
  const items: Array<{ label: string; path: string }> = absolute
    ? [{ label: separator, path: separator }]
    : [];
  let prefix = absolute ? separator : "";
  parts.forEach((part, index) => {
    prefix = absolute
      ? `${prefix}${part}${separator}`
      : `${prefix}${index > 0 ? separator : ""}${part}`;
    items.push({
      label: part,
      path: absolute ? prefix.replace(/[\\/]+$/, "") : prefix,
    });
  });
  return items;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val < 10 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
}

function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text: string): boolean {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.left = "0";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function LocalFilesPanel({
  defaultPath,
  activeSessionId,
  savedSessionKey,
  activeHostLabel,
  onOpenSettings,
  onOpenFile,
}: Props) {
  const detectedCwd = useTerminalCwdStore((s) =>
    activeSessionId ? s.bySession[activeSessionId] ?? null : null
  );

  const [currentPath, setCurrentPath] = useState("");
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [entries, setEntries] = useState<LocalEntry[]>([]);
  const [drives, setDrives] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [backHistory, setBackHistory] = useState<string[]>([]);
  const [forwardHistory, setForwardHistory] = useState<string[]>([]);
  const [typeAheadQuery, setTypeAheadQuery] = useState("");
  const [editingAddress, setEditingAddress] = useState(false);
  const typeAheadTimerRef = useRef<number | null>(null);
  const browserRef = useRef<HTMLDivElement>(null);

  // Upload state
  const [manualRemoteDir, setManualRemoteDir] = useState<string | null>(null);
  const [uploadingPath, setUploadingPath] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setManualRemoteDir(null);
  }, [activeSessionId]);

  useEffect(() => {
    invoke<string[]>("local_list_drives")
      .then((list) => setDrives(list))
      .catch(() => {});

    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const loadDir = useCallback(
    async (target: string | null, fallbackToDefault: boolean) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setError(null);

      try {
        const res = await invoke<LocalDirListing>("local_list_dir", {
          path: target && target.trim() ? target.trim() : null,
          fallbackToDefault,
        });
        if (seq !== requestSeqRef.current) return;
        setCurrentPath(res.current_path);
        setParentPath(res.parent_path);
        setPathInput(res.current_path);
        setEntries(res.entries);
        setFallbackNotice(res.used_fallback ? res.fallback_reason : null);
        setSelectedPath(null);
        try {
          localStorage.setItem(LOCAL_LAST_PATH_KEY, res.current_path);
        } catch {
          // Ignore storage errors
        }
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(String(err));
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    []
  );

  const navigateDirectory = useCallback((target: string) => {
    if (!target) return;
    setBackHistory((history) => [...history, currentPath].slice(-20));
    setForwardHistory([]);
    setSelectedPath(null);
    void loadDir(target, false);
  }, [currentPath, loadDir]);

  const goBack = useCallback(() => {
    if (backHistory.length === 0) return;
    const target = backHistory[backHistory.length - 1];
    setBackHistory((history) => history.slice(0, -1).slice(-20));
    setForwardHistory((history) => [currentPath, ...history].slice(0, 20));
    setSelectedPath(null);
    void loadDir(target, false);
  }, [backHistory, currentPath, loadDir]);

  const goForward = useCallback(() => {
    if (forwardHistory.length === 0) return;
    const target = forwardHistory[0];
    setForwardHistory((history) => history.slice(1).slice(0, 20));
    setBackHistory((history) => [...history, currentPath].slice(-20));
    setSelectedPath(null);
    void loadDir(target, false);
  }, [forwardHistory, currentPath, loadDir]);

  useEffect(() => {
    let lastPath: string | null = null;
    try {
      lastPath = localStorage.getItem(LOCAL_LAST_PATH_KEY);
    } catch {
      lastPath = null;
    }
    loadDir(lastPath?.trim() || defaultPath.trim() || null, true);
    setBackHistory([]);
    setForwardHistory([]);
  }, [defaultPath, loadDir]);

  const filteredEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, filter]);

  const activeDrive = useMemo(() => {
    const match = currentPath.match(/^[a-zA-Z]:\\/);
    return match ? match[0].toUpperCase() : null;
  }, [currentPath]);

  const hasActiveTerminal = Boolean(activeSessionId);
  const autoRemoteDir = detectedCwd?.path ?? "~";
  const effectiveRemoteDir = manualRemoteDir !== null ? manualRemoteDir : autoRemoteDir;

  const handleOpenExplorer = (targetPath: string | null, revealFile = false) => {
    setError(null);
    invoke("local_open_in_explorer", {
      path: targetPath,
      revealFile,
    }).catch((err) => setError(String(err)));
  };

  const handleOpenWithDefaultApp = (filePath: string) => {
    setError(null);
    invoke("local_open_file", { path: filePath }).catch((err) =>
      setError(String(err))
    );
  };

  const handleCopyPath = (targetPath: string) => {
    copyText(targetPath).then((ok) => {
      if (!ok) return;
      setCopiedPath(targetPath);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedPath((prev) => (prev === targetPath ? null : prev));
        copyTimerRef.current = null;
      }, 1100);
    });
  };

  const handleUploadFile = async (entry: LocalEntry) => {
    if (!activeSessionId || entry.is_dir || uploadingPath) return;
    setError(null);
    setUploadNotice(null);
    setUploadingPath(entry.path);

    try {
      const target = effectiveRemoteDir.trim() || "~";
      const res = await invoke<UploadResult>("local_upload_to_remote", {
        sessionId: activeSessionId,
        localPath: entry.path,
        remoteDir: target,
      });
      setUploadNotice(
        `Uploaded ${res.file_name} (${formatBytes(res.bytes_uploaded)}) → ${res.remote_path}`
      );
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      noticeTimerRef.current = window.setTimeout(() => {
        setUploadNotice(null);
        noticeTimerRef.current = null;
      }, 4000);
    } catch (err) {
      setError(String(err));
    } finally {
      setUploadingPath(null);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPath || !newFolderName.trim()) return;
    setError(null);
    try {
      await invoke("local_create_folder", {
        parent: currentPath,
        name: newFolderName.trim(),
      });
      setCreatingFolder(false);
      setNewFolderName("");
      await loadDir(currentPath, false);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div
      ref={browserRef}
      tabIndex={-1}
      onAuxClick={(e) => {
        if (e.button === 3) {
          e.preventDefault();
          goBack();
        } else if (e.button === 4) {
          e.preventDefault();
          goForward();
        }
      }}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
          return;
        }
        if (e.key === "Backspace") {
          e.preventDefault();
          goBack();
          return;
        }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          if (filteredEntries.length === 0) return;
          const currentIndex = selectedPath
            ? filteredEntries.findIndex((entry) => entry.path === selectedPath)
            : -1;
          const nextIndex = e.key === "ArrowDown"
            ? Math.min(filteredEntries.length - 1, currentIndex + 1)
            : Math.max(0, currentIndex <= 0 ? 0 : currentIndex - 1);
          setSelectedPath(filteredEntries[nextIndex].path);
          return;
        }
        if (e.key === "Enter" && selectedPath) {
          e.preventDefault();
          const entry = filteredEntries.find((item) => item.path === selectedPath);
          if (!entry) return;
          if (entry.is_dir) navigateDirectory(entry.path);
          else onOpenFile({ title: entry.name, kind: "local", path: entry.path });
          return;
        }
        if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
        const query = `${typeAheadQuery}${e.key}`.toLowerCase();
        setTypeAheadQuery(query);
        if (typeAheadTimerRef.current !== null) window.clearTimeout(typeAheadTimerRef.current);
        typeAheadTimerRef.current = window.setTimeout(() => {
          setTypeAheadQuery("");
          typeAheadTimerRef.current = null;
        }, 700);
        const match = filteredEntries.find((entry) =>
          entry.name.toLowerCase().startsWith(query)
        );
        if (match) setSelectedPath(match.path);
      }}
      className="flex min-h-0 flex-1 flex-col p-2 text-xs select-none"
    >
      {/* Toolbar */}
      <div className="mb-1.5 flex shrink-0 items-center justify-between gap-1">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="Back"
            disabled={backHistory.length === 0}
            onClick={goBack}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white disabled:opacity-35"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Forward"
            disabled={forwardHistory.length === 0}
            onClick={goForward}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white disabled:opacity-35"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!parentPath}
            title="Parent folder"
            onClick={() => parentPath && navigateDirectory(parentPath)}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white disabled:opacity-35"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title={
              defaultPath.trim()
                ? `Open configured folder: ${defaultPath}`
                : "Open default user folder"
            }
            onClick={() => navigateDirectory(defaultPath.trim())}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            <Home className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Refresh"
            onClick={() => loadDir(currentPath || defaultPath || null, false)}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            title="New folder"
            disabled={!currentPath}
            onClick={() => {
              setCreatingFolder((v) => !v);
              setNewFolderName("");
            }}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white disabled:opacity-35"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Configure default folder in Settings"
            onClick={onOpenSettings}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          title="Open current folder in Windows File Explorer"
          onClick={() => handleOpenExplorer(currentPath || defaultPath || null, false)}
          className="flex shrink-0 items-center gap-1 rounded bg-sky-600/90 px-2 py-1 text-[10px] font-medium text-white hover:bg-sky-500"
        >
          <ExternalLink className="h-3 w-3" />
          Explorer
        </button>
      </div>

      {/* Upload destination synced to active terminal */}
      <div className="mb-1.5 flex shrink-0 flex-col gap-1 rounded border border-neutral-800 bg-neutral-950/80 px-2 py-1.5">
        <div className="flex items-center justify-between gap-1 text-[10px]">
          <span className="truncate text-neutral-400">
            Upload to:{" "}
            <span className={hasActiveTerminal ? "font-mono text-sky-400" : "text-neutral-500"}>
              {hasActiveTerminal ? activeHostLabel : "No active terminal"}
            </span>
          </span>
          {hasActiveTerminal && (
            <span className="shrink-0 rounded bg-neutral-800 px-1 py-0.5 text-[9px] text-neutral-400">
              {manualRemoteDir !== null
                ? "manual"
                : detectedCwd
                ? detectedCwd.source
                : "home"}
            </span>
          )}
        </div>
        {hasActiveTerminal && (
          <div className="flex items-center gap-1">
            <input
              className="min-w-0 flex-1 rounded border border-neutral-800 bg-neutral-900 px-1.5 py-0.5 font-mono text-[10px] text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-sky-500"
              placeholder="~ (remote home/cwd)"
              value={effectiveRemoteDir}
              onChange={(e) => setManualRemoteDir(e.target.value)}
              title="Remote directory for file uploads (auto-tracks terminal cd)"
            />
            <SavedPathControl
              storageKey={`vsxterm.savedPaths.sftpUpload.${savedSessionKey || activeSessionId}`}
              currentPath={effectiveRemoteDir}
              onNavigate={(path) => setManualRemoteDir(path)}
            />
            {manualRemoteDir !== null && (
              <button
                type="button"
                title="Reset to auto-detected terminal directory"
                onClick={() => setManualRemoteDir(null)}
                className="shrink-0 rounded p-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Drive quick-switch buttons */}
      {drives.length > 1 && (
        <div className="mb-1.5 flex shrink-0 flex-wrap gap-1">
          {drives.map((drive) => {
            const active = activeDrive === drive.toUpperCase();
            return (
              <button
                key={drive}
                type="button"
                onClick={() => navigateDirectory(drive)}
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                  active
                    ? "border-sky-500/70 bg-sky-500/15 text-sky-300"
                    : "border-neutral-800 bg-neutral-950 text-neutral-400 hover:border-neutral-700 hover:text-neutral-200"
                }`}
              >
                {drive}
              </button>
            );
          })}
        </div>
      )}

      {/* Address Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          navigateDirectory(pathInput);
          setEditingAddress(false);
        }}
        className="mb-1.5 flex shrink-0 gap-1"
      >
        {editingAddress ? (
          <input
            autoFocus
            className="min-w-0 flex-1 rounded border border-neutral-800 bg-neutral-950 px-2 py-1 font-mono text-[10px] text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-sky-500"
            placeholder="C:\path\to\folder"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            title={currentPath}
            onBlur={() => setEditingAddress(false)}
          />
        ) : (
          <div
            title="Double-click to edit path"
            onDoubleClick={() => setEditingAddress(true)}
            className="flex min-w-0 flex-1 items-center overflow-x-auto rounded border border-neutral-800 bg-neutral-950 px-1 py-1"
          >
            {localPathBreadcrumbs(currentPath).map((item, index) => (
              <span key={`${item.path}-${index}`} className="flex shrink-0 items-center">
                {index > 0 && <span className="px-0.5 text-neutral-600">/</span>}
                <button
                  type="button"
                  title={`Open ${item.path}`}
                  onClick={(event) => {
                    event.preventDefault();
                    navigateDirectory(item.path);
                  }}
                  className="max-w-32 truncate rounded px-1 py-0.5 font-mono text-[10px] text-sky-400 hover:bg-neutral-800 hover:text-sky-300"
                >
                  {item.label}
                </button>
              </span>
            ))}
          </div>
        )}
        <SavedPathControl
          storageKey="vsxterm.savedPaths.local.v1"
          currentPath={currentPath}
          onNavigate={(path) => navigateDirectory(path)}
        />
      </form>

      {/* Filter */}
      <div className="relative mb-1.5 shrink-0">
        <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-neutral-500" />
        <input
          className="w-full rounded border border-neutral-800 bg-neutral-950 py-1 pr-2 pl-6.5 text-[11px] text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-sky-500"
          placeholder="Filter files & folders"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      {/* Inline New Folder Form */}
      {creatingFolder && (
        <form
          onSubmit={handleCreateFolder}
          className="mb-1.5 flex shrink-0 items-center gap-1 rounded border border-sky-500/50 bg-neutral-950 p-1.5"
        >
          <input
            autoFocus
            className="min-w-0 flex-1 rounded border border-neutral-800 bg-neutral-900 px-2 py-0.5 text-[11px] text-neutral-100 outline-none focus:border-sky-500"
            placeholder="New folder name"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
          />
          <button
            type="submit"
            className="rounded bg-sky-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-sky-500"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setCreatingFolder(false)}
            className="rounded p-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </form>
      )}

      {/* Fallback Warning */}
      {fallbackNotice && (
        <div className="mb-1.5 flex shrink-0 items-start justify-between gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[10px] text-amber-200">
          <div className="flex min-w-0 items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
            <span className="min-w-0 break-words">
              {fallbackNotice}. Showing fallback folder instead.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFallbackNotice(null)}
            className="shrink-0 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Upload Success Notice */}
      {uploadNotice && (
        <div className="mb-1.5 flex shrink-0 items-start justify-between gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1.5 text-[10px] text-emerald-200">
          <span className="min-w-0 break-all">{uploadNotice}</span>
          <button
            type="button"
            onClick={() => setUploadNotice(null)}
            className="shrink-0 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="mb-1.5 flex shrink-0 items-start justify-between gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-300">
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

      {/* Directory Listing */}
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        {filteredEntries.map((entry) => {
          const isSelected = selectedPath === entry.path;
          const isCopied = copiedPath === entry.path;
          const isUploadingThis = uploadingPath === entry.path;

          return (
            <div
              key={entry.path}
              onClick={() => setSelectedPath(entry.path)}
              onDoubleClick={() => {
                if (entry.is_dir) {
                  navigateDirectory(entry.path);
                } else {
                  onOpenFile({
                    title: entry.name,
                    kind: "local",
                    path: entry.path,
                  });
                }
              }}
              title={
                entry.is_dir
                  ? `${entry.path} (double-click to open)`
                  : `${entry.path} (double-click to edit in VSXterm)`
              }
              className={`group flex cursor-pointer items-center justify-between gap-1.5 rounded border px-1.5 py-1 transition-colors ${
                isSelected
                  ? "border-sky-500/50 bg-neutral-800/80 text-white"
                  : "border-transparent text-neutral-300 hover:border-neutral-800 hover:bg-neutral-800/50"
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {entry.is_dir ? (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                ) : (
                  <File className="h-3.5 w-3.5 shrink-0 text-neutral-500" />
                )}
                <span className="truncate text-[11px]">{entry.name}</span>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {!entry.is_dir && !isUploadingThis && (
                  <span className="font-mono text-[9px] text-neutral-500 group-hover:hidden">
                    {formatBytes(entry.size)}
                  </span>
                )}
                {isUploadingThis && (
                  <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
                )}
                {!isUploadingThis && (
                  <div className="hidden items-center gap-0.5 group-hover:flex">
                    {!entry.is_dir && (
                      <button
                        type="button"
                        disabled={!hasActiveTerminal || Boolean(uploadingPath)}
                        title={
                          hasActiveTerminal
                            ? `Upload to ${effectiveRemoteDir.trim() || "~"}`
                            : "Connect to a terminal to upload"
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUploadFile(entry);
                        }}
                        className="rounded p-0.5 text-sky-400 hover:bg-sky-600/20 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Upload className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      title="Copy full path"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCopyPath(entry.path);
                      }}
                      className="rounded p-0.5 text-neutral-400 hover:bg-neutral-700 hover:text-white"
                    >
                      {isCopied ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                    {!entry.is_dir && (
                      <button
                        type="button"
                        title="Open with default app"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenWithDefaultApp(entry.path);
                        }}
                        className="rounded p-0.5 text-neutral-400 hover:bg-neutral-700 hover:text-sky-400"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      title={
                        entry.is_dir
                          ? "Open folder in File Explorer"
                          : "Show in File Explorer"
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenExplorer(entry.path, !entry.is_dir);
                      }}
                      className="rounded p-0.5 text-neutral-400 hover:bg-neutral-700 hover:text-white"
                    >
                      <FolderOpen className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {!loading && filteredEntries.length === 0 && (
          <div className="px-2 py-6 text-center text-[11px] text-neutral-500">
            {filter.trim() ? "No matching items." : "This folder is empty."}
          </div>
        )}
      </div>

      {/* Footer item count */}
      <div className="mt-1 flex shrink-0 items-center justify-between border-t border-neutral-800/80 pt-1 text-[10px] text-neutral-500">
        <span>
          {filteredEntries.length} item{filteredEntries.length === 1 ? "" : "s"}
        </span>
        <span className="truncate pl-2 font-mono" title={currentPath}>
          {defaultPath.trim() ? "custom" : "default"}
        </span>
      </div>
    </div>
  );
}