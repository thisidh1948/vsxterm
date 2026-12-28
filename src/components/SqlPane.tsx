import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Download, History, Play, Square, RefreshCw, Table2 } from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import Editor, { type OnMount } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import type { SessionConnectConfig } from "../types/layout";
import type { SqlQueryResult } from "../types/sql";

interface Props {
  sessionId: string;
  config: SessionConnectConfig;
  isActive: boolean;
}

function escapeExcel(value: unknown): string {
  const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

interface SqlStatement {
  text: string;
  startOffset: number;
  endOffset: number;
  startLine: number;
  endLine: number;
}

function splitSqlStatements(sql: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  const pushStatement = (start: number, end: number) => {
    let normalizedStart = start;
    while (
      normalizedStart < end &&
      /[\s;]/.test(sql[normalizedStart])
    ) {
      normalizedStart++;
    }
    const text = sql.slice(normalizedStart, end).replace(/;\s*$/, "").trim();
    if (!text) return;
    statements.push({
      text,
      startOffset: normalizedStart,
      endOffset: end,
      startLine: sql.slice(0, normalizedStart).split("\n").length,
      endLine: sql.slice(0, end).split("\n").length,
    });
  };

  let start = 0;
  let quote: "'" | '"' | "`" | null = null;
  let lineComment = false;
  let blockComment = false;
  const startsStatement =
    /^(select|insert|update|delete|merge|with|create|alter|drop|truncate|call|begin|declare|explain|show|describe|desc)\b/i;

  for (let index = 0; index < sql.length; index++) {
    const char = sql[index];
    const next = sql[index + 1];
    if (
      char === "\n" &&
      !quote &&
      !lineComment &&
      !blockComment
    ) {
      const nextLineStart = index + 1;
      const nextLineEnd = sql.indexOf("\n", nextLineStart);
      const nextLine = sql.slice(
        nextLineStart,
        nextLineEnd === -1 ? sql.length : nextLineEnd
      );
      if (
        startsStatement.test(nextLine.trim()) &&
        sql.slice(start, nextLineStart).trim().length > 0
      ) {
        pushStatement(start, index);
        start = nextLineStart;
        continue;
      }
    }
    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index++;
      }
      continue;
    }
    if (!quote && char === "-" && next === "-") {
      lineComment = true;
      index++;
      continue;
    }
    if (!quote && char === "/" && next === "*") {
      blockComment = true;
      index++;
      continue;
    }
    if (quote) {
      if (char === quote) {
        if (next === quote) {
          index++;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      continue;
    }
    if (char === ";") {
      pushStatement(start, index + 1);
      start = index + 1;
    }
  }

  pushStatement(start, sql.length);
  return statements;
}

const SQL_KEYWORDS = [
  "SELECT", "FROM", "WHERE", "JOIN", "INNER JOIN", "LEFT JOIN", "RIGHT JOIN",
  "FULL JOIN", "ON", "GROUP BY", "ORDER BY", "HAVING", "LIMIT", "OFFSET",
  "INSERT INTO", "UPDATE", "DELETE FROM", "CREATE TABLE", "ALTER TABLE",
  "DROP TABLE", "TRUNCATE", "VALUES", "AS", "AND", "OR", "NOT", "NULL",
  "DISTINCT", "UNION", "UNION ALL", "CASE", "WHEN", "THEN", "ELSE", "END",
];

export function SqlPane({ sessionId, config }: Props) {
  const storageKey = `vsxterm.sql.editor.${config.savedSessionId || sessionId}`;
  const defaultQuery = config.databaseType === "mongodb"
    ? '{ "collection": "users", "filter": {}, "limit": 100 }'
    : config.databaseType === "oracle"
      ? "SELECT 1 AS result FROM dual"
      : "SELECT 1";
  const [query, setQuery] = useState(() => {
    try {
      return localStorage.getItem(`${storageKey}.query`) || defaultQuery;
    } catch {
      return defaultQuery;
    }
  });
  const [result, setResult] = useState<SqlQueryResult | null>(() => {
    try {
      const raw = localStorage.getItem(`${storageKey}.result`);
      return raw ? JSON.parse(raw) as SqlQueryResult : null;
    } catch {
      return null;
    }
  });
  const [history, setHistory] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(`${storageKey}.history`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  });
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"connecting" | "connected" | "error">("connecting");
  const [running, setRunning] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const [editorHeight, setEditorHeight] = useState(() => {
    try {
      const stored = Number(localStorage.getItem(`${storageKey}.editorHeight`));
      return Number.isFinite(stored) && stored >= 20 ? stored : 42;
    } catch {
      return 42;
    }
  });
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const completionDisposableRef = useRef<monaco.IDisposable | null>(null);
  const runGutterDisposableRef = useRef<monaco.IDisposable | null>(null);
  const runGutterWidgetsRef = useRef<monaco.editor.IGlyphMarginWidget[]>([]);
  const runQueryRef = useRef<(statement?: string) => void>(() => {});

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(`${storageKey}.query`, query);
      } catch {
        // Ignore storage quota or privacy-mode errors.
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [storageKey, query]);

  useEffect(() => () => {
    completionDisposableRef.current?.dispose();
    runGutterDisposableRef.current?.dispose();
    const mountedEditor = editorRef.current;
    for (const widget of runGutterWidgetsRef.current) {
      mountedEditor?.removeGlyphMarginWidget(widget);
    }
    runGutterWidgetsRef.current = [];
    const editor = editorRef.current;
    for (const widget of runGutterWidgetsRef.current) {
      editor?.removeGlyphMarginWidget(widget);
    }
    runGutterWidgetsRef.current = [];
  }, []);

  useEffect(() => {
    let cancelled = false;
    const connect = async () => {
      setStatus("connecting");
      setError(null);
      try {
        let password = config.password;
        if (!password && config.savedSessionId) {
          password = await invoke<string | null>("secret_load", { sessionId: config.savedSessionId, kind: "password" }).catch(() => null) ?? undefined;
        }
        await invoke("sql_connect", {
          sessionId,
          databaseType: config.databaseType ?? "postgresql",
          username: config.username,
          password,
          jdbcUrl: config.jdbcUrl,
          hostname: config.host,
          port: config.port,
          databaseName: config.databaseName,
        });
        if (!cancelled) setStatus("connected");
      } catch (err) {
        if (!cancelled) {
          setStatus("error");
          setError(String(err));
        }
      }
    };
    connect();
    return () => {
      cancelled = true;
      invoke("sql_disconnect", { sessionId }).catch(() => {});
    };
  }, [sessionId, config]);

  const runQuery = async (statement?: string) => {
    const sql = statement?.trim() || query.trim();
    if (!sql || running) return;
    setRunning(true);
    setError(null);
    try {
      const next = await invoke<SqlQueryResult>("sql_query", { sessionId, query: sql });
      setResult(next);
      try {
        localStorage.setItem(`${storageKey}.query`, query);
        localStorage.setItem(`${storageKey}.result`, JSON.stringify(next));
      } catch {
        // Ignore storage quota or privacy-mode errors.
      }
      setHistory((current) => {
        const nextHistory = [sql, ...current.filter((item) => item !== sql)].slice(0, 20);
        try {
          localStorage.setItem(`${storageKey}.history`, JSON.stringify(nextHistory));
        } catch {
          // Ignore storage quota or privacy-mode errors.
        }
        return nextHistory;
      });
    } catch (err) {
      setError(String(err));
    } finally {
      setRunning(false);
    }
  };

  const runSelectedOrStatement = () => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    const selection = editor?.getSelection();
    if (editor && model && selection && !selection.isEmpty()) {
      const selectedText = model.getValueInRange(selection).trim();
      if (selectedText) {
        void runQuery(selectedText);
        return;
      }
    }
    void runQuery();
  };

  const stopQuery = async () => {
    try {
      await invoke("sql_cancel", { sessionId });
    } finally {
      setRunning(false);
      setError("Query stopped");
    }
  };

  const handlePaneDividerPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const pane = paneRef.current;
    if (!pane) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    const startHeight = pane.clientHeight * (editorHeight / 100);
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    let latestEditorHeight = editorHeight;
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";

    const onMove = (moveEvent: PointerEvent) => {
      const paneHeight = pane.clientHeight;
      if (!paneHeight) return;
      const toolbarHeight = 36;
      const availableHeight = Math.max(240, paneHeight - toolbarHeight);
      const nextHeight = Math.min(
        availableHeight - 140,
        Math.max(120, startHeight + (moveEvent.clientY - startY))
      );
      const percentage = (nextHeight / availableHeight) * 100;
      latestEditorHeight = Math.max(20, Math.min(75, percentage));
      setEditorHeight(latestEditorHeight);
    };

    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      try {
        localStorage.setItem(`${storageKey}.editorHeight`, String(latestEditorHeight));
      } catch {
        // Ignore storage quota or privacy-mode errors.
      }
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  runQueryRef.current = (statement?: string) => {
    void runQuery(statement);
  };

  const handleEditorMount: OnMount = (editor, monacoApi) => {
    editorRef.current = editor;
    completionDisposableRef.current?.dispose();
    runGutterDisposableRef.current?.dispose();

    monacoApi.editor.defineTheme("vsxterm-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [
        { token: "keyword.sql", foreground: "38BDF8", fontStyle: "bold" },
        { token: "string.sql", foreground: "A3E635" },
        { token: "number.sql", foreground: "FBBF24" },
        { token: "comment.sql", foreground: "737373", fontStyle: "italic" },
      ],
      colors: {
        "editor.background": "#0a0a0a",
        "editorLineNumber.foreground": "#525252",
        "editorLineNumber.activeForeground": "#a3a3a3",
        "editorCursor.foreground": "#38bdf8",
        "editor.selectionBackground": "#0369a144",
        "editor.inactiveSelectionBackground": "#0369a122",
      },
    });
    monacoApi.editor.setTheme("vsxterm-dark");

    editor.onDidChangeCursorSelection((event) => {
      setHasSelection(!event.selection.isEmpty());
    });

    editor.addAction({
      id: "vsxterm.sql.runSelection",
      label: "Run selected SQL",
      contextMenuGroupId: "navigation",
      contextMenuOrder: 1,
      keybindings: [monacoApi.KeyMod.CtrlCmd | monacoApi.KeyCode.Enter],
      run: (selectedEditor) => {
        const model = selectedEditor.getModel();
        const selection = selectedEditor.getSelection();
        if (model && selection && !selection.isEmpty()) {
          runQueryRef.current(model.getValueInRange(selection));
        } else {
          runQueryRef.current();
        }
      },
    });

    completionDisposableRef.current = monacoApi.languages.registerCompletionItemProvider("sql", {
      provideCompletionItems: (model: monaco.editor.ITextModel, position: monaco.Position) => {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const suggestions: monaco.languages.CompletionItem[] = SQL_KEYWORDS.map((keyword) => ({
          label: keyword,
          kind: monacoApi.languages.CompletionItemKind.Keyword,
          insertText: keyword,
          range,
        }));
        suggestions.push(
          {
            label: "SELECT statement",
            kind: monacoApi.languages.CompletionItemKind.Snippet,
            insertText: "SELECT ${1:*}\nFROM ${2:table_name}\nWHERE ${3:condition};",
            insertTextRules: monacoApi.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            documentation: "Insert a basic SELECT statement",
            range,
          },
          {
            label: "INSERT statement",
            kind: monacoApi.languages.CompletionItemKind.Snippet,
            insertText: "INSERT INTO ${1:table_name} (${2:columns})\nVALUES (${3:values});",
            insertTextRules: monacoApi.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            documentation: "Insert a basic INSERT statement",
            range,
          },
          {
            label: "UPDATE statement",
            kind: monacoApi.languages.CompletionItemKind.Snippet,
            insertText: "UPDATE ${1:table_name}\nSET ${2:column} = ${3:value}\nWHERE ${4:condition};",
            insertTextRules: monacoApi.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            documentation: "Insert a basic UPDATE statement",
            range,
          },
        );
        return { suggestions };
      },
    });

    editor.addCommand(monacoApi.KeyMod.CtrlCmd | monacoApi.KeyCode.Enter, () => {
      const model = editor.getModel();
      if (!model) return;
      const selection = editor.getSelection();
      if (selection && !selection.isEmpty()) {
        runQueryRef.current(model.getValueInRange(selection));
        return;
      }
      const offset = model.getOffsetAt(editor.getPosition() ?? { lineNumber: 1, column: 1 });
      const statement = splitSqlStatements(model.getValue()).find(
        (item) => offset >= item.startOffset && offset <= item.endOffset
      );
      runQueryRef.current(statement?.text);
    });

    editor.addCommand(monacoApi.KeyMod.CtrlCmd | monacoApi.KeyCode.KeyE, () => {
      const model = editor.getModel();
      if (model) runQueryRef.current(model.getValue());
    });

    const refreshRunGutter = () => {
      const model = editor.getModel();
      if (!model) return;

      for (const widget of runGutterWidgetsRef.current) {
        editor.removeGlyphMarginWidget(widget);
      }
      runGutterWidgetsRef.current = [];

      const statements = splitSqlStatements(model.getValue());
      for (const [index, statement] of statements.entries()) {
        const domNode = document.createElement("button");
        domNode.type = "button";
        domNode.className = "sql-run-gutter";
        domNode.title = `Run query ${index + 1}`;
        domNode.setAttribute("aria-label", `Run query ${index + 1}`);
        domNode.textContent = "▶";
        domNode.onmousedown = (event) => {
          event.preventDefault();
          event.stopPropagation();
          runQueryRef.current(statement.text);
        };

        const widget: monaco.editor.IGlyphMarginWidget = {
          getId: () => `vsxterm.sql.run.${statement.startOffset}`,
          getDomNode: () => domNode,
          getPosition: () => ({
            lane: monacoApi.editor.GlyphMarginLane.Left,
            zIndex: 100,
            range: new monacoApi.Range(statement.startLine, 1, statement.startLine, 1),
          }),
        };
        runGutterWidgetsRef.current.push(widget);
        editor.addGlyphMarginWidget(widget);
        editor.layoutGlyphMarginWidget(widget);
      }
    };
    refreshRunGutter();

    runGutterDisposableRef.current = editor.onDidChangeModelContent(refreshRunGutter);
  };

  const downloadExcel = async () => {
    if (!result) return;
    try {
      const path = await save({
        title: "Export SQL Results",
        defaultPath: `${config.name || "sql-results"}.xls`,
        filters: [
          { name: "Excel", extensions: ["xls"] },
          { name: "CSV", extensions: ["csv"] },
        ],
      });
      if (!path) return;
      const lines = [result.columns.map(escapeExcel).join(",")];
      result.rows.forEach((row) => lines.push(row.map(escapeExcel).join(",")));
      await invoke("local_write_text_file", {
        path,
        contents: `\ufeff${lines.join("\r\n")}`,
      });
      setError(null);
    } catch (err) {
      setError(`Excel export failed: ${String(err)}`);
    }
  };

  const rowCount = useMemo(() => result?.rows.length ?? 0, [result]);

  return (
    <div ref={paneRef} className="flex h-full min-h-0 flex-col bg-neutral-950 select-text">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-neutral-800 px-2">
        <div className="flex items-center gap-2 text-xs"><span className={`h-2 w-2 rounded-full ${status === "connected" ? "bg-emerald-400" : status === "error" ? "bg-rose-500" : "bg-amber-400 animate-pulse"}`} /><span className="font-medium">{config.name}</span></div>
        <div className="flex items-center gap-1">
          {history.length > 0 && (
            <label className="flex items-center gap-1 rounded border border-neutral-800 px-1.5 py-1 text-neutral-400">
              <History className="h-3 w-3" />
              <select
                aria-label="Query history"
                value=""
                onChange={(event) => event.target.value && setQuery(event.target.value)}
                className="max-w-36 bg-neutral-950 text-[10px] outline-none"
              >
                <option value="">History</option>
                {history.map((item, index) => (
                  <option key={`${index}-${item}`} value={item}>
                    {item.replace(/\s+/g, " ").slice(0, 50)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            disabled={running || status !== "connected"}
            onClick={runSelectedOrStatement}
            className="flex items-center gap-1 rounded-md border border-neutral-700/80 bg-neutral-800/70 px-2.5 py-1 text-[11px] font-medium text-neutral-200 hover:border-sky-500/50 hover:bg-neutral-800 hover:text-sky-300 disabled:border-neutral-800 disabled:bg-neutral-900 disabled:text-neutral-600 disabled:opacity-60"
          >
            <Play className="h-3 w-3" />
            {hasSelection ? "Run Selected" : "Run"}
            <span className="text-neutral-500">Ctrl+Enter</span>
          </button>
          {running && (
            <button
              type="button"
              onClick={() => void stopQuery()}
              className="flex items-center gap-1 rounded-md border border-rose-700/60 bg-neutral-900 px-2 py-1 text-[11px] font-medium text-rose-400 hover:border-rose-500 hover:bg-rose-950/40 hover:text-rose-300"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </button>
          )}
        </div>
      </div>
      <div
        className="flex min-h-[120px] flex-col"
        style={{ height: `${editorHeight}%`, flexShrink: 0 }}
      >
        <Editor
          height="100%"
          language="sql"
          theme="vsxterm-dark"
          value={query}
          onChange={(value) => setQuery(value ?? "")}
          onMount={handleEditorMount}
          options={{
            automaticLayout: true,
            codeLens: false,
            glyphMargin: true,
            contextmenu: true,
            minimap: { enabled: false },
            fontSize: 12,
            lineHeight: 20,
            fontFamily: "Consolas, 'Courier New', monospace",
            padding: { top: 8 },
            scrollBeyondLastLine: false,
            wordWrap: "on",
            suggestOnTriggerCharacters: true,
            quickSuggestions: true,
            renderLineHighlight: "line",
            tabSize: 2,
          }}
        />
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        title="Resize SQL editor and results"
        onPointerDown={handlePaneDividerPointerDown}
        className="group relative h-2 shrink-0 cursor-row-resize border-y border-neutral-800 bg-neutral-900/60"
      >
        <div className="absolute top-1/2 left-1/2 h-0.5 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-neutral-600 group-hover:bg-sky-400" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex h-8 shrink-0 items-center justify-between border-b border-neutral-800 px-2">
          <div className="flex items-center gap-2 text-[11px] text-neutral-400"><Table2 className="h-3.5 w-3.5" /><span>{rowCount} rows</span>{result && <span>{result.elapsedMs} ms</span>}</div>
          <div className="flex items-center gap-1">
            {error && <button type="button" onClick={() => setError(null)} className="text-[10px] text-neutral-500 hover:text-neutral-300">Dismiss</button>}
            <button type="button" disabled={!result} onClick={downloadExcel} className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-30"><Download className="h-3.5 w-3.5" />Excel</button>
          </div>
        </div>
        {error ? <div className="m-3 rounded border border-rose-500/30 bg-rose-950/30 p-3 text-xs text-rose-300">{error}</div> : (
          <div className="min-h-0 flex-1 overflow-auto">
            {result ? (
              <table className="min-w-full border-collapse text-[11px]">
                <thead className="sticky top-0 z-10 bg-neutral-900"><tr>{result.columns.map((column) => <th key={column} className="border-r border-b border-neutral-800 px-2 py-1.5 text-left font-medium text-neutral-300">{column}</th>)}</tr></thead>
                <tbody>{result.rows.map((row, rowIndex) => <tr key={rowIndex} className="hover:bg-neutral-900/70">{row.map((value, columnIndex) => <td key={columnIndex} className="max-w-80 border-r border-b border-neutral-800/70 px-2 py-1.5 align-top font-mono text-neutral-300">{value == null ? <span className="text-neutral-600">NULL</span> : typeof value === "object" ? JSON.stringify(value) : String(value)}</td>)}</tr>)}</tbody>
              </table>
            ) : <div className="flex h-full items-center justify-center text-xs text-neutral-600">{status === "connecting" ? <RefreshCw className="mr-2 h-3.5 w-3.5 animate-spin" /> : null}{status === "connecting" ? "Connecting..." : "Run a query to view results"}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
