import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AlertTriangle, Check, Copy, ShieldAlert, ShieldCheck, X } from "lucide-react";

interface HostKeyPrompt {
    request_id: string;
    session_id: string;
    host: string;
    port: number;
    algorithm: string;
    fingerprint: string;
    status: "unknown" | "changed";
    changed_line: number | null;
    known_hosts_path: string;
}

type Decision = "reject" | "trust_once" | "trust_and_save";

export function HostKeyModal() {
    const [queue, setQueue] = useState<HostKeyPrompt[]>([]);
    const [copiedId, setCopiedId] = useState<string | null>(null);

    const current = queue[0] ?? null;

    useEffect(() => {
        let unlisten: (() => void) | undefined;
        let disposed = false;

        listen<HostKeyPrompt>("host-key-prompt", (event) => {
            if (!disposed) {
                setQueue((prev) => [...prev, event.payload]);
            }
        })
            .then((fn) => {
                if (disposed) {
                    fn();
                } else {
                    unlisten = fn;
                }
            })
            .catch(() => { });

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, []);

    const respond = (prompt: HostKeyPrompt, decision: Decision) => {
        setQueue((prev) => prev.filter((item) => item.request_id !== prompt.request_id));
        invoke("ssh_respond_host_key", {
            requestId: prompt.request_id,
            decision,
        }).catch(() => { });
    };

    useEffect(() => {
        if (!current) return;
        const onKeyDown = (ev: KeyboardEvent) => {
            if (ev.key === "Escape") {
                ev.preventDefault();
                respond(current, "reject");
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [current]);

    if (!current) return null;

    const isChanged = current.status === "changed";
    const hostDisplay =
        current.port === 22 ? current.host : `${current.host}:${current.port}`;

    const handleCopy = () => {
        navigator.clipboard
            .writeText(current.fingerprint)
            .then(() => {
                setCopiedId(current.request_id);
                window.setTimeout(
                    () => setCopiedId((prev) => (prev === current.request_id ? null : prev)),
                    1200
                );
            })
            .catch(() => { });
    };

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-lg overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl">
                {/* Header */}
                <div
                    className={`flex items-center justify-between border-b px-4 py-3 ${isChanged
                            ? "border-rose-500/40 bg-rose-950/40"
                            : "border-neutral-800 bg-neutral-900"
                        }`}
                >
                    <div className="flex items-center gap-2 text-sm font-semibold text-neutral-100">
                        {isChanged ? (
                            <ShieldAlert className="h-4 w-4 text-rose-400" />
                        ) : (
                            <ShieldCheck className="h-4 w-4 text-sky-400" />
                        )}
                        <span>
                            {isChanged ? "WARNING: Host Key Has Changed" : "Verify Unknown Host Key"}
                        </span>
                    </div>
                    <div className="flex items-center gap-2">
                        {queue.length > 1 && (
                            <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] text-neutral-400">
                                1 of {queue.length}
                            </span>
                        )}
                        <button
                            type="button"
                            title="Reject connection"
                            onClick={() => respond(current, "reject")}
                            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="flex flex-col gap-3 p-4 text-xs text-neutral-300">
                    {isChanged ? (
                        <div className="flex items-start gap-2 rounded border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-200">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                            <div className="space-y-1">
                                <p className="font-medium">
                                    The server key for <span className="font-mono">{hostDisplay}</span> does
                                    not match the saved entry
                                    {current.changed_line ? ` (line ${current.changed_line})` : ""}.
                                </p>
                                <p className="text-[11px] text-rose-300/90">
                                    This usually happens after a server rebuild or key rotation, but it can
                                    also indicate interception. Only continue if you confirmed the new
                                    fingerprint out of band.
                                </p>
                            </div>
                        </div>
                    ) : (
                        <p className="leading-relaxed text-neutral-300">
                            The authenticity of{" "}
                            <span className="font-mono font-medium text-neutral-100">
                                {hostDisplay}
                            </span>{" "}
                            cannot be verified yet. Check the fingerprint below against your server or
                            provider console before trusting it.
                        </p>
                    )}

                    {/* Key metadata */}
                    <div className="flex flex-col gap-2 rounded border border-neutral-800 bg-neutral-950 p-3">
                        <div className="flex items-center justify-between text-[11px]">
                            <span className="text-neutral-500">Algorithm</span>
                            <span className="font-mono text-neutral-200">{current.algorithm}</span>
                        </div>
                        <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between text-[11px]">
                                <span className="text-neutral-500">SHA256 Fingerprint</span>
                                <button
                                    type="button"
                                    onClick={handleCopy}
                                    className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
                                >
                                    {copiedId === current.request_id ? (
                                        <>
                                            <Check className="h-3 w-3 text-emerald-400" />
                                            Copied
                                        </>
                                    ) : (
                                        <>
                                            <Copy className="h-3 w-3" />
                                            Copy
                                        </>
                                    )}
                                </button>
                            </div>
                            <code className="break-all rounded bg-neutral-900 px-2 py-1.5 font-mono text-[11px] text-sky-300 select-text">
                                {current.fingerprint}
                            </code>
                        </div>
                        <div className="flex flex-col gap-0.5 pt-1 text-[10px] text-neutral-500">
                            <span>Known hosts file</span>
                            <span className="truncate font-mono text-neutral-400" title={current.known_hosts_path}>
                                {current.known_hosts_path}
                            </span>
                        </div>
                    </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-800 bg-neutral-950 px-4 py-3 text-xs">
                    <button
                        type="button"
                        autoFocus={isChanged}
                        onClick={() => respond(current, "reject")}
                        className="rounded border border-neutral-700 px-3 py-1.5 text-neutral-200 hover:bg-neutral-800"
                    >
                        Reject
                    </button>

                    {!isChanged && (
                        <button
                            type="button"
                            onClick={() => respond(current, "trust_once")}
                            className="rounded border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-neutral-200 hover:bg-neutral-700"
                        >
                            Trust Once
                        </button>
                    )}

                    <button
                        type="button"
                        autoFocus={!isChanged}
                        onClick={() => respond(current, "trust_and_save")}
                        className={`rounded px-3.5 py-1.5 font-medium text-white ${isChanged
                                ? "bg-rose-600 hover:bg-rose-500"
                                : "bg-sky-600 hover:bg-sky-500"
                            }`}
                    >
                        {isChanged ? "Replace Old Key & Connect" : "Trust & Save"}
                    </button>
                </div>
            </div>
        </div>
    );
}