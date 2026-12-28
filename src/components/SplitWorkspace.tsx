import { useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Maximize2, Minimize2, X } from "lucide-react";
import type { ITheme } from "@xterm/xterm";
import type {
  ConnectionStatus,
  LayoutDivider,
  WorkspaceTab,
} from "../types/layout";
import type { TerminalSettings } from "../types/settings";
import { computeLayout } from "../utils/layoutTree";
import { useWorkspaceStore } from "../store/useWorkspaceStore";
import { TerminalPane } from "./TerminalPane";
import { SqlPane } from "./SqlPane";

interface Props {
  tab: WorkspaceTab;
  isTabActive: boolean;
  theme: ITheme;
  fontSize: number;
  terminalSettings?: TerminalSettings;
}

export function SplitWorkspace({
  tab,
  isTabActive,
  theme,
  fontSize,
  terminalSettings,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [statuses, setStatuses] = useState<Record<string, ConnectionStatus>>({});

  const { setActivePane, closePaneInTab, resizeSplit, toggleZoom } =
    useWorkspaceStore();

  const { panes, dividers } = useMemo(() => computeLayout(tab.root), [tab.root]);
  const stablePanes = useMemo(
    () => [...panes].sort((a, b) => a.leaf.paneId.localeCompare(b.leaf.paneId)),
    [panes]
  );

  const enc = useMemo(() => new TextEncoder(), []);
  const sendBroadcastInput = (data: string) => {
    const bytes = Array.from(enc.encode(data));
    for (const p of panes) {
      invoke("ssh_write", { sessionId: p.leaf.sessionId, data: bytes }).catch(() => {});
    }
  };

  const handleDividerPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    d: LayoutDivider
  ) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);

    const onMove = (ev: PointerEvent) => {
      const box = containerRef.current?.getBoundingClientRect();
      if (!box) return;
      const pointerPct =
        d.direction === "row"
          ? ((ev.clientX - box.left) / box.width) * 100
          : ((ev.clientY - box.top) / box.height) * 100;
      const ratio = (pointerPct - d.containerStart) / d.containerSize;
      resizeSplit(tab.id, d.id, ratio);
    };

    const onUp = () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
    };

    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
  };

  const isMulti = panes.length > 1;

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden select-none">
      {stablePanes.map(({ leaf, rect }) => {
        const isActive = tab.activePaneId === leaf.paneId;
        const isZoomed = tab.zoomedPaneId === leaf.paneId;
        const isHiddenByZoom = tab.zoomedPaneId !== null && !isZoomed;
        const status = statuses[leaf.paneId] ?? "connecting";

        const dotClass =
          status === "connected"
            ? "bg-emerald-400"
            : status === "error"
            ? "bg-rose-500"
            : "bg-amber-400 animate-pulse";

        const style: React.CSSProperties = isZoomed
          ? { left: "0%", top: "0%", width: "100%", height: "100%", zIndex: 20 }
          : {
              left: `${rect.x}%`,
              top: `${rect.y}%`,
              width: `${rect.w}%`,
              height: `${rect.h}%`,
              visibility: isHiddenByZoom ? "hidden" : "visible",
              pointerEvents: isHiddenByZoom ? "none" : "auto",
            };

        return (
          <div
            key={leaf.paneId}
            style={style}
            onMouseDown={() => setActivePane(tab.id, leaf.paneId)}
            className={`split-pane group absolute flex flex-col ${
              isMulti
                ? `border ${
                    isActive && tab.broadcastEnabled
                      ? "border-amber-500/80"
                      : isActive
                      ? "border-sky-500/80"
                      : "border-neutral-800"
                  }`
                : ""
            }`}
          >
            {isMulti && (
              <div
                className={`absolute top-1.5 right-5 z-20 flex items-center gap-1 rounded border border-neutral-700/80 bg-neutral-900/90 px-1.5 py-0.5 shadow transition-opacity ${
                  isZoomed
                    ? "opacity-90 hover:opacity-100"
                    : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                }`}
              >
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
                <button
                  type="button"
                  title={
                    isZoomed
                      ? "Restore panes (Ctrl+Shift+Z)"
                      : "Maximize pane (Ctrl+Shift+Z)"
                  }
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleZoom(tab.id, leaf.paneId);
                  }}
                  className="rounded p-0.5 text-neutral-400 hover:bg-neutral-700 hover:text-white"
                >
                  {isZoomed ? (
                    <Minimize2 className="h-3 w-3" />
                  ) : (
                    <Maximize2 className="h-3 w-3" />
                  )}
                </button>
                <button
                  type="button"
                  title="Close Pane (Ctrl+Shift+W)"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    closePaneInTab(tab.id, leaf.paneId);
                  }}
                  className="rounded p-0.5 text-neutral-400 hover:bg-rose-600/80 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            <div className="min-h-0 flex-1 select-text">
              {leaf.config.kind === "sql" ? (
                <SqlPane
                  sessionId={leaf.sessionId}
                  config={leaf.config}
                  isActive={isTabActive && isActive && !isHiddenByZoom}
                />
              ) : (
                <TerminalPane
                  sessionId={leaf.sessionId}
                  config={leaf.config}
                  theme={theme}
                  fontSize={terminalSettings?.fontSize ?? fontSize}
                  fontFamily={terminalSettings?.fontFamily}
                  lineHeight={terminalSettings?.lineHeight}
                  cursorStyle={terminalSettings?.cursorStyle}
                  cursorBlink={terminalSettings?.cursorBlink}
                  scrollback={terminalSettings?.scrollback}
                  syntaxHighlight={terminalSettings?.syntaxHighlight}
                  isActive={isTabActive && isActive && !isHiddenByZoom}
                  onStatusChange={(s) =>
                    setStatuses((prev) =>
                      prev[leaf.paneId] === s ? prev : { ...prev, [leaf.paneId]: s }
                    )
                  }
                  onSendInput={tab.broadcastEnabled ? sendBroadcastInput : undefined}
                />
              )}
            </div>
          </div>
        );
      })}

      {tab.zoomedPaneId === null &&
        dividers.map((d) => (
          <div
            key={d.id}
            onPointerDown={(e) => handleDividerPointerDown(e, d)}
            style={
              d.direction === "row"
                ? { left: `${d.x}%`, top: `${d.y}%`, height: `${d.h}%` }
                : { left: `${d.x}%`, top: `${d.y}%`, width: `${d.w}%` }
            }
            className={`group absolute z-10 flex items-center justify-center ${
              d.direction === "row"
                ? "w-[6px] -translate-x-1/2 cursor-col-resize"
                : "h-[6px] -translate-y-1/2 cursor-row-resize"
            }`}
          >
            <div
              className={`bg-transparent transition-colors group-hover:bg-sky-500 ${
                d.direction === "row" ? "h-full w-[2px]" : "h-[2px] w-full"
              }`}
            />
          </div>
        ))}
    </div>
  );
}