import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { isDuplicateName } from "../utils/nameUtils";
import {
    Columns2,
    Copy,
    Eye,
    EyeOff,
    FolderOpen,
    KeyRound,
    Lock,
    Plug,
    Rows2,
    Save,
    Trash2,
    X,
} from "lucide-react";
import type { AuthType, SavedSession, SessionConnectConfig } from "../types/layout";
import { useSnippetStore } from "../store/useSnippetStore";

export type ConnectModalMode =
    | "new-tab"
    | "split-row"
    | "split-column"
    | "save-only"
    | "edit-saved";

export interface ConnectSubmitPayload {
    config: SessionConnectConfig;
    saveSession: boolean;
    saveSecret: boolean;
    secretValue?: string;
}

interface Props {
    mode: ConnectModalMode;
    initial?: Partial<SessionConnectConfig>;
    initialSaved?: SavedSession | null;
    currentPaneConfig?: SessionConnectConfig | null;
    savedSessions: SavedSession[];
    onSavedSecretChanged: (
        sessionId: string,
        kind: "password" | "passphrase",
        exists: boolean
    ) => void;
    onClose: () => void;
    onSubmit: (payload: ConnectSubmitPayload) => Promise<void>;
}

export function ConnectModal({
    mode,
    initial,
    initialSaved,
    currentPaneConfig,
    savedSessions,
    onSavedSecretChanged,
    onClose,
    onSubmit,
}: Props) {
    const [savedMeta, setSavedMeta] = useState<SavedSession | null>(initialSaved ?? null);
    const [name, setName] = useState(initial?.name ?? initialSaved?.name ?? "");
    const [host, setHost] = useState(initial?.host ?? initialSaved?.host ?? "");
    const [port, setPort] = useState(String(initial?.port ?? initialSaved?.port ?? 22));
    const [username, setUsername] = useState(
        initial?.username ?? initialSaved?.username ?? ""
    );
    const [authType, setAuthType] = useState<AuthType>(
        initial?.authType ?? initialSaved?.authType ?? (initial?.keyPath ? "key" : "password")
    );
    const [password, setPassword] = useState("");
    const [keyPath, setKeyPath] = useState(initial?.keyPath ?? initialSaved?.keyPath ?? "");
    const [keyPassphrase, setKeyPassphrase] = useState("");
    const [term, setTerm] = useState(
        initial?.term ?? initialSaved?.term ?? "xterm-256color"
    );
    const [showSecret, setShowSecret] = useState(false);
    const [saveSession, setSaveSession] = useState(
        mode === "save-only" || mode === "edit-saved" || Boolean(initialSaved)
    );
    const [saveSecret, setSaveSecret] = useState(
        mode === "save-only" || mode === "edit-saved"
    );
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [activeConfigTab, setActiveConfigTab] = useState<"connection" | "startup">("connection");
    const initialStartup = initial?.startupAction ?? initialSaved?.startupAction ?? { type: "none" as const };
    const [startupType, setStartupType] = useState<"none" | "snippet" | "macro" | "custom">(initialStartup.type);
    const [startupSnippetId, setStartupSnippetId] = useState(
        initialStartup.type === "snippet" ? initialStartup.snippetId : ""
    );
    const [startupMacroId, setStartupMacroId] = useState(
        initialStartup.type === "macro" ? initialStartup.macroId : ""
    );
    const [startupCustomCommand, setStartupCustomCommand] = useState(
        initialStartup.type === "custom" ? initialStartup.command : ""
    );
    const [startupAppendEnter, setStartupAppendEnter] = useState(
        initialStartup.type === "custom" ? initialStartup.appendEnter : true
    );
    const { snippets, macros } = useSnippetStore();

    useEffect(() => {
        const onKey = (ev: KeyboardEvent) => {
            if (ev.key === "Escape") onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    useEffect(() => {
        const sessionId = savedMeta?.id;
        if (!sessionId) return;
        let cancelled = false;

        const loadSavedSecrets = async () => {
            try {
                const [savedPassword, savedPassphrase] = await Promise.all([
                    invoke<string | null>("secret_load", { sessionId, kind: "password" }),
                    invoke<string | null>("secret_load", { sessionId, kind: "passphrase" }),
                ]);
                if (cancelled) return;
                if (savedPassword) setPassword(savedPassword);
                if (savedPassphrase) setKeyPassphrase(savedPassphrase);
            } catch (err) {
                setError(String(err));
            }
        };

        void loadSavedSecrets();
        return () => {
            cancelled = true;
        };
    }, [savedMeta?.id]);

    const isFormOnly = mode === "save-only" || mode === "edit-saved";
    const isSplit = mode === "split-row" || mode === "split-column";
    const hasStoredPassword = Boolean(savedMeta?.hasSavedPassword);
    const hasStoredPassphrase = Boolean(savedMeta?.hasSavedPassphrase);

    const applyPreset = (s: SavedSession) => {
        setSavedMeta(s);
        setName(s.name);
        setHost(s.host);
        setPort(String(s.port));
        setUsername(s.username);
        setAuthType(s.authType);
        setKeyPath(s.keyPath ?? "");
        setTerm(s.term ?? "xterm-256color");
        setPassword("");
        setKeyPassphrase("");
        setSaveSession(true);
        setSaveSecret(false);
        setError(null);
        const startup = s.startupAction ?? { type: "none" as const };
        setStartupType(startup.type);
        setStartupSnippetId(startup.type === "snippet" ? startup.snippetId : "");
        setStartupMacroId(startup.type === "macro" ? startup.macroId : "");
        setStartupCustomCommand(startup.type === "custom" ? startup.command : "");
        setStartupAppendEnter(startup.type === "custom" ? startup.appendEnter : true);
        void (async () => {
            try {
                const [savedPassword, savedPassphrase] = await Promise.all([
                    invoke<string | null>("secret_load", { sessionId: s.id, kind: "password" }),
                    invoke<string | null>("secret_load", { sessionId: s.id, kind: "passphrase" }),
                ]);
                if (savedPassword) setPassword(savedPassword);
                if (savedPassphrase) setKeyPassphrase(savedPassphrase);
            } catch (err) {
                setError(String(err));
            }
        })();
    };

    const handleBrowseKey = async () => {
        try {
            const selected = await open({
                multiple: false,
                directory: false,
                title: "Select SSH Private Key",
            });
            if (typeof selected === "string") {
                setKeyPath(selected);
                setAuthType("key");
                setError(null);
            }
        } catch {
            // Dialog canceled
        }
    };

    const handleRemoveSavedSecret = async (kind: "password" | "passphrase") => {
        if (!savedMeta) return;
        try {
            await invoke("secret_delete", { sessionId: savedMeta.id, kind });
            if (kind === "password") setPassword("");
            if (kind === "passphrase") setKeyPassphrase("");
            onSavedSecretChanged(savedMeta.id, kind, false);
            setSavedMeta((prev) =>
                prev
                    ? {
                        ...prev,
                        hasSavedPassword: kind === "password" ? false : prev.hasSavedPassword,
                        hasSavedPassphrase:
                            kind === "passphrase" ? false : prev.hasSavedPassphrase,
                    }
                    : prev
            );
        } catch (err) {
            setError(String(err));
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);

        if (!host.trim() || !username.trim()) {
            setError("Host and username are required.");
            return;
        }
        if (authType === "key" && !keyPath.trim()) {
            setError("Select or enter a private key file path.");
            return;
        }
        if (!isFormOnly && authType === "password" && !password && !hasStoredPassword) {
            setError("Enter a password or switch to Private Key.");
            return;
        }
        if (startupType === "snippet" && !startupSnippetId) {
            setError("Select a snippet to run after connecting.");
            return;
        }
        if (startupType === "macro" && !startupMacroId) {
            setError("Select a macro to run after connecting.");
            return;
        }
        if (startupType === "custom" && !startupCustomCommand.trim()) {
            setError("Enter a custom command to run after connecting.");
            return;
        }

        const startupAction =
            startupType === "snippet"
                ? { type: "snippet" as const, snippetId: startupSnippetId }
                : startupType === "macro"
                    ? { type: "macro" as const, macroId: startupMacroId }
                    : startupType === "custom"
                        ? {
                            type: "custom" as const,
                            command: startupCustomCommand,
                            appendEnter: startupAppendEnter,
                        }
                        : { type: "none" as const };

        const secretValue = authType === "password" ? password : keyPassphrase;
        const shouldSaveSecret = saveSecret && Boolean(secretValue);

        setBusy(true);
        try {
            const effectiveName = name.trim() || `${username.trim()}@${host.trim()}`;
            const shouldPersist =
                saveSession || saveSecret || mode === "edit-saved" || mode === "save-only";

            if (shouldPersist) {
                const excludeId =
                    savedMeta?.id && savedSessions.some((s) => s.id === savedMeta.id)
                        ? savedMeta.id
                        : undefined;
                if (isDuplicateName(savedSessions, effectiveName, excludeId)) {
                    setError(`A session named "${effectiveName}" already exists.`);
                    return;
                }
            }
            try {
                await onSubmit({
                    config: {
                        savedSessionId: savedMeta?.id,
                        authType,
                        name: name.trim() || undefined,
                        host: host.trim(),
                        port: Number(port) || 22,
                        username: username.trim(),
                        password: authType === "password" && password ? password : undefined,
                        keyPath: authType === "key" ? keyPath.trim() : undefined,
                        keyPassphrase:
                            authType === "key" && keyPassphrase ? keyPassphrase : undefined,
                        term: term.trim() || "xterm-256color",
                        startupAction,
                    },
                    saveSession: isFormOnly || saveSession || shouldSaveSecret,
                    saveSecret: shouldSaveSecret,
                    secretValue: shouldSaveSecret ? secretValue : undefined,
                });
            } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
            }
        } catch (err) {
            setError(String(err));
        } finally {
            setBusy(false);
        }
    };

    const title =
        mode === "split-row"
            ? "Split Right — New SSH Connection"
            : mode === "split-column"
                ? "Split Down — New SSH Connection"
                : mode === "save-only"
                    ? "Add Saved Session"
                    : mode === "edit-saved"
                        ? "Edit Saved Session"
                        : "Connect to SSH Server";

    const SubmitIcon =
        mode === "split-row"
            ? Columns2
            : mode === "split-column"
                ? Rows2
                : isFormOnly
                    ? Save
                    : Plug;

    const submitLabel =
        mode === "split-row"
            ? "Connect & Split Right"
            : mode === "split-column"
                ? "Connect & Split Down"
                : mode === "edit-saved"
                    ? "Save Changes"
                    : mode === "save-only"
                        ? "Save Session"
                        : "Connect";

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            onMouseDown={onClose}
        >
            <div
                className="flex w-full max-w-2xl overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl"
                onMouseDown={(e) => e.stopPropagation()}
            >
                {!isFormOnly && savedSessions.length > 0 && (
                    <aside className="hidden w-52 shrink-0 flex-col border-r border-neutral-800 bg-neutral-950 p-3 sm:flex">
                        <div className="mb-2 text-[10px] font-semibold tracking-wider text-neutral-500 uppercase">
                            Saved Sessions
                        </div>
                        <div className="flex flex-1 flex-col gap-1 overflow-y-auto">
                            {savedSessions.map((s) => (
                                <button
                                    key={s.id}
                                    type="button"
                                    onClick={() => applyPreset(s)}
                                    className={`flex items-start gap-2 rounded border px-2 py-1.5 text-left text-xs transition-colors ${savedMeta?.id === s.id
                                        ? "border-sky-500/60 bg-neutral-900 text-white"
                                        : "border-transparent text-neutral-300 hover:border-neutral-800 hover:bg-neutral-900/70"
                                        }`}
                                >
                                    {s.authType === "key" ? (
                                        <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                                    ) : (
                                        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                                    )}
                                    <span className="min-w-0">
                                        <span className="block truncate font-medium">{s.name}</span>
                                        <span className="block truncate font-mono text-[10px] text-neutral-500">
                                            {s.username}@{s.host}
                                        </span>
                                    </span>
                                </button>
                            ))}
                        </div>
                    </aside>
                )}

                <form onSubmit={handleSubmit} className="flex flex-1 flex-col">
                    <div className="flex items-center justify-between border-b border-neutral-800 px-4 py-3">
                        <div className="flex items-center gap-2 text-sm font-semibold text-neutral-100">
                            <SubmitIcon className="h-4 w-4 text-sky-400" />
                            {title}
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>

                    <div className="flex border-b border-neutral-800 px-4">
                        <button
                            type="button"
                            onClick={() => setActiveConfigTab("connection")}
                            className={`border-b-2 px-3 py-2 text-xs font-medium ${activeConfigTab === "connection" ? "border-sky-500 text-sky-300" : "border-transparent text-neutral-500 hover:text-neutral-300"}`}
                        >
                            Connection
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveConfigTab("startup")}
                            className={`border-b-2 px-3 py-2 text-xs font-medium ${activeConfigTab === "startup" ? "border-sky-500 text-sky-300" : "border-transparent text-neutral-500 hover:text-neutral-300"}`}
                        >
                            Run After Connect
                        </button>
                    </div>

                    {activeConfigTab === "connection" ? (
                    <div className="grid grid-cols-2 gap-3 p-4 text-xs">
                        <label className="col-span-2 flex flex-col gap-1">
                            <span className="text-neutral-400">Session Label (optional)</span>
                            <input
                                className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-neutral-100 outline-none focus:border-sky-500"
                                placeholder="e.g. Prod Web 01"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </label>

                        <label className="col-span-2 flex flex-col gap-1 sm:col-span-1">
                            <span className="text-neutral-400">Host / IP *</span>
                            <input
                                autoFocus
                                required
                                className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-neutral-100 outline-none focus:border-sky-500"
                                placeholder="bandit.labs.overthewire.org"
                                value={host}
                                onChange={(e) => setHost(e.target.value)}
                            />
                        </label>

                        <div className="col-span-2 grid grid-cols-3 gap-2 sm:col-span-1">
                            <label className="col-span-1 flex flex-col gap-1">
                                <span className="text-neutral-400">Port</span>
                                <input
                                    className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-neutral-100 outline-none focus:border-sky-500"
                                    value={port}
                                    onChange={(e) => setPort(e.target.value)}
                                />
                            </label>
                            <label className="col-span-2 flex flex-col gap-1">
                                <span className="text-neutral-400">Username *</span>
                                <input
                                    required
                                    className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-neutral-100 outline-none focus:border-sky-500"
                                    placeholder="ubuntu"
                                    value={username}
                                    onChange={(e) => setUsername(e.target.value)}
                                />
                            </label>
                        </div>

                        {/* Auth Method Toggle */}
                        <div className="col-span-2 flex flex-col gap-1.5">
                            <span className="text-neutral-400">Authentication Method</span>
                            <div className="grid grid-cols-2 rounded-md border border-neutral-700 bg-neutral-950 p-0.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setAuthType("password");
                                        setError(null);
                                    }}
                                    className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-medium transition-colors ${authType === "password"
                                        ? "bg-sky-600 text-white"
                                        : "text-neutral-400 hover:text-neutral-200"
                                        }`}
                                >
                                    <Lock className="h-3.5 w-3.5" />
                                    Password
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setAuthType("key");
                                        setError(null);
                                    }}
                                    className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-medium transition-colors ${authType === "key"
                                        ? "bg-sky-600 text-white"
                                        : "text-neutral-400 hover:text-neutral-200"
                                        }`}
                                >
                                    <KeyRound className="h-3.5 w-3.5" />
                                    Private Key
                                </button>
                            </div>
                        </div>

                        {authType === "password" ? (
                            <div className="col-span-2 flex flex-col gap-1.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-neutral-400">Password</span>
                                    {hasStoredPassword && (
                                        <button
                                            type="button"
                                            onClick={() => handleRemoveSavedSecret("password")}
                                            className="flex items-center gap-1 text-[11px] text-rose-400 hover:text-rose-300"
                                        >
                                            <Trash2 className="h-3 w-3" />
                                            Remove saved password
                                        </button>
                                    )}
                                </div>
                                <div className="flex gap-2">
                                    <input
                                        type={showSecret ? "text" : "password"}
                                        className="flex-1 rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-neutral-100 outline-none focus:border-sky-500"
                                        placeholder={
                                            hasStoredPassword
                                                ? "Saved in Credential Manager (leave blank to use)"
                                                : "Enter SSH password"
                                        }
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                    />
                                    <button
                                        type="button"
                                        title={showSecret ? "Hide password" : "Show password"}
                                        onClick={() => setShowSecret((v) => !v)}
                                        className="rounded border border-neutral-700 bg-neutral-800 px-2.5 text-neutral-300 hover:bg-neutral-700 hover:text-white"
                                    >
                                        {showSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                    </button>
                                </div>
                                <label className="flex items-center gap-2 pt-0.5 text-neutral-300">
                                    <input
                                        type="checkbox"
                                        checked={saveSecret}
                                        onChange={(e) => {
                                            setSaveSecret(e.target.checked);
                                            if (e.target.checked) setSaveSession(true);
                                        }}
                                        className="h-3.5 w-3.5 accent-sky-500"
                                    />
                                    <span>
                                        Save password in Windows Credential Manager
                                        {!isFormOnly && !saveSession && (
                                            <span className="text-neutral-500"> (also saves host)</span>
                                        )}
                                    </span>
                                </label>
                            </div>
                        ) : (
                            <>
                                <label className="col-span-2 flex flex-col gap-1">
                                    <span className="text-neutral-400">Private Key File *</span>
                                    <div className="flex gap-2">
                                        <input
                                            className="flex-1 rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-neutral-100 outline-none focus:border-sky-500"
                                            placeholder="~\.ssh\id_ed25519"
                                            value={keyPath}
                                            onChange={(e) => setKeyPath(e.target.value)}
                                        />
                                        <button
                                            type="button"
                                            onClick={handleBrowseKey}
                                            className="flex items-center gap-1 rounded border border-neutral-700 bg-neutral-800 px-2.5 py-1.5 text-neutral-200 hover:bg-neutral-700"
                                        >
                                            <FolderOpen className="h-3.5 w-3.5" />
                                            Browse
                                        </button>
                                    </div>
                                </label>

                                <div className="col-span-2 flex flex-col gap-1.5">
                                    <div className="flex items-center justify-between">
                                        <span className="text-neutral-400">Key Passphrase (optional)</span>
                                        {hasStoredPassphrase && (
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveSavedSecret("passphrase")}
                                                className="flex items-center gap-1 text-[11px] text-rose-400 hover:text-rose-300"
                                            >
                                                <Trash2 className="h-3 w-3" />
                                                Remove saved passphrase
                                            </button>
                                        )}
                                    </div>
                                    <div className="flex gap-2">
                                        <input
                                            type={showSecret ? "text" : "password"}
                                            className="flex-1 rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-neutral-100 outline-none focus:border-sky-500"
                                            placeholder={
                                                hasStoredPassphrase
                                                    ? "Saved in Credential Manager (leave blank to use)"
                                                    : "Leave blank if key has no passphrase"
                                            }
                                            value={keyPassphrase}
                                            onChange={(e) => setKeyPassphrase(e.target.value)}
                                        />
                                        <button
                                            type="button"
                                            title={showSecret ? "Hide passphrase" : "Show passphrase"}
                                            onClick={() => setShowSecret((v) => !v)}
                                            className="rounded border border-neutral-700 bg-neutral-800 px-2.5 text-neutral-300 hover:bg-neutral-700 hover:text-white"
                                        >
                                            {showSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                        </button>
                                    </div>
                                    <label className="flex items-center gap-2 pt-0.5 text-neutral-300">
                                        <input
                                            type="checkbox"
                                            checked={saveSecret}
                                            onChange={(e) => {
                                                setSaveSecret(e.target.checked);
                                                if (e.target.checked) setSaveSession(true);
                                            }}
                                            className="h-3.5 w-3.5 accent-sky-500"
                                        />
                                        <span>Save passphrase in Windows Credential Manager</span>
                                    </label>
                                </div>
                            </>
                        )}

                        <label className="col-span-2 flex flex-col gap-1 sm:col-span-1">
                            <span className="text-neutral-400">Terminal Type (TERM)</span>
                            <select
                                className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-neutral-100 outline-none focus:border-sky-500"
                                value={term}
                                onChange={(e) => setTerm(e.target.value)}
                            >
                                <option value="xterm-256color">xterm-256color</option>
                                <option value="xterm">xterm</option>
                                <option value="vt100">vt100</option>
                                <option value="linux">linux</option>
                            </select>
                        </label>

                        {!isFormOnly && (
                            <label className="col-span-2 flex items-end gap-2 pb-1.5 text-neutral-300 sm:col-span-1">
                                <input
                                    type="checkbox"
                                    checked={saveSession}
                                    onChange={(e) => setSaveSession(e.target.checked)}
                                    className="h-3.5 w-3.5 accent-sky-500"
                                />
                                <span>Save host to Sessions list</span>
                            </label>
                        )}

                        {error && (
                            <div className="col-span-2 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-rose-300">
                                {error}
                            </div>
                        )}
                    </div>
                    ) : (
                    <div className="grid grid-cols-2 gap-3 p-4 text-xs">
                        <div className="col-span-2 text-[11px] leading-relaxed text-neutral-500">
                            Choose one action to run automatically after SSH authentication succeeds.
                        </div>
                        <label className="col-span-2 flex flex-col gap-1">
                            <span className="text-neutral-400">Action</span>
                            <select
                                className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-neutral-100 outline-none focus:border-sky-500"
                                value={startupType}
                                onChange={(e) => {
                                    setStartupType(e.target.value as "none" | "snippet" | "macro" | "custom");
                                    setError(null);
                                }}
                            >
                                <option value="none">None</option>
                                <option value="snippet">Saved snippet</option>
                                <option value="macro">Recorded macro</option>
                                <option value="custom">Custom command</option>
                            </select>
                        </label>

                        {startupType === "snippet" && (
                            <label className="col-span-2 flex flex-col gap-1">
                                <span className="text-neutral-400">Snippet</span>
                                <select
                                    className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-neutral-100 outline-none focus:border-sky-500"
                                    value={startupSnippetId}
                                    onChange={(e) => setStartupSnippetId(e.target.value)}
                                >
                                    <option value="">Select a snippet</option>
                                    {snippets.map((snippet) => (
                                        <option key={snippet.id} value={snippet.id}>{snippet.name}</option>
                                    ))}
                                </select>
                                {snippets.length === 0 && <span className="text-neutral-600">No saved snippets. Create one in the Snippets panel.</span>}
                            </label>
                        )}

                        {startupType === "macro" && (
                            <label className="col-span-2 flex flex-col gap-1">
                                <span className="text-neutral-400">Macro</span>
                                <select
                                    className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-neutral-100 outline-none focus:border-sky-500"
                                    value={startupMacroId}
                                    onChange={(e) => setStartupMacroId(e.target.value)}
                                >
                                    <option value="">Select a macro</option>
                                    {macros.map((macro) => (
                                        <option key={macro.id} value={macro.id}>{macro.name}</option>
                                    ))}
                                </select>
                                {macros.length === 0 && <span className="text-neutral-600">No recorded macros. Record one in the Snippets panel.</span>}
                            </label>
                        )}

                        {startupType === "custom" && (
                            <>
                                <label className="col-span-2 flex flex-col gap-1">
                                    <span className="text-neutral-400">Command</span>
                                    <textarea
                                        rows={4}
                                        className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-2 font-mono text-neutral-100 outline-none focus:border-sky-500"
                                        placeholder={"cd /var/log\nsudo journalctl -f"}
                                        value={startupCustomCommand}
                                        onChange={(e) => setStartupCustomCommand(e.target.value)}
                                    />
                                </label>
                                <label className="col-span-2 flex items-center gap-2 text-neutral-300">
                                    <input
                                        type="checkbox"
                                        checked={startupAppendEnter}
                                        onChange={(e) => setStartupAppendEnter(e.target.checked)}
                                        className="h-3.5 w-3.5 accent-sky-500"
                                    />
                                    Append Enter after command
                                </label>
                            </>
                        )}

                        {error && (
                            <div className="col-span-2 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-rose-300">
                                {error}
                            </div>
                        )}
                    </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800 bg-neutral-950 px-4 py-3 text-xs">
                        <div>
                            {isSplit && currentPaneConfig && (
                                <button
                                    type="button"
                                    onClick={() =>
                                        onSubmit({
                                            config: { ...currentPaneConfig },
                                            saveSession: false,
                                            saveSecret: false,
                                        })
                                    }
                                    className="flex items-center gap-1.5 rounded border border-neutral-700 bg-neutral-800 px-2.5 py-1.5 text-neutral-200 hover:bg-neutral-700"
                                >
                                    <Copy className="h-3.5 w-3.5" />
                                    Duplicate current host
                                </button>
                            )}
                        </div>

                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={onClose}
                                className="rounded border border-neutral-700 px-3 py-1.5 text-neutral-300 hover:bg-neutral-800 hover:text-white"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={busy}
                                className="flex items-center gap-1.5 rounded bg-sky-600 px-3.5 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-60"
                            >
                                <SubmitIcon className="h-3.5 w-3.5" />
                                {busy ? "Working..." : submitLabel}
                            </button>
                        </div>
                    </div>
                </form>
            </div>
        </div>
    );
}