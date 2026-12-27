import { useEffect, useRef, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Cpu,
  Info,
  Layers,
  Mail,
  Terminal,
  User,
  X,
} from "lucide-react";

export const APP_NAME = "VSXterm";
export const APP_VERSION = "1.0.0 (beta)";
export const APP_DEVELOPER = "Velicheti Naga Siddardha";
export const APP_EMAIL = "siddhu1948@gmail.com";

const TECH_STACK = [
  {
    label: "Framework",
    value: "Tauri",
    detail: "Lightweight native desktop shell",
    icon: Layers,
  },
  {
    label: "Backend",
    value: "Rust",
    detail: "SSH, SFTP & local filesystem",
    icon: Cpu,
  },
  {
    label: "Frontend",
    value: "TypeScript & React",
    detail: "UI components & state management",
    icon: Code2,
  },
  {
    label: "Terminal Engine",
    value: "xterm.js",
    detail: "Interactive emulator & themes",
    icon: Terminal,
  },
];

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

interface Props {
  onClose: () => void;
}

export function AboutModal({ onClose }: Props) {
  const [copiedField, setCopiedField] = useState<"email" | "info" | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [onClose]);

  const handleCopy = (field: "email" | "info", value: string) => {
    copyText(value).then((ok) => {
      if (!ok) return;
      setCopiedField(field);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
        copyTimerRef.current = null;
      }, 1500);
    });
  };

  const fullInfoText = [
    `${APP_NAME}`,
    `Version: ${APP_VERSION}`,
    `Developed by: ${APP_DEVELOPER}`,
    `Email: ${APP_EMAIL}`,
    `Stack: Tauri (Framework) · Rust (Backend) · TypeScript & React (Frontend) · xterm.js (Terminal)`,
  ].join("\n");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onMouseDown={onClose}
    >
      <div
        className="flex w-full max-w-md flex-col overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-neutral-800 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-neutral-100">
            <Info className="h-4 w-4 text-sky-400" />
            About {APP_NAME}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close about dialog"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-4 p-4 text-xs">
          {/* Brand & Version Hero */}
          <div className="flex items-center gap-3.5 rounded-md border border-neutral-800 bg-neutral-950 p-3.5">
            <img
              src="/vsxterm.png"
              alt={APP_NAME}
              className="h-12 w-12 shrink-0 rounded-md border border-neutral-800 bg-neutral-900 p-1 object-contain"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-neutral-100">
                  {APP_NAME}
                </h2>
                <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-300">
                  v{APP_VERSION}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-neutral-400">
                Fast, lightweight SSH terminal, SFTP file browser &amp; command snippet workspace.
              </p>
            </div>
          </div>

          {/* Developer Details */}
          <section className="flex flex-col gap-2">
            <div className="text-[10px] font-semibold tracking-wider text-neutral-500 uppercase">
              Developer
            </div>
            <div className="flex flex-col divide-y divide-neutral-800 rounded-md border border-neutral-800 bg-neutral-950">
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2 text-neutral-400">
                  <User className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span className="shrink-0">Author</span>
                </div>
                <span className="truncate font-medium text-neutral-100">
                  {APP_DEVELOPER}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2 text-neutral-400">
                  <Mail className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span className="shrink-0">Email</span>
                </div>
                <div className="flex min-w-0 items-center gap-1.5">
                  <a
                    href={`mailto:${APP_EMAIL}`}
                    className="truncate font-mono text-[11px] text-sky-400 hover:underline"
                  >
                    {APP_EMAIL}
                  </a>
                  <button
                    type="button"
                    title="Copy email address"
                    onClick={() => handleCopy("email", APP_EMAIL)}
                    className="shrink-0 rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
                  >
                    {copiedField === "email" ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Tech Stack */}
          <section className="flex flex-col gap-2">
            <div className="text-[10px] font-semibold tracking-wider text-neutral-500 uppercase">
              Built With
            </div>
            <div className="grid grid-cols-2 gap-2">
              {TECH_STACK.map(({ label, value, detail, icon: Icon }) => (
                <div
                  key={label}
                  className="flex flex-col gap-0.5 rounded-md border border-neutral-800 bg-neutral-950 px-2.5 py-2"
                >
                  <div className="flex items-center gap-1.5 text-[10px] text-neutral-500">
                    <Icon className="h-3 w-3 shrink-0 text-sky-400" />
                    <span>{label}</span>
                  </div>
                  <div className="font-medium text-neutral-100">{value}</div>
                  <div className="text-[10px] text-neutral-500">{detail}</div>
                </div>
              ))}
            </div>
          </section>

          <p className="text-center text-[10px] text-neutral-500">
            &copy; 2026 {APP_DEVELOPER} &middot; Beta release &mdash; feedback &amp; bug reports welcome.
          </p>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between border-t border-neutral-800 bg-neutral-950 px-4 py-3 text-xs">
          <button
            type="button"
            onClick={() => handleCopy("info", fullInfoText)}
            className="flex items-center gap-1.5 rounded border border-neutral-700 px-3 py-1.5 text-neutral-300 hover:bg-neutral-800 hover:text-neutral-100"
          >
            {copiedField === "info" ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Info
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded bg-sky-600 px-4 py-1.5 font-medium text-white hover:bg-sky-500"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}