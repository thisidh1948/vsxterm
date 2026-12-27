import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

function getAppWindow() {
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
}

export function WindowControls() {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    const win = getAppWindow();
    if (!win) return;

    let active = true;
    let unlisten: (() => void) | undefined;

    const syncMaximized = () => {
      win
        .isMaximized()
        .then((max) => {
          if (active) setIsMaximized(max);
        })
        .catch(() => {});
    };

    syncMaximized();
    win
      .onResized(syncMaximized)
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const handleMinimize = () => {
    getAppWindow()?.minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    getAppWindow()?.toggleMaximize().catch(() => {});
  };

  const handleClose = () => {
    getAppWindow()?.close().catch(() => {});
  };

  return (
    <div className="flex h-full shrink-0 items-stretch">
      <button
        type="button"
        onClick={handleMinimize}
        title="Minimize"
        aria-label="Minimize window"
        className="flex h-full w-11 items-center justify-center text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5h10" stroke="currentColor" strokeWidth="1" />
        </svg>
      </button>

      <button
        type="button"
        onClick={handleToggleMaximize}
        title={isMaximized ? "Restore" : "Maximize"}
        aria-label={isMaximized ? "Restore window" : "Maximize window"}
        className="flex h-full w-11 items-center justify-center text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100"
      >
        {isMaximized ? (
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M2.5 2.5V0.5h7v7H7.5"
              stroke="currentColor"
              strokeWidth="1"
            />
            <rect
              x="0.5"
              y="2.5"
              width="7"
              height="7"
              stroke="currentColor"
              strokeWidth="1"
            />
          </svg>
        ) : (
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="0.5"
              y="0.5"
              width="9"
              height="9"
              stroke="currentColor"
              strokeWidth="1"
            />
          </svg>
        )}
      </button>

      <button
        type="button"
        onClick={handleClose}
        title="Close"
        aria-label="Close window"
        className="flex h-full w-11 items-center justify-center text-neutral-400 transition-colors hover:bg-rose-600 hover:text-white"
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M0.5 0.5l9 9M9.5 0.5l-9 9"
            stroke="currentColor"
            strokeWidth="1.1"
          />
        </svg>
      </button>
    </div>
  );
}