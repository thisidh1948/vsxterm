import { useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Channel, invoke } from "@tauri-apps/api/core";
import "@xterm/xterm/css/xterm.css";
import { useSnippetStore } from "../store/useSnippetStore";
import {
  createSyntaxHighlighter,
  type SyntaxHighlighter,
} from "../utils/syntaxHighlighter";
import type { ConnectionStatus, SessionConnectConfig } from "../types/layout";
import type { CursorStyle } from "../types/settings";
import { useTerminalCwdStore } from "../store/useTerminalCwdStore";
import { createCwdTracker } from "../utils/cwdTracker";

interface Props {
  sessionId: string;
  config: SessionConnectConfig;
  theme?: ITheme;
  fontSize?: number;
  fontFamily?: string;
  lineHeight?: number;
  cursorStyle?: CursorStyle;
  cursorBlink?: boolean;
  scrollback?: number;
  syntaxHighlight?: boolean;
  isActive?: boolean;
  onStatusChange?: (status: ConnectionStatus) => void;
  onSendInput?: (data: string) => void;
}

interface CopyToast {
  text: string;
  isError: boolean;
}

const DEFAULT_THEME: ITheme = {
  background: "#0d1117",
  foreground: "#e6edf3",
  cursor: "#58a6ff",
  selectionBackground: "#264f78",
}

const DEFAULT_FONT_FAMILY =
  "'Cascadia Mono', 'Cascadia Code', Consolas, monospace";

function normalizeTheme(theme: ITheme): ITheme {
  return {
    ...theme,
    cursorAccent: theme.cursorAccent ?? theme.background ?? "#0d1117",
  };
}

function copyViaExecCommand(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.left = "0";
  ta.style.width = "1px";
  ta.style.height = "1px";
  ta.style.padding = "0";
  ta.style.border = "none";
  ta.style.outline = "none";
  ta.style.boxShadow = "none";
  ta.style.background = "transparent";
  ta.style.opacity = "0.01";
  ta.style.userSelect = "text";
  ta.style.setProperty("-webkit-user-select", "text");
  document.body.appendChild(ta);

  try {
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch (err) {
    console.error("execCommand copy failed:", err);
    return false;
  } finally {
    document.body.removeChild(ta);
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  // Attempt synchronously first while WebView2 transient user activation is active.
  if (copyViaExecCommand(text)) {
    return true;
  }

  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    console.error("navigator.clipboard.writeText failed:", err);
    return false;
  }
}

export function TerminalPane({
  sessionId,
  config,
  theme = DEFAULT_THEME,
  fontSize = 14,
  fontFamily = DEFAULT_FONT_FAMILY,
  lineHeight = 1.0,
  cursorStyle = "block",
  cursorBlink = true,
  scrollback = 10000,
  syntaxHighlight = true,
  isActive = false,
  onStatusChange,
  onSendInput,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const highlighterRef = useRef<SyntaxHighlighter | null>(null);
  const hasMountedRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  const [copyToast, setCopyToast] = useState<CopyToast | null>(null);

  const configRef = useRef(config);
  const statusRef = useRef(onStatusChange);
  const sendInputRef = useRef(onSendInput);
  const isActiveRef = useRef(isActive);
  const initOptionsRef = useRef({
    theme,
    fontSize,
    fontFamily,
    lineHeight,
    cursorStyle,
    cursorBlink,
    scrollback,
    syntaxHighlight,
  });

  configRef.current = config;
  statusRef.current = onStatusChange;
  sendInputRef.current = onSendInput;
  isActiveRef.current = isActive;
  initOptionsRef.current = {
    theme,
    fontSize,
    fontFamily,
    lineHeight,
    cursorStyle,
    cursorBlink,
    scrollback,
    syntaxHighlight,
  };

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let cancelled = false;

    const flashToast = (text: string, isError = false) => {
      if (cancelled) return;
      setCopyToast({ text, isError });
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setCopyToast(null);
        toastTimerRef.current = null;
      }, isError ? 2200 : 1200);
    };

    const opts = initOptionsRef.current;
    const term = new Terminal({
      cursorBlink: opts.cursorBlink,
      cursorStyle: opts.cursorStyle,
      cursorInactiveStyle: opts.cursorStyle === "block" ? "outline" : opts.cursorStyle,
      fontFamily: opts.fontFamily,
      fontSize: opts.fontSize,
      lineHeight: opts.lineHeight,
      theme: normalizeTheme(opts.theme),
      scrollback: opts.scrollback,
    });
    termRef.current = term;

    const highlighter = createSyntaxHighlighter(opts.syntaxHighlight);
    highlighterRef.current = highlighter;
    const decoder = new TextDecoder("utf-8", { fatal: false });

    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    term.loadAddon(new SearchAddon());
    term.loadAddon(new WebLinksAddon());
    term.open(container);

    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // Falls back to DOM renderer if WebGL2 isn't available or hits context limit
    }

    const performCopy = (text: string, restoreFocus = true) => {
      if (!text) return;
      copyToClipboard(text).then((ok) => {
        if (ok) {
          flashToast(`Copied (${text.length} chars)`);
        } else {
          flashToast("Copy failed", true);
        }
      });
      if (restoreFocus) {
        term.focus();
      }
    };

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== "keydown") return true;

      const lower = ev.key.toLowerCase();

      // Let Windows OS shortcuts (including Win+V clipboard history) pass through untouched
      if (ev.metaKey || ev.key === "Meta") {
        return false;
      }

      // Let workspace split/focus/settings shortcuts bubble cleanly to App.tsx
      if (ev.ctrlKey && ev.shiftKey && ["d", "e", "z", "b", "w", "t"].includes(lower)) {
        return false;
      }
      if (ev.ctrlKey && !ev.shiftKey && ev.key === ",") {
        return false;
      }
      if (ev.altKey && ev.key.startsWith("Arrow")) {
        return false;
      }

      // Ctrl+C copies when text is selected; otherwise sends SIGINT (^C) to SSH
      if (ev.ctrlKey && !ev.shiftKey && !ev.altKey && lower === "c" && term.hasSelection()) {
        ev.preventDefault();
        performCopy(term.getSelection());
        return false;
      }

      // Ctrl+V: return false WITHOUT ev.preventDefault() so WebView2 fires its native
      // paste event into xterm's textarea (handles both Ctrl+V and Win+V clipboard picks).
      if (ev.ctrlKey && !ev.shiftKey && !ev.altKey && lower === "v") {
        return false;
      }

      // Ctrl+Shift+C: copy active selection
      if (ev.ctrlKey && ev.shiftKey && !ev.altKey && lower === "c") {
        const sel = term.getSelection();
        if (sel) {
          ev.preventDefault();
          performCopy(sel);
        }
        return false;
      }

      // Ctrl+Shift+V: paste from clipboard (preventDefault avoids double-pasting)
      if (ev.ctrlKey && ev.shiftKey && !ev.altKey && lower === "v") {
        ev.preventDefault();
        navigator.clipboard
          .readText()
          .then((txt) => {
            if (txt) term.paste(txt);
          })
          .catch(() => { });
        return false;
      }

      return true;
    });

    // Left-click drag (plus double/triple click word/line select) to auto-copy on release
    let isLeftDown = false;
    let didLeftDrag = false;
    let leftStartX = 0;
    let leftStartY = 0;
    let leftClickDetail = 1;
    let latestSelection = "";
    let selectionChangedDuringPress = false;
    let fallbackCheckTimer: number | null = null;

    const selSub = term.onSelectionChange(() => {
      const cur = term.getSelection();
      if (cur) {
        latestSelection = cur;
        if (isLeftDown) {
          selectionChangedDuringPress = true;
        }
      } else {
        latestSelection = "";
      }
    });

    const isScrollbarClick = (ev: MouseEvent): boolean => {
      const viewport = container.querySelector(".xterm-viewport") as HTMLElement | null;
      if (!viewport || viewport.offsetWidth <= viewport.clientWidth) return false;
      const rect = viewport.getBoundingClientRect();
      return ev.clientX >= rect.left + viewport.clientWidth && ev.clientX <= rect.right;
    };

    const onContextMenu = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (isScrollbarClick(ev)) return;

      term.focus();
      navigator.clipboard
        .readText()
        .then((txt) => {
          if (!cancelled && txt) {
            term.paste(txt);
          }
        })
        .catch((err) => {
          console.error("Right-click paste failed:", err);
          flashToast("Paste failed", true);
        });
    };

    const stopLeftDragListeners = () => {
      window.removeEventListener("mousemove", onWindowMouseMove);
      window.removeEventListener("mouseup", onWindowMouseUp, false);
    };

    const onWindowMouseMove = (ev: MouseEvent) => {
      if (!isLeftDown) return;
      if (
        !didLeftDrag &&
        Math.hypot(ev.clientX - leftStartX, ev.clientY - leftStartY) >= 3
      ) {
        didLeftDrag = true;
      }
    };

    // Bubble phase on window so xterm's document mouseup handler commits selection first
    const onWindowMouseUp = (ev: MouseEvent) => {
      if (!isLeftDown || ev.button !== 0) return;
      stopLeftDragListeners();

      const shouldCopy =
        didLeftDrag ||
        leftClickDetail >= 2 ||
        ev.shiftKey ||
        selectionChangedDuringPress;
      const hadSelectionChange = selectionChangedDuringPress;
      const capturedLatest = latestSelection;

      isLeftDown = false;
      didLeftDrag = false;
      selectionChangedDuringPress = false;

      if (!shouldCopy) return;

      const immediate = term.getSelection() || (hadSelectionChange ? capturedLatest : "");
      if (immediate) {
        performCopy(immediate, true);
        return;
      }

      if (fallbackCheckTimer !== null) {
        window.clearTimeout(fallbackCheckTimer);
      }
      fallbackCheckTimer = window.setTimeout(() => {
        fallbackCheckTimer = null;
        if (cancelled) return;
        const delayed = term.getSelection();
        if (delayed) {
          performCopy(delayed, true);
        }
      }, 0);
    };

    const onMouseDown = (ev: MouseEvent) => {
      if (ev.button !== 0 || isScrollbarClick(ev)) return;

      // Do NOT preventDefault/stopPropagation so xterm.js handles native selection,
      // auto-scroll, double/triple-click word/line select, and wrapped lines.
      isLeftDown = true;
      didLeftDrag = false;
      selectionChangedDuringPress = false;
      leftStartX = ev.clientX;
      leftStartY = ev.clientY;
      leftClickDetail = ev.detail;

      window.addEventListener("mousemove", onWindowMouseMove);
      window.addEventListener("mouseup", onWindowMouseUp, false);
    };

    // Restore textarea focus when returning from Windows overlays like Win+V
    const onWindowFocus = () => {
      if (
        isActiveRef.current &&
        (document.activeElement === document.body ||
          (document.activeElement && container.contains(document.activeElement)))
      ) {
        term.focus();
      }
    };

    container.addEventListener("contextmenu", onContextMenu);
    container.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("focus", onWindowFocus);

    const enc = new TextEncoder();
    let reconnectAvailable = false;
    let reconnecting = false;

    function reconnect() {
      if (cancelled) return;
      reconnectAvailable = false;
      reconnecting = true;
      term.writeln(`\r\n\x1b[36mReconnecting...\x1b[0m`);
      connect();
    }

    const printReconnectPrompt = () => {
      reconnectAvailable = true;
      term.writeln(`\r\n\x1b[36mPress r or R to reconnect.\x1b[0m`);
      term.focus();
    };

    const inputSub = term.onData((str) => {
      useSnippetStore.getState().captureKeystroke(str);
      if (reconnectAvailable && !reconnecting && (str === "r" || str === "R")) {
        void reconnect();
        return;
      }
      if (sendInputRef.current) {
        sendInputRef.current(str);
      } else {
        invoke("ssh_write", {
          sessionId,
          data: Array.from(enc.encode(str)),
        }).catch(() => { });
      }
    });

    const safeFit = (): boolean => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return false;
      fit.fit();
      return true;
    };

    const ro = new ResizeObserver(() => {
      if (!safeFit()) return;
      invoke("ssh_resize", {
        sessionId,
        cols: term.cols,
        rows: term.rows,
      }).catch(() => { });
    });
    ro.observe(container);

    const cwdTracker = createCwdTracker((cwd, source) => {
      useTerminalCwdStore.getState().setCwd(sessionId, cwd, source);
    });

    const writeStartupData = async (data: string) => {
      if (!data) return;
      await invoke("ssh_write", {
        sessionId,
        data: Array.from(enc.encode(data)),
      }).catch((err) => {
        term.writeln(`\r\n\x1b[31mStartup command failed: ${String(err)}\x1b[0m`);
      });
    };

    const runStartupAction = (action: SessionConnectConfig["startupAction"]) => {
      if (!action || action.type === "none") return;

      if (action.type === "snippet") {
        const snippet = useSnippetStore.getState().snippets.find(
          (item) => item.id === action.snippetId
        );
        if (!snippet) {
          term.writeln(`\r\n\x1b[33mStartup snippet no longer exists.\x1b[0m`);
          return;
        }
        window.setTimeout(() => {
          if (cancelled) return;
          let command = snippet.command;
          if (snippet.hasParams) {
            const values = snippet.paramHistory?.[0] ?? [];
            snippet.params.forEach((param, index) => {
              command = command.split(`\${${param}}`).join(values[index] ?? "");
            });
          }
          void writeStartupData(command + (snippet.appendEnter ? "\r" : ""));
        }, 250);
        return;
      }

      if (action.type === "custom") {
        window.setTimeout(() => {
          if (cancelled) return;
          const normalizedCommand = action.command.replace(/\r?\n/g, "\r");
          void writeStartupData(
            normalizedCommand + (action.appendEnter ? "\r" : "")
          );
        }, 250);
        return;
      }

      const macro = useSnippetStore.getState().macros.find(
        (item) => item.id === action.macroId
      );
      if (!macro) {
        term.writeln(`\r\n\x1b[33mStartup macro no longer exists.\x1b[0m`);
        return;
      }
      void (async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
        for (const step of macro.steps) {
          if (cancelled) return;
          await writeStartupData(step.data);
          if (step.delayMs > 0) {
            await new Promise((resolve) => window.setTimeout(resolve, step.delayMs));
          }
        }
      })();
    };

    function connect() {
      const cfg = configRef.current;
      statusRef.current?.("connecting");
      term.writeln(`\r\n\x1b[36mConnecting to ${cfg.username}@${cfg.host}:${cfg.port}...\x1b[0m`);

      const onData = new Channel<number[]>();
      onData.onmessage = (bytes) => {
        if (cancelled) return;
        const decoded = decoder.decode(new Uint8Array(bytes), { stream: true });
        const inAlt = term.buffer.active.type === "alternate";
        cwdTracker.process(decoded, inAlt);
        term.write(highlighter.process(decoded, inAlt));
        if (decoded.includes("[Session closed]") || decoded.includes("Press r or R to reconnect")) {
          reconnectAvailable = true;
          reconnecting = false;
          statusRef.current?.("error");
          term.focus();
        }
      };

      invoke("ssh_connect", {
        params: {
          session_id: sessionId,
          saved_session_id: cfg.savedSessionId ?? null,
          auth_type: cfg.authType ?? null,
          host: cfg.host,
          port: cfg.port,
          username: cfg.username,
          password: cfg.password ?? null,
          key_path: cfg.keyPath ?? null,
          key_passphrase: cfg.keyPassphrase ?? null,
          term: cfg.term || "xterm-256color",
          cols: term.cols,
          rows: term.rows,
        },
        onData,
      })
        .then(() => {
          if (!cancelled) {
            reconnectAvailable = false;
            reconnecting = false;
            statusRef.current?.("connected");
            term.writeln(`\x1b[32m✓ Connected.\x1b[0m`);
            term.focus();
            runStartupAction(cfg.startupAction);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            reconnecting = false;
            statusRef.current?.("error");
            term.writeln(`\r\n\x1b[31mError: ${String(err)}\x1b[0m`);
            printReconnectPrompt();
          }
        });
    }

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      safeFit();
      connect();
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (fallbackCheckTimer !== null) {
        window.clearTimeout(fallbackCheckTimer);
        fallbackCheckTimer = null;
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      stopLeftDragListeners();
      container.removeEventListener("contextmenu", onContextMenu);
      container.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("focus", onWindowFocus);
      useTerminalCwdStore.getState().clearCwd(sessionId);
      selSub.dispose();
      ro.disconnect();
      inputSub.dispose();
      hasMountedRef.current = false;
      fitRef.current = null;
      highlighterRef.current = null;
      termRef.current = null;
      invoke("ssh_disconnect", { sessionId }).catch(() => { });
      term.dispose();
    };
  }, [sessionId]);

  useEffect(() => {
    highlighterRef.current?.setEnabled(syntaxHighlight);
  }, [syntaxHighlight]);

  useEffect(() => {
    const term = termRef.current;
    const container = hostRef.current;
    if (!term || !container) return;

    term.options.theme = normalizeTheme(theme);
    term.options.fontSize = fontSize;
    term.options.fontFamily = fontFamily;
    term.options.lineHeight = lineHeight;
    term.options.cursorStyle = cursorStyle;
    term.options.cursorBlink = cursorBlink;
    term.options.cursorInactiveStyle = cursorStyle === "block" ? "outline" : cursorStyle;
    term.options.scrollback = scrollback;

    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }

    (term as Terminal & { clearTextureAtlas?: () => void }).clearTextureAtlas?.();

    if (container.clientWidth > 0 && container.clientHeight > 0) {
      fitRef.current?.fit();
      invoke("ssh_resize", {
        sessionId,
        cols: term.cols,
        rows: term.rows,
      }).catch(() => { });
    }

    if (term.rows > 0) {
      term.refresh(0, term.rows - 1);
    }
  }, [
    sessionId,
    theme,
    fontSize,
    fontFamily,
    lineHeight,
    cursorStyle,
    cursorBlink,
    scrollback,
  ]);

  useEffect(() => {
    if (isActive) {
      termRef.current?.focus();
    }
  }, [isActive]);

  return (
    <div className="terminal-host relative h-full w-full overflow-hidden">
      <div
        ref={hostRef}
        style={{
          backgroundColor: theme.background ?? "#0d1117",
          boxSizing: "border-box",
          padding: "6px",
        }}
        className="h-full w-full overflow-hidden select-text"
      />
      {copyToast && (
        <div
          className={`pointer-events-none absolute top-2 right-3 z-30 rounded border px-2 py-0.5 text-[10px] font-medium shadow ${copyToast.isError
            ? "border-rose-500/40 bg-rose-950/90 text-rose-200"
            : "border-sky-500/40 bg-neutral-900/90 text-sky-300"
            }`}
        >
          {copyToast.text}
        </div>
      )}
    </div>
  );
}