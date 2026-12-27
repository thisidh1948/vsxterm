import { create } from "zustand";
import type { ITheme } from "@xterm/xterm";
import type { TerminalSettings, TerminalThemePreset } from "../types/settings";

const STORAGE_KEY = "vsxterm.settings.v1";

export const TERMINAL_THEMES: TerminalThemePreset[] = [
  {
    id: "vsxterm-default",
    name: "VSXterm Dark",
    theme: {
      background: "#0d1117",
      foreground: "#e6edf3",
      cursor: "#58a6ff",
      selectionBackground: "#264f78",
      black: "#0d1117",
      red: "#ff7b72",
      green: "#3fb950",
      yellow: "#d29922",
      blue: "#58a6ff",
      magenta: "#bc8cff",
      cyan: "#39c5cf",
      white: "#b1bac4",
      brightBlack: "#6e7681",
      brightRed: "#ffa198",
      brightGreen: "#56d364",
      brightYellow: "#e3b341",
      brightBlue: "#79c0ff",
      brightMagenta: "#d2a8ff",
      brightCyan: "#56d4dd",
      brightWhite: "#f0f6fc",
    },
  },
  {
    id: "obsidian-emerald",
    name: "Obsidian Emerald",
    theme: {
      background: "#02050a",
      foreground: "#d7e2ec",
      cursor: "#34d399",
      cursorAccent: "#02050a",
      selectionBackground: "#1e3a5f",
      black: "#0f172a",
      red: "#f87171",
      green: "#22c55e",
      yellow: "#facc15",
      blue: "#60a5fa",
      magenta: "#c084fc",
      cyan: "#2dd4bf",
      white: "#e2e8f0",
      brightBlack: "#475569",
      brightRed: "#fca5a5",
      brightGreen: "#4ade80",
      brightYellow: "#fde047",
      brightBlue: "#93c5fd",
      brightMagenta: "#d8b4fe",
      brightCyan: "#5eead4",
      brightWhite: "#f8fafc",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    theme: {
      background: "#1a1b26",
      foreground: "#c0caf5",
      cursor: "#c0caf5",
      selectionBackground: "#33467c",
      black: "#15161e",
      red: "#f7768e",
      green: "#9ece6a",
      yellow: "#e0af68",
      blue: "#7aa2f7",
      magenta: "#bb9af7",
      cyan: "#7dcfff",
      white: "#a9b1d6",
      brightBlack: "#414868",
      brightRed: "#f7768e",
      brightGreen: "#9ece6a",
      brightYellow: "#e0af68",
      brightBlue: "#7aa2f7",
      brightMagenta: "#bb9af7",
      brightCyan: "#7dcfff",
      brightWhite: "#c0caf5",
    },
  },

  {
    id: "dracula",
    name: "Dracula",
    theme: {
      background: "#282a36",
      foreground: "#f8f8f2",
      cursor: "#f8f8f2",
      selectionBackground: "#44475a",
      black: "#21222c",
      red: "#ff5555",
      green: "#50fa7b",
      yellow: "#f1fa8c",
      blue: "#bd93f9",
      magenta: "#ff79c6",
      cyan: "#8be9fd",
      white: "#f8f8f2",
      brightBlack: "#6272a4",
      brightRed: "#ff6e6e",
      brightGreen: "#69ff94",
      brightYellow: "#ffffa5",
      brightBlue: "#d6acff",
      brightMagenta: "#ff92df",
      brightCyan: "#a4ffff",
      brightWhite: "#ffffff",
    },
  },
  {
    id: "one-dark",
    name: "One Dark",
    theme: {
      background: "#21252b",
      foreground: "#abb2bf",
      cursor: "#528bff",
      selectionBackground: "#3e4451",
      black: "#282c34",
      red: "#e06c75",
      green: "#98c379",
      yellow: "#e5c07b",
      blue: "#61afef",
      magenta: "#c678dd",
      cyan: "#56b6c2",
      white: "#abb2bf",
      brightBlack: "#5c6370",
      brightRed: "#e06c75",
      brightGreen: "#98c379",
      brightYellow: "#e5c07b",
      brightBlue: "#61afef",
      brightMagenta: "#c678dd",
      brightCyan: "#56b6c2",
      brightWhite: "#ffffff",
    },
  },
  {
    id: "nord",
    name: "Nord",
    theme: {
      background: "#2e3440",
      foreground: "#d8dee9",
      cursor: "#88c0d0",
      selectionBackground: "#434c5e",
      black: "#3b4252",
      red: "#bf616a",
      green: "#a3be8c",
      yellow: "#ebcb8b",
      blue: "#81a1c1",
      magenta: "#b48ead",
      cyan: "#88c0d0",
      white: "#e5e9f0",
      brightBlack: "#4c566a",
      brightRed: "#bf616a",
      brightGreen: "#a3be8c",
      brightYellow: "#ebcb8b",
      brightBlue: "#81a1c1",
      brightMagenta: "#b48ead",
      brightCyan: "#8fbcbb",
      brightWhite: "#eceff4",
    },
  },
  {
    id: "github-light",
    name: "GitHub Light",
    theme: {
      background: "#ffffff",
      foreground: "#1f2328",
      cursor: "#0969da",
      cursorAccent: "#ffffff",
      selectionBackground: "#b6e3ff",
      selectionForeground: "#1f2328",
      black: "#24292f",
      red: "#cf222e",
      green: "#116329",
      yellow: "#9a6700",
      blue: "#0969da",
      magenta: "#8250df",
      cyan: "#1b7c83",
      white: "#6e7781",
      brightBlack: "#57606a",
      brightRed: "#a40e26",
      brightGreen: "#1a7f37",
      brightYellow: "#8a5a00",
      brightBlue: "#218bff",
      brightMagenta: "#a475f9",
      brightCyan: "#3192aa",
      brightWhite: "#8c959f",
    },
  },
];

export const DEFAULT_SETTINGS: TerminalSettings = {
  themeId: "vsxterm-default",
  fontFamily: "'Cascadia Mono', 'Cascadia Code', Consolas, monospace",
  fontSize: 14,
  lineHeight: 1.0,
  cursorStyle: "block",
  cursorBlink: true,
  scrollback: 10000,
  defaultTerm: "xterm-256color",
  syntaxHighlight: true,
  localDefaultPath: "",
  localOpenExternally: false,
};

export function getThemeById(id: string): ITheme {
  return (
    TERMINAL_THEMES.find((preset) => preset.id === id)?.theme ??
    TERMINAL_THEMES[0].theme
  );
}

export function isLightColor(hex?: string): boolean {
  if (!hex) return false;
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return false;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150;
}

function loadSettings(): TerminalSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<TerminalSettings>;
    return {
      themeId:
        typeof parsed.themeId === "string" ? parsed.themeId : DEFAULT_SETTINGS.themeId,
      fontFamily:
        typeof parsed.fontFamily === "string" && parsed.fontFamily.trim()
          ? parsed.fontFamily
          : DEFAULT_SETTINGS.fontFamily,
      fontSize:
        typeof parsed.fontSize === "number"
          ? Math.min(24, Math.max(10, parsed.fontSize))
          : DEFAULT_SETTINGS.fontSize,
      lineHeight:
        typeof parsed.lineHeight === "number"
          ? Math.min(1.8, Math.max(1.0, parsed.lineHeight))
          : DEFAULT_SETTINGS.lineHeight,
      cursorStyle:
        parsed.cursorStyle === "block" ||
          parsed.cursorStyle === "underline" ||
          parsed.cursorStyle === "bar"
          ? parsed.cursorStyle
          : DEFAULT_SETTINGS.cursorStyle,
      cursorBlink:
        typeof parsed.cursorBlink === "boolean"
          ? parsed.cursorBlink
          : DEFAULT_SETTINGS.cursorBlink,
      scrollback:
        typeof parsed.scrollback === "number"
          ? Math.min(50000, Math.max(1000, parsed.scrollback))
          : DEFAULT_SETTINGS.scrollback,
      defaultTerm:
        typeof parsed.defaultTerm === "string" && parsed.defaultTerm.trim()
          ? parsed.defaultTerm
          : DEFAULT_SETTINGS.defaultTerm,
      syntaxHighlight:
        typeof parsed.syntaxHighlight === "boolean"
          ? parsed.syntaxHighlight
          : DEFAULT_SETTINGS.syntaxHighlight,
      localDefaultPath:
        typeof parsed.localDefaultPath === "string"
          ? parsed.localDefaultPath
          : DEFAULT_SETTINGS.localDefaultPath,
      localOpenExternally:
        typeof parsed.localOpenExternally === "boolean"
          ? parsed.localOpenExternally
          : DEFAULT_SETTINGS.localOpenExternally,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function persistSettings(settings: TerminalSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

interface SettingsStoreState {
  settings: TerminalSettings;
  updateSettings: (patch: Partial<TerminalSettings>) => void;
  resetSettings: () => void;
}

export const useSettingsStore = create<SettingsStoreState>((set) => ({
  settings: loadSettings(),

  updateSettings: (patch) =>
    set((s) => {
      const next = { ...s.settings, ...patch };
      persistSettings(next);
      return { settings: next };
    }),

  resetSettings: () => {
    persistSettings(DEFAULT_SETTINGS);
    set({ settings: DEFAULT_SETTINGS });
  },
}));