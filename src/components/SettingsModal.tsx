import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
    AlertTriangle,
    Archive,
    Download,
    ExternalLink,
    FolderOpen,
    Palette,
    RotateCcw,
    Settings,
    Type,
    Upload,
    X,
} from "lucide-react";
import {
    getThemeById,
    TERMINAL_THEMES,
    useSettingsStore,
} from "../store/useSettingsStore";
import {
    exportConfiguration,
    importConfiguration,
    type ConflictMode,
    type SectionCounts,
} from "../utils/configBackup";
import type { CursorStyle } from "../types/settings";

const FONT_PRESETS = [
    { label: "Cascadia Mono", value: "'Cascadia Mono', 'Cascadia Code', Consolas, monospace" },
    { label: "Consolas", value: "Consolas, 'Courier New', monospace" },
    { label: "JetBrains Mono", value: "'JetBrains Mono', Consolas, monospace" },
    { label: "Fira Code", value: "'Fira Code', Consolas, monospace" },
    { label: "Lucida Console", value: "'Lucida Console', monospace" },
];

interface ResolveResult {
    path: string;
    used_fallback: boolean;
    fallback_reason: string | null;
}

interface Props {
    onClose: () => void;
    initialSection?: "general" | "backup";
}

function summarizeSection(label: string, s: SectionCounts): string | null {
    const parts: string[] = [];
    if (s.added) parts.push(`${s.added} added`);
    if (s.renamed) parts.push(`${s.renamed} renamed`);
    if (s.overwritten) parts.push(`${s.overwritten} overwritten`);
    if (s.skipped) parts.push(`${s.skipped} skipped`);
    if (s.invalid) parts.push(`${s.invalid} invalid`);
    return parts.length > 0 ? `${label}: ${parts.join(", ")}` : null;
}

export function SettingsModal({ onClose, initialSection = "general" }: Props) {
    const { settings, updateSettings, resetSettings } = useSettingsStore();
    const [resolvedInfo, setResolvedInfo] = useState<ResolveResult | null>(null);
    const [folderError, setFolderError] = useState<string | null>(null);

    // Backup / Export / Import state
    const backupSectionRef = useRef<HTMLElement>(null);
    const [exportSessions, setExportSessions] = useState(true);
    const [exportSnippets, setExportSnippets] = useState(true);
    const [exportMacros, setExportMacros] = useState(true);
    const [conflictMode, setConflictMode] = useState<ConflictMode>("skip");
    const [backupBusy, setBackupBusy] = useState(false);
    const [backupNotice, setBackupNotice] = useState<string | null>(null);
    const [backupError, setBackupError] = useState<string | null>(null);

    useEffect(() => {
        if (initialSection === "backup") {
            backupSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    }, [initialSection]);

    useEffect(() => {
        const onKeyDown = (ev: KeyboardEvent) => {
            if (ev.key === "Escape") {
                ev.preventDefault();
                onClose();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onClose]);

    useEffect(() => {
        let cancelled = false;
        const timer = window.setTimeout(() => {
            invoke<ResolveResult>("local_resolve_dir", {
                preferred: settings.localDefaultPath.trim() || null,
            })
                .then((res) => {
                    if (!cancelled) {
                        setResolvedInfo(res);
                    }
                })
                .catch(() => {
                    if (!cancelled) {
                        setResolvedInfo(null);
                    }
                });
        }, 200);

        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [settings.localDefaultPath]);

    const handleBrowseLocalFolder = async () => {
        setFolderError(null);
        try {
            const selected = await open({
                directory: true,
                multiple: false,
                defaultPath: resolvedInfo?.path || settings.localDefaultPath.trim() || undefined,
            });
            if (typeof selected === "string" && selected.trim()) {
                updateSettings({ localDefaultPath: selected });
            }
        } catch (err) {
            setFolderError(String(err));
        }
    };

    const handleTestOpenLocalFolder = () => {
        setFolderError(null);
        invoke("local_open_in_explorer", {
            path: settings.localDefaultPath.trim() || null,
            revealFile: false,
        }).catch((err) => setFolderError(String(err)));
    };

    const handleExport = async () => {
        setBackupError(null);
        setBackupNotice(null);
        setBackupBusy(true);
        try {
            const res = await exportConfiguration({
                sessions: exportSessions,
                snippets: exportSnippets,
                macros: exportMacros,
            });
            if (res) {
                const parts: string[] = [];
                if (exportSessions) parts.push(`${res.sessions} sessions`);
                if (exportSnippets) parts.push(`${res.snippets} snippets`);
                if (exportMacros) parts.push(`${res.macros} macros`);
                setBackupNotice(`Exported ${parts.join(", ")} to ${res.filePath}`);
            }
        } catch (err) {
            setBackupError(err instanceof Error ? err.message : String(err));
        } finally {
            setBackupBusy(false);
        }
    };

    const handleImport = async () => {
        setBackupError(null);
        setBackupNotice(null);
        setBackupBusy(true);
        try {
            const res = await importConfiguration(conflictMode);
            if (res) {
                const lines = [
                    summarizeSection("Sessions", res.sessions),
                    summarizeSection("Snippets", res.snippets),
                    summarizeSection("Macros", res.macros),
                ].filter((x): x is string => Boolean(x));
                setBackupNotice(
                    lines.length > 0
                        ? `Import complete — ${lines.join(" · ")}`
                        : "No sessions, snippets, or macros found in that file."
                );
            }
        } catch (err) {
            setBackupError(err instanceof Error ? err.message : String(err));
        } finally {
            setBackupBusy(false);
        }
    };

    const previewTheme = getThemeById(settings.themeId);
    const canExport = exportSessions || exportSnippets || exportMacros;

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
            onMouseDown={onClose}
        >
            <div
                className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl"
                onMouseDown={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex shrink-0 items-center justify-between border-b border-neutral-800 px-4 py-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-neutral-100">
                        <Settings className="h-4 w-4 text-sky-400" />
                        Terminal Settings
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>

                {/* Scrollable Body */}
                <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4 text-xs">
                    {/* Live Preview */}
                    <div
                        className="overflow-hidden rounded-md border border-neutral-800 px-3 py-2.5 select-none"
                        style={{
                            backgroundColor: previewTheme.background,
                            color: previewTheme.foreground,
                            fontFamily: settings.fontFamily,
                            fontSize: `${settings.fontSize}px`,
                            lineHeight: settings.lineHeight,
                        }}
                    >
                        <div>
                            <span style={{ color: previewTheme.green }}>demo@vsxterm</span>
                            <span>:</span>
                            <span style={{ color: previewTheme.blue }}>~/app</span>
                            <span>$ ls -la</span>
                        </div>
                        <div>
                            <span style={{ color: previewTheme.cyan }}>src/</span>{" "}
                            <span style={{ color: previewTheme.yellow }}>Cargo.toml</span>{" "}
                            <span style={{ color: previewTheme.magenta }}>package.json</span>{" "}
                            <span style={{ color: previewTheme.red }}>errors.log</span>
                            <span
                                className="ml-1 inline-block align-middle"
                                style={{
                                    backgroundColor:
                                        settings.cursorStyle === "block" ? previewTheme.cursor : "transparent",
                                    borderBottom:
                                        settings.cursorStyle === "underline"
                                            ? `2px solid ${previewTheme.cursor}`
                                            : undefined,
                                    borderLeft:
                                        settings.cursorStyle === "bar"
                                            ? `2px solid ${previewTheme.cursor}`
                                            : undefined,
                                    width: settings.cursorStyle === "bar" ? "2px" : "0.6em",
                                    height: "1.1em",
                                }}
                            />
                        </div>
                    </div>

                    {/* Theme Presets */}
                    <section className="flex flex-col gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                            <Palette className="h-3.5 w-3.5 text-sky-400" />
                            Color Theme
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {TERMINAL_THEMES.map((preset) => {
                                const active = settings.themeId === preset.id;
                                const swatches = [
                                    preset.theme.red,
                                    preset.theme.green,
                                    preset.theme.yellow,
                                    preset.theme.blue,
                                    preset.theme.magenta,
                                    preset.theme.cyan,
                                ];
                                return (
                                    <button
                                        key={preset.id}
                                        type="button"
                                        onClick={() => updateSettings({ themeId: preset.id })}
                                        className={`flex flex-col gap-1.5 rounded-md border p-2 text-left transition-colors ${active
                                                ? "border-sky-500 bg-neutral-800/80 text-white"
                                                : "border-neutral-800 bg-neutral-950 text-neutral-300 hover:border-neutral-700"
                                            }`}
                                    >
                                        <div
                                            className="flex h-6 items-center gap-1 rounded px-1.5"
                                            style={{ backgroundColor: preset.theme.background }}
                                        >
                                            {swatches.map((color, idx) => (
                                                <span
                                                    key={idx}
                                                    className="h-2.5 w-2.5 rounded-full"
                                                    style={{ backgroundColor: color }}
                                                />
                                            ))}
                                        </div>
                                        <span className="truncate text-[11px] font-medium">{preset.name}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </section>

                    {/* Typography & Cursor */}
                    <section className="flex flex-col gap-3">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                            <Type className="h-3.5 w-3.5 text-sky-400" />
                            Font &amp; Display
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <label className="flex flex-col gap-1">
                                <span className="text-neutral-400">Font Preset</span>
                                <select
                                    className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-neutral-100 outline-none focus:border-sky-500"
                                    value={
                                        FONT_PRESETS.some((p) => p.value === settings.fontFamily)
                                            ? settings.fontFamily
                                            : "__custom__"
                                    }
                                    onChange={(e) => {
                                        if (e.target.value !== "__custom__") {
                                            updateSettings({ fontFamily: e.target.value });
                                        }
                                    }}
                                >
                                    {FONT_PRESETS.map((p) => (
                                        <option key={p.label} value={p.value}>
                                            {p.label}
                                        </option>
                                    ))}
                                    {!FONT_PRESETS.some((p) => p.value === settings.fontFamily) && (
                                        <option value="__custom__">Custom font stack</option>
                                    )}
                                </select>
                            </label>

                            <label className="flex flex-col gap-1">
                                <span className="text-neutral-400">CSS Font Family Stack</span>
                                <input
                                    className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-[11px] text-neutral-100 outline-none focus:border-sky-500"
                                    value={settings.fontFamily}
                                    onChange={(e) => updateSettings({ fontFamily: e.target.value })}
                                />
                            </label>

                            <label className="flex flex-col gap-1">
                                <div className="flex justify-between">
                                    <span className="text-neutral-400">Font Size</span>
                                    <span className="font-mono text-sky-400">{settings.fontSize}px</span>
                                </div>
                                <input
                                    type="range"
                                    min={10}
                                    max={24}
                                    step={1}
                                    value={settings.fontSize}
                                    onChange={(e) =>
                                        updateSettings({ fontSize: Number(e.target.value) })
                                    }
                                    className="accent-sky-500"
                                />
                            </label>

                            <label className="flex flex-col gap-1">
                                <div className="flex justify-between">
                                    <span className="text-neutral-400">Line Height</span>
                                    <span className="font-mono text-sky-400">
                                        {settings.lineHeight.toFixed(1)}
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    min={1.0}
                                    max={1.8}
                                    step={0.1}
                                    value={settings.lineHeight}
                                    onChange={(e) =>
                                        updateSettings({ lineHeight: Number(e.target.value) })
                                    }
                                    className="accent-sky-500"
                                />
                            </label>

                            <div className="flex flex-col gap-1">
                                <span className="text-neutral-400">Cursor Style</span>
                                <div className="grid grid-cols-3 rounded border border-neutral-700 bg-neutral-950 p-0.5">
                                    {(["block", "underline", "bar"] as CursorStyle[]).map((style) => (
                                        <button
                                            key={style}
                                            type="button"
                                            onClick={() => updateSettings({ cursorStyle: style })}
                                            className={`rounded py-1 text-[11px] font-medium capitalize transition-colors ${settings.cursorStyle === style
                                                    ? "bg-sky-600 text-white"
                                                    : "text-neutral-400 hover:text-neutral-200"
                                                }`}
                                        >
                                            {style}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <label className="flex items-end gap-2 pb-1.5 text-neutral-300">
                                <input
                                    type="checkbox"
                                    checked={settings.cursorBlink}
                                    onChange={(e) => updateSettings({ cursorBlink: e.target.checked })}
                                    className="h-3.5 w-3.5 accent-sky-500"
                                />
                                <span>Blink cursor</span>
                            </label>

                            <label className="flex items-center gap-2 text-neutral-300 sm:col-span-2">
                                <input
                                    type="checkbox"
                                    checked={settings.syntaxHighlight}
                                    onChange={(e) => updateSettings({ syntaxHighlight: e.target.checked })}
                                    className="h-3.5 w-3.5 accent-sky-500"
                                />
                                <span>Highlight command outputs (errors, warnings, OK, paths, IPs, flags)</span>
                            </label>

                            <label className="flex flex-col gap-1">
                                <span className="text-neutral-400">Scrollback Buffer (lines)</span>
                                <select
                                    className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-neutral-100 outline-none focus:border-sky-500"
                                    value={settings.scrollback}
                                    onChange={(e) =>
                                        updateSettings({ scrollback: Number(e.target.value) })
                                    }
                                >
                                    <option value={2000}>2,000</option>
                                    <option value={5000}>5,000</option>
                                    <option value={10000}>10,000</option>
                                    <option value={25000}>25,000</option>
                                    <option value={50000}>50,000</option>
                                </select>
                            </label>

                            <label className="flex flex-col gap-1">
                                <span className="text-neutral-400">Default TERM Type</span>
                                <select
                                    className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-neutral-100 outline-none focus:border-sky-500"
                                    value={settings.defaultTerm}
                                    onChange={(e) => updateSettings({ defaultTerm: e.target.value })}
                                >
                                    <option value="xterm-256color">xterm-256color</option>
                                    <option value="xterm">xterm</option>
                                    <option value="vt100">vt100</option>
                                    <option value="linux">linux</option>
                                </select>
                            </label>
                        </div>
                    </section>

                    {/* Local Windows Folder */}
                    <section className="flex flex-col gap-2.5 border-t border-neutral-800 pt-4">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                            <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
                            Local Folder (This PC)
                        </div>

                        <div className="flex flex-col gap-1.5">
                            <span className="text-neutral-400">Default Local Folder Path</span>
                            <div className="flex items-center gap-1.5">
                                <input
                                    className="min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-[11px] text-neutral-100 outline-none placeholder:text-neutral-500 focus:border-sky-500"
                                    placeholder="Blank = Windows user folder (%USERPROFILE%)"
                                    value={settings.localDefaultPath}
                                    onChange={(e) => {
                                        setFolderError(null);
                                        updateSettings({ localDefaultPath: e.target.value });
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={handleBrowseLocalFolder}
                                    className="shrink-0 rounded border border-neutral-700 bg-neutral-800 px-2.5 py-1.5 text-[11px] text-neutral-200 hover:bg-neutral-700 hover:text-white"
                                >
                                    Browse...
                                </button>
                                <button
                                    type="button"
                                    title="Open this folder in Windows File Explorer"
                                    onClick={handleTestOpenLocalFolder}
                                    className="shrink-0 rounded border border-neutral-700 bg-neutral-800 p-1.5 text-neutral-300 hover:bg-neutral-700 hover:text-white"
                                >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                </button>
                                {settings.localDefaultPath && (
                                    <button
                                        type="button"
                                        title="Clear custom path (use default)"
                                        onClick={() => updateSettings({ localDefaultPath: "" })}
                                        className="shrink-0 rounded border border-neutral-700 p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                                    >
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                )}
                            </div>

                            {resolvedInfo && (
                                <div
                                    className={`flex items-start gap-1.5 text-[11px] ${resolvedInfo.used_fallback ? "text-amber-300" : "text-neutral-500"
                                        }`}
                                >
                                    {resolvedInfo.used_fallback && (
                                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                    )}
                                    <span className="min-w-0 break-all">
                                        {resolvedInfo.used_fallback
                                            ? `${resolvedInfo.fallback_reason} — will open ${resolvedInfo.path}`
                                            : `Opens: ${resolvedInfo.path}`}
                                    </span>
                                </div>
                            )}

                            {folderError && (
                                <p className="text-[11px] text-rose-300 break-words">{folderError}</p>
                            )}
                        </div>

                        <label className="flex items-start gap-2 pt-0.5 text-neutral-300">
                            <input
                                type="checkbox"
                                checked={settings.localOpenExternally}
                                onChange={(e) =>
                                    updateSettings({ localOpenExternally: e.target.checked })
                                }
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-sky-500"
                            />
                            <span>
                                Open directly in Windows File Explorer when clicking the rail icon
                                <span className="block text-[10px] text-neutral-500">
                                    Leave unchecked to browse inside the VSXterm sidebar tab (with a one-click Open in Explorer button).
                                </span>
                            </span>
                        </label>
                    </section>

                    {/* Export / Import Configuration */}
                    <section
                        ref={backupSectionRef}
                        className="flex flex-col gap-3 border-t border-neutral-800 pt-4"
                    >
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                            <Archive className="h-3.5 w-3.5 text-sky-400" />
                            Backup &amp; Restore (Export / Import)
                        </div>

                        <div className="flex flex-wrap items-center gap-4 text-neutral-300">
                            <label className="flex items-center gap-1.5">
                                <input
                                    type="checkbox"
                                    checked={exportSessions}
                                    onChange={(e) => setExportSessions(e.target.checked)}
                                    className="h-3.5 w-3.5 accent-sky-500"
                                />
                                Sessions
                            </label>
                            <label className="flex items-center gap-1.5">
                                <input
                                    type="checkbox"
                                    checked={exportSnippets}
                                    onChange={(e) => setExportSnippets(e.target.checked)}
                                    className="h-3.5 w-3.5 accent-sky-500"
                                />
                                Snippets
                            </label>
                            <label className="flex items-center gap-1.5">
                                <input
                                    type="checkbox"
                                    checked={exportMacros}
                                    onChange={(e) => setExportMacros(e.target.checked)}
                                    className="h-3.5 w-3.5 accent-sky-500"
                                />
                                Macros
                            </label>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <label className="flex items-center gap-2 text-neutral-400">
                                <span>On duplicate names:</span>
                                <select
                                    className="rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-[11px] text-neutral-100 outline-none focus:border-sky-500"
                                    value={conflictMode}
                                    onChange={(e) => setConflictMode(e.target.value as ConflictMode)}
                                >
                                    <option value="skip">Skip duplicates</option>
                                    <option value="rename">Rename as (2), (3)...</option>
                                    <option value="overwrite">Overwrite matching</option>
                                </select>
                            </label>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                disabled={backupBusy || !canExport}
                                onClick={handleExport}
                                className="flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                <Download className="h-3.5 w-3.5" />
                                Export JSON...
                            </button>
                            <button
                                type="button"
                                disabled={backupBusy}
                                onClick={handleImport}
                                className="flex items-center gap-1.5 rounded border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-[11px] font-medium text-neutral-200 hover:bg-neutral-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                <Upload className="h-3.5 w-3.5" />
                                Import JSON...
                            </button>
                        </div>

                        <p className="text-[10px] text-neutral-500">
                            Passwords and key passphrases stored in Windows Credential Manager are not included in backups. Re-enter them after importing on a new machine.
                        </p>

                        {backupNotice && (
                            <div className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200 break-all">
                                {backupNotice}
                            </div>
                        )}

                        {backupError && (
                            <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300 break-words">
                                {backupError}
                            </div>
                        )}
                    </section>
                </div>

                {/* Footer */}
                <div className="flex shrink-0 items-center justify-between border-t border-neutral-800 bg-neutral-950 px-4 py-3 text-xs">
                    <button
                        type="button"
                        onClick={resetSettings}
                        className="flex items-center gap-1.5 rounded border border-neutral-700 px-3 py-1.5 text-neutral-300 hover:bg-neutral-800 hover:text-white"
                    >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reset Defaults
                    </button>

                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded bg-sky-600 px-4 py-1.5 font-medium text-white hover:bg-sky-500"
                    >
                        Done
                    </button>
                </div>
            </div>
        </div>
    );
}