import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
    ArrowLeft,
    ArrowRight,
    ArrowUp,
    Check,
    Download,
    ExternalLink,
    File,
    Folder,
    FolderPlus,
    Home,
    Pencil,
    RefreshCw,
    Search,
    Trash2,
    Upload,
    X,
} from "lucide-react";
import { SavedPathControl } from "./SavedPathControl";

interface RemoteEntry {
    name: string;
    is_dir: boolean;
    is_symlink: boolean;
    size: number;
}

interface TransferProgress {
    transfer_id: string;
    done: number;
    total: number;
}

interface ActiveTransfer {
    id: string;
    label: string;
    direction: "up" | "down";
    done: number;
    total: number;
}

interface Props {
    sessionId: string | null;
    savedSessionKey: string | null;
    hostLabel: string | null;
    unavailableReason?: string | null;
    onOpenFile: (file: { title: string; kind: "remote"; path: string; sessionId: string }) => void;
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let value = bytes / 1024;
    let i = 0;
    while (value >= 1024 && i < units.length - 1) {
        value /= 1024;
        i++;
    }
    return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

function joinRemote(base: string, name: string): string {
    const clean = base.replace(/\/+$/, "");
    return clean === "" ? `/${name}` : `${clean}/${name}`;
}

function parentOf(path: string): string {
    const clean = path.replace(/\/+$/, "");
    if (!clean || clean === "/") return "/";
    const idx = clean.lastIndexOf("/");
    return idx <= 0 ? "/" : clean.slice(0, idx);
}

function remotePathBreadcrumbs(path: string): Array<{ label: string; path: string }> {
    const clean = path.trim().replace(/\/+/g, "/");
    if (!clean || clean === ".") return [];

    const absolute = clean.startsWith("/");
    const parts = clean.split("/").filter(Boolean);
    if (parts.length === 0) return [{ label: "/", path: "/" }];

    const items = absolute ? [{ label: "/", path: "/" }] : [];
    let prefix = absolute ? "" : "";
    parts.forEach((part, index) => {
        prefix = absolute
            ? `${prefix}/${part}`
            : `${prefix}${index === 0 ? "" : "/"}${part}`;
        items.push({ label: part, path: absolute ? prefix : prefix });
    });
    return items;
}

function isSafeDownloadName(name: string): boolean {
    if (!name || name === "." || name === "..") return false;
    if (name.includes("/") || name.includes("\\") || name.includes("\0")) return false;
    if (/^[A-Za-z]:/.test(name)) return false;
    return true;
}

export function SftpBrowser({ sessionId, savedSessionKey, hostLabel, unavailableReason, onOpenFile }: Props) {
    const [cwd, setCwd] = useState(".");
    const [pathInput, setPathInput] = useState(".");
    const [entries, setEntries] = useState<RemoteEntry[]>([]);
    const [filter, setFilter] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [transfer, setTransfer] = useState<ActiveTransfer | null>(null);

    const [creatingFolder, setCreatingFolder] = useState(false);
    const [newFolderName, setNewFolderName] = useState("");
    const [renamingName, setRenamingName] = useState<string | null>(null);
    const [renameValue, setRenameValue] = useState("");
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
    const [backHistory, setBackHistory] = useState<string[]>([]);
    const [forwardHistory, setForwardHistory] = useState<string[]>([]);
    const [selectedName, setSelectedName] = useState<string | null>(null);
    const [editingAddress, setEditingAddress] = useState(false);
    const typeAheadRef = useRef("");
    const typeAheadTimerRef = useRef<number | null>(null);
    const browserRef = useRef<HTMLDivElement>(null);

    const activeSessionRef = useRef(sessionId);
    activeSessionRef.current = sessionId;

    const loadDirectory = useCallback(async (sid: string, targetPath: string, resolve = false) => {
        setLoading(true);
        setError(null);
        setConfirmDelete(null);
        try {
            const resolved = resolve
                ? await invoke<string>("sftp_canonicalize", { sessionId: sid, path: targetPath })
                : targetPath;
            if (activeSessionRef.current !== sid) return;

            const list = await invoke<RemoteEntry[]>("sftp_list_dir", {
                sessionId: sid,
                path: resolved,
            });
            if (activeSessionRef.current !== sid) return;

            setCwd(resolved);
            setPathInput(resolved);
            setEntries(list);

            const persistenceKey = savedSessionKey || sid;
            if (persistenceKey) {
                try {
                    localStorage.setItem(
                        `vsxterm.sftpLastPath.${persistenceKey}`,
                        resolved
                    );
                } catch {
                    // Ignore storage errors
                }
            }
        } catch (err) {
            if (activeSessionRef.current === sid) {
                setError(String(err));
            }
        } finally {
            if (activeSessionRef.current === sid) {
                setLoading(false);
            }
        }
    }, [savedSessionKey]);

    const navigateDirectory = useCallback((targetPath: string, resolve = false) => {
        if (!sessionId) return;
        setBackHistory((history) => [...history, cwd].slice(-20));
        setForwardHistory([]);
        setSelectedName(null);
        void loadDirectory(sessionId, targetPath, resolve);
    }, [sessionId, cwd, loadDirectory]);

    const goBack = useCallback(() => {
        if (!sessionId || backHistory.length === 0) return;
        const target = backHistory[backHistory.length - 1];
        setBackHistory((history) => history.slice(0, -1).slice(-20));
        setForwardHistory((history) => [cwd, ...history].slice(0, 20));
        setSelectedName(null);
        void loadDirectory(sessionId, target);
    }, [sessionId, backHistory, cwd, loadDirectory]);

    const goForward = useCallback(() => {
        if (!sessionId || forwardHistory.length === 0) return;
        const target = forwardHistory[0];
        setForwardHistory((history) => history.slice(1).slice(0, 20));
        setBackHistory((history) => [...history, cwd].slice(-20));
        setSelectedName(null);
        void loadDirectory(sessionId, target);
    }, [sessionId, forwardHistory, cwd, loadDirectory]);

    useEffect(() => {
        setEntries([]);
        setFilter("");
        setError(unavailableReason ?? null);
        setCreatingFolder(false);
        setRenamingName(null);
        setConfirmDelete(null);
        setBackHistory([]);
        setForwardHistory([]);
        setSelectedName(null);

        if (unavailableReason) {
            setCwd(".");
            setPathInput(".");
            setLoading(false);
            return;
        }

        if (!sessionId) {
            setCwd(".");
            setPathInput(".");
            return;
        }

        let lastPath = ".";
        const persistenceKey = savedSessionKey || sessionId;
        if (persistenceKey) {
            try {
                lastPath = localStorage.getItem(
                    `vsxterm.sftpLastPath.${persistenceKey}`
                ) || ".";
            } catch {
                lastPath = ".";
            }
        }
        loadDirectory(sessionId, lastPath, true);
    }, [sessionId, savedSessionKey, unavailableReason, loadDirectory]);

    const filteredEntries = useMemo(() => {
        const q = filter.trim().toLowerCase();
        if (!q) return entries;
        return entries.filter((e) => e.name.toLowerCase().includes(q));
    }, [entries, filter]);

    const handleUpload = async () => {
        if (!sessionId) return;
        setError(null);
        try {
            const selected = await open({
                multiple: true,
                directory: false,
                title: "Select file(s) to upload",
            });
            if (!selected) return;
            const files = Array.isArray(selected) ? selected : [selected];

            for (const localPath of files) {
                const label = localPath.split(/[\\/]/).pop() ?? localPath;
                const transferId = crypto.randomUUID();
                setTransfer({ id: transferId, label, direction: "up", done: 0, total: 0 });

                const onProgress = new Channel<TransferProgress>();
                onProgress.onmessage = (p) => {
                    setTransfer((prev) =>
                        prev && prev.id === p.transfer_id
                            ? { ...prev, done: p.done, total: p.total }
                            : prev
                    );
                };

                await invoke("sftp_upload", {
                    sessionId,
                    localPath,
                    remoteDir: cwd,
                    transferId,
                    onProgress,
                });
            }

            setTransfer(null);
            await loadDirectory(sessionId, cwd);
        } catch (err) {
            setTransfer(null);
            setError(String(err));
        }
    };

    const handleOpenNative = async (entry: RemoteEntry) => {
        if (!sessionId || entry.is_dir) return;
        setError(null);
        if (!isSafeDownloadName(entry.name)) {
            setError(`Refusing to open unsafe filename: ${entry.name}`);
            return;
        }
        try {
            await invoke("sftp_open_native", {
                sessionId,
                remotePath: joinRemote(cwd, entry.name),
            });
        } catch (err) {
            setError(String(err));
        }
    };

    const handleDownload = async (entry: RemoteEntry) => {
        if (!sessionId || entry.is_dir) return;
        setError(null);
        if (!isSafeDownloadName(entry.name)) {
            setError(`Refusing to download unsafe filename: ${entry.name}`);
            return;
        }
        try {
            const destPath = await save({
                title: `Download ${entry.name}`,
                defaultPath: entry.name,
            });
            if (!destPath) return;

            const transferId = crypto.randomUUID();
            setTransfer({
                id: transferId,
                label: entry.name,
                direction: "down",
                done: 0,
                total: entry.size,
            });

            const onProgress = new Channel<TransferProgress>();
            onProgress.onmessage = (p) => {
                setTransfer((prev) =>
                    prev && prev.id === p.transfer_id
                        ? { ...prev, done: p.done, total: p.total }
                        : prev
                );
            };

            await invoke("sftp_download", {
                sessionId,
                remotePath: joinRemote(cwd, entry.name),
                localPath: destPath,
                transferId,
                onProgress,
            });

            setTransfer(null);
        } catch (err) {
            setTransfer(null);
            setError(String(err));
        }
    };

    const handleCreateFolder = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!sessionId || !newFolderName.trim()) return;
        setError(null);
        try {
            await invoke("sftp_mkdir", {
                sessionId,
                parentDir: cwd,
                name: newFolderName.trim(),
            });
            setNewFolderName("");
            setCreatingFolder(false);
            await loadDirectory(sessionId, cwd);
        } catch (err) {
            setError(String(err));
        }
    };

    const handleRenameSubmit = async (e: React.FormEvent, oldName: string) => {
        e.preventDefault();
        if (!sessionId || !renameValue.trim()) return;
        setError(null);
        try {
            await invoke("sftp_rename", {
                sessionId,
                oldPath: joinRemote(cwd, oldName),
                parentDir: cwd,
                newName: renameValue.trim(),
            });
            setRenamingName(null);
            setRenameValue("");
            await loadDirectory(sessionId, cwd);
        } catch (err) {
            setError(String(err));
        }
    };

    const handleDelete = async (entry: RemoteEntry) => {
        if (!sessionId) return;
        setError(null);
        try {
            await invoke("sftp_delete", {
                sessionId,
                path: joinRemote(cwd, entry.name),
                isDir: entry.is_dir,
            });
            setConfirmDelete(null);
            await loadDirectory(sessionId, cwd);
        } catch (err) {
            setError(String(err));
        }
    };

    if (!sessionId) {
        return (
            <div className="flex flex-1 flex-col items-center justify-center p-4 text-center text-xs text-neutral-500">
                <Folder className="mb-2 h-6 w-6 text-neutral-600" />
                <p className="font-medium text-neutral-300">No active session</p>
                <p className="mt-1 text-[11px]">
                    Connect to an SSH server to browse and transfer files for the active split pane.
                </p>
            </div>
        );
    }

    const pct =
        transfer && transfer.total > 0
            ? Math.min(100, Math.round((transfer.done / transfer.total) * 100))
            : 0;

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
                    const currentIndex = selectedName
                        ? filteredEntries.findIndex((entry) => entry.name === selectedName)
                        : -1;
                    const nextIndex = e.key === "ArrowDown"
                        ? Math.min(filteredEntries.length - 1, currentIndex + 1)
                        : Math.max(0, currentIndex <= 0 ? 0 : currentIndex - 1);
                    setSelectedName(filteredEntries[nextIndex].name);
                    return;
                }
                if (e.key === "Enter" && selectedName) {
                    e.preventDefault();
                    const entry = filteredEntries.find((item) => item.name === selectedName);
                    if (!entry) return;
                    if (entry.is_dir) navigateDirectory(joinRemote(cwd, entry.name));
                    else if (sessionId) onOpenFile({
                        title: entry.name,
                        kind: "remote",
                        path: joinRemote(cwd, entry.name),
                        sessionId,
                    });
                    return;
                }
                if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
                typeAheadRef.current = `${typeAheadRef.current}${e.key}`.toLowerCase();
                if (typeAheadTimerRef.current !== null) window.clearTimeout(typeAheadTimerRef.current);
                typeAheadTimerRef.current = window.setTimeout(() => {
                    typeAheadRef.current = "";
                    typeAheadTimerRef.current = null;
                }, 700);
                const match = filteredEntries.find((entry) =>
                    entry.name.toLowerCase().startsWith(typeAheadRef.current)
                );
                if (match) setSelectedName(match.name);
            }}
            className="flex min-h-0 flex-1 flex-col p-2 text-xs select-none"
        >
            {/* Synced host header + toolbar */}
            <div className="mb-2 flex items-center justify-between gap-1 px-0.5">
                <span className="truncate font-mono text-[10px] text-sky-400" title={hostLabel ?? ""}>
                    {hostLabel}
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                    <button
                        title="Back"
                        disabled={backHistory.length === 0}
                        onClick={goBack}
                        className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white disabled:opacity-35"
                    >
                        <ArrowLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                        title="Forward"
                        disabled={forwardHistory.length === 0}
                        onClick={goForward}
                        className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white disabled:opacity-35"
                    >
                        <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                        title="Home directory"
                        onClick={() => navigateDirectory(".", true)}
                        className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                    >
                        <Home className="h-3.5 w-3.5" />
                    </button>
                    <button
                        title="Parent directory"
                        onClick={() => navigateDirectory(parentOf(cwd))}
                        className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                    >
                        <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                        title="New folder"
                        onClick={() => {
                            setCreatingFolder((v) => !v);
                            setNewFolderName("");
                        }}
                        className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-sky-400"
                    >
                        <FolderPlus className="h-3.5 w-3.5" />
                    </button>
                    <button
                        title="Upload file(s)"
                        onClick={handleUpload}
                        className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-sky-400"
                    >
                        <Upload className="h-3.5 w-3.5" />
                    </button>
                    <button
                        title="Refresh"
                        onClick={() => loadDirectory(sessionId, cwd)}
                        className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                    >
                        <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                    </button>
                </div>
            </div>

            {/* Editable remote path */}
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    if (pathInput.trim()) navigateDirectory(pathInput.trim(), true);
                    setEditingAddress(false);
                }}
                className="mb-1.5 flex gap-1"
            >
                {editingAddress ? (
                    <input
                        autoFocus
                        className="min-w-0 flex-1 rounded border border-neutral-800 bg-neutral-950 px-2 py-1 font-mono text-[11px] text-neutral-200 outline-none focus:border-sky-500"
                        value={pathInput}
                        onChange={(e) => setPathInput(e.target.value)}
                        placeholder="/"
                        onBlur={() => setEditingAddress(false)}
                    />
                ) : (
                    <div
                        title="Double-click to edit path"
                        onDoubleClick={() => setEditingAddress(true)}
                        className="flex min-w-0 flex-1 items-center overflow-x-auto rounded border border-neutral-800 bg-neutral-950 px-1 py-1"
                    >
                        {cwd === "." ? (
                            <span className="px-1 font-mono text-[11px] text-neutral-400">.</span>
                        ) : remotePathBreadcrumbs(cwd).map((item, index) => (
                            <span key={`${item.path}-${index}`} className="flex shrink-0 items-center">
                                {index > 0 && <span className="px-0.5 text-neutral-600">/</span>}
                                <button
                                    type="button"
                                    title={`Open ${item.path}`}
                                    onClick={(event) => {
                                        event.preventDefault();
                                        navigateDirectory(item.path, true);
                                    }}
                                    className="max-w-32 truncate rounded px-1 py-0.5 font-mono text-[11px] text-sky-400 hover:bg-neutral-800 hover:text-sky-300"
                                >
                                    {item.label}
                                </button>
                            </span>
                        ))}
                    </div>
                )}
                <SavedPathControl
                    storageKey={`vsxterm.savedPaths.sftp.${savedSessionKey || sessionId}`}
                    currentPath={cwd}
                    onNavigate={(path) => navigateDirectory(path, true)}
                />
            </form>

            {/* Filter input */}
            <div className="relative mb-2">
                <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-neutral-500" />
                <input
                    className="w-full rounded border border-neutral-800 bg-neutral-950 py-1 pr-2 pl-6.5 text-[11px] text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-sky-500"
                    placeholder="Filter files"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                />
            </div>

            {/* Inline New Folder input */}
            {creatingFolder && (
                <form onSubmit={handleCreateFolder} className="mb-2 flex items-center gap-1">
                    <input
                        autoFocus
                        className="min-w-0 flex-1 rounded border border-sky-500/70 bg-neutral-950 px-2 py-1 text-[11px] text-neutral-100 outline-none"
                        placeholder="New folder name"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                    />
                    <button
                        type="submit"
                        title="Create"
                        className="rounded bg-sky-600 p-1 text-white hover:bg-sky-500"
                    >
                        <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                        type="button"
                        title="Cancel"
                        onClick={() => setCreatingFolder(false)}
                        className="rounded p-1 text-neutral-400 hover:bg-neutral-800"
                    >
                        <X className="h-3.5 w-3.5" />
                    </button>
                </form>
            )}

            {/* Error banner */}
            {error && (
                <div className="mb-2 flex items-start justify-between gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-300">
                    <span className="min-w-0 break-words">{error}</span>
                    <button
                        onClick={() => setError(null)}
                        className="shrink-0 text-rose-300/80 hover:text-white"
                    >
                        <X className="h-3 w-3" />
                    </button>
                </div>
            )}

            {/* File list */}
            <div className="min-h-0 flex-1 overflow-y-auto">
                {filteredEntries.map((entry) => {
                    const isRenaming = renamingName === entry.name;
                    const isConfirmingDel = confirmDelete === entry.name;

                    if (isRenaming) {
                        return (
                            <form
                                key={entry.name}
                                onSubmit={(e) => handleRenameSubmit(e, entry.name)}
                                className="mb-0.5 flex items-center gap-1 px-1 py-0.5"
                            >
                                <input
                                    autoFocus
                                    className="min-w-0 flex-1 rounded border border-sky-500/70 bg-neutral-950 px-1.5 py-0.5 text-[11px] text-neutral-100 outline-none"
                                    value={renameValue}
                                    onChange={(e) => setRenameValue(e.target.value)}
                                />
                                <button
                                    type="submit"
                                    className="rounded bg-sky-600 p-0.5 text-white hover:bg-sky-500"
                                >
                                    <Check className="h-3 w-3" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setRenamingName(null)}
                                    className="rounded p-0.5 text-neutral-400 hover:bg-neutral-800"
                                >
                                    <X className="h-3 w-3" />
                                </button>
                            </form>
                        );
                    }

                    return (
                        <div
                            key={entry.name}
                            onClick={() => {
                                if (entry.is_dir) {
                                    navigateDirectory(joinRemote(cwd, entry.name));
                                }
                            }}
                            onDoubleClick={() => {
                                if (!entry.is_dir) {
                                    onOpenFile({
                                        title: entry.name,
                                        kind: "remote",
                                        path: joinRemote(cwd, entry.name),
                                        sessionId,
                                    });
                                }
                            }}
                            title={entry.is_dir ? "Double-click to open folder" : "Double-click to edit file"}
                            className={`group flex items-center justify-between gap-1.5 rounded px-1.5 py-1 hover:bg-neutral-800/70 ${selectedName === entry.name ? "bg-sky-500/15 ring-1 ring-sky-500/40" : ""} ${entry.is_dir ? "cursor-pointer" : "cursor-default"
                                }`}
                        >
                            <div className="flex min-w-0 items-center gap-1.5">
                                {entry.is_dir ? (
                                    <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                                ) : (
                                    <File className="h-3.5 w-3.5 shrink-0 text-neutral-500" />
                                )}
                                <span className="truncate font-mono text-[11px] text-neutral-200">
                                    {entry.name}
                                    {entry.is_symlink ? " →" : ""}
                                </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-0.5">
                                {isConfirmingDel ? (
                                    <>
                                        <button
                                            title="Confirm delete"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleDelete(entry);
                                            }}
                                            className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500"
                                        >
                                            Del
                                        </button>
                                        <button
                                            title="Cancel"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setConfirmDelete(null);
                                            }}
                                            className="rounded p-0.5 text-neutral-400 hover:bg-neutral-700"
                                        >
                                            <X className="h-3 w-3" />
                                        </button>
                                    </>
                                ) : (
                                    <>
                                        {!entry.is_dir && (
                                            <span className="font-mono text-[10px] text-neutral-500 group-hover:hidden">
                                                {formatBytes(entry.size)}
                                            </span>
                                        )}
                                        <div className="hidden items-center gap-0.5 group-hover:flex">
                                            {!entry.is_dir && (
                                                <>
                                                    <button
                                                        title="Open with default app"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            void handleOpenNative(entry);
                                                        }}
                                                        className="rounded p-0.5 text-neutral-400 hover:bg-neutral-700 hover:text-sky-400"
                                                    >
                                                        <ExternalLink className="h-3 w-3" />
                                                    </button>
                                                    <button
                                                        title="Download"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleDownload(entry);
                                                        }}
                                                        className="rounded p-0.5 text-neutral-400 hover:bg-neutral-700 hover:text-sky-400"
                                                    >
                                                        <Download className="h-3 w-3" />
                                                    </button>
                                                </>
                                            )}
                                            <button
                                                title="Rename"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setRenamingName(entry.name);
                                                    setRenameValue(entry.name);
                                                    setConfirmDelete(null);
                                                }}
                                                className="rounded p-0.5 text-neutral-400 hover:bg-neutral-700 hover:text-white"
                                            >
                                                <Pencil className="h-3 w-3" />
                                            </button>
                                            <button
                                                title="Delete"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setConfirmDelete(entry.name);
                                                }}
                                                className="rounded p-0.5 text-neutral-500 hover:bg-rose-600/20 hover:text-rose-400"
                                            >
                                                <Trash2 className="h-3 w-3" />
                                            </button>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>
                    );
                })}

                {!loading && filteredEntries.length === 0 && !error && (
                    <div className="px-2 py-6 text-center text-[11px] text-neutral-500">
                        Empty directory
                    </div>
                )}
            </div>

            {/* Live transfer progress bar */}
            {transfer && (
                <div className="mt-2 rounded border border-neutral-800 bg-neutral-950 p-2">
                    <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
                        <span className="truncate font-mono text-neutral-200">
                            {transfer.direction === "up" ? "↑" : "↓"} {transfer.label}
                        </span>
                        <span className="shrink-0 font-mono text-sky-400">{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-800">
                        <div
                            className="h-full bg-sky-500 transition-all"
                            style={{ width: `${pct}%` }}
                        />
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-neutral-500">
                        {formatBytes(transfer.done)}
                        {transfer.total > 0 ? ` / ${formatBytes(transfer.total)}` : ""}
                    </div>
                </div>
            )}
        </div>
    );
}