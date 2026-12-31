import { useEffect, useState } from "react";
import Editor from "@monaco-editor/react";
import { invoke } from "@tauri-apps/api/core";
import { Check, Loader2, Save, X } from "lucide-react";
import { useSettingsStore } from "../store/useSettingsStore";

export interface OpenFile {
  id: string;
  title: string;
  kind: "local" | "remote";
  path: string;
  sessionId?: string;
}

interface Props {
  file: OpenFile;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

function languageForPath(path: string): string {
  const name = path.toLowerCase();
  if (name.endsWith(".json")) return "json";
  if (name.endsWith(".js") || name.endsWith(".jsx")) return "javascript";
  if (name.endsWith(".ts") || name.endsWith(".tsx")) return "typescript";
  if (name.endsWith(".css") || name.endsWith(".scss")) return "css";
  if (name.endsWith(".html") || name.endsWith(".htm")) return "html";
  if (name.endsWith(".xml")) return "xml";
  if (name.endsWith(".yaml") || name.endsWith(".yml")) return "yaml";
  if (name.endsWith(".md") || name.endsWith(".markdown")) return "markdown";
  if (name.endsWith(".py")) return "python";
  if (name.endsWith(".rs")) return "rust";
  if (name.endsWith(".sh") || name.endsWith(".bash")) return "shell";
  if (name.endsWith(".sql")) return "sql";
  if (name.endsWith(".toml")) return "toml";
  if (name.endsWith(".ini") || name.endsWith(".conf")) return "ini";
  if (name.endsWith(".c") || name.endsWith(".h")) return "c";
  if (name.endsWith(".cpp") || name.endsWith(".hpp")) return "cpp";
  if (name.endsWith(".java")) return "java";
  if (name.endsWith(".php")) return "php";
  if (name.endsWith(".cs")) return "csharp";
  if (name.endsWith(".go")) return "go";
  return "plaintext";
}

export function FileEditorWorkspace({ file, onClose, onDirtyChange }: Props) {
  const terminalFontSize = useSettingsStore((s) => s.settings.fontSize);
  const terminalFontFamily = useSettingsStore((s) => s.settings.fontFamily);
  const terminalLineHeight = useSettingsStore((s) => s.settings.lineHeight);
  const [value, setValue] = useState("");
  const [original, setOriginal] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSaved(false);
    const load = file.kind === "local"
      ? invoke<string>("local_read_text_file", { path: file.path })
      : invoke<string>("sftp_read_text_file", {
          sessionId: file.sessionId,
          remotePath: file.path,
        });

    load.then((text) => {
      if (cancelled) return;
      setValue(text);
      setOriginal(text);
      onDirtyChange(false);
    }).catch((err) => {
      if (!cancelled) setError(String(err));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [file.id, file.kind, file.path, file.sessionId]);

  const save = async () => {
    if (saving || loading) return;
    setSaving(true);
    setError(null);
    try {
      if (file.kind === "local") {
        await invoke("local_write_text_file", { path: file.path, contents: value });
      } else {
        await invoke("sftp_write_text_file", {
          sessionId: file.sessionId,
          remotePath: file.path,
          contents: value,
        });
      }
      setOriginal(value);
      onDirtyChange(false);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1400);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    onDirtyChange(!loading && value !== original);
  }, [value, original, loading, onDirtyChange]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  });

  return (
    <div className="flex h-full min-h-0 flex-col bg-neutral-950">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-neutral-800 px-2">
        <span className="truncate font-mono text-[11px] text-neutral-300" title={file.path}>
          {file.path}
        </span>
        <div className="flex items-center gap-1">
          {saved && <Check className="h-3.5 w-3.5 text-emerald-400" />}
          <button
            type="button"
            title="Save (Ctrl+S)"
            disabled={saving || loading || value === original}
            onClick={() => void save()}
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-neutral-300 hover:bg-neutral-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save
          </button>
          <button type="button" title="Close" onClick={onClose} className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {error && (
        <div className="border-b border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
          {error}
        </div>
      )}
      {loading ? (
        <div className="flex flex-1 items-center justify-center text-xs text-neutral-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Loading file...
        </div>
      ) : (
        <Editor
          height="100%"
          language={languageForPath(file.path)}
          theme="vs-dark"
          value={value}
          onChange={(text) => setValue(text ?? "")}
          options={{
            automaticLayout: true,
            minimap: { enabled: false },
            fontSize: terminalFontSize,
            fontFamily: terminalFontFamily,
            lineHeight: Math.round(terminalFontSize * terminalLineHeight),
            lineNumbers: "on",
            scrollBeyondLastLine: false,
            wordWrap: "on",
            tabSize: 2,
          }}
        />
      )}
    </div>
  );
}
