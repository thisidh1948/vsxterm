import type { ITheme } from "@xterm/xterm";

export type CursorStyle = "block" | "underline" | "bar";

export interface TerminalThemePreset {
  id: string;
  name: string;
  theme: ITheme;
}

export interface TerminalSettings {
  themeId: string;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  scrollback: number;
  defaultTerm: string;
  syntaxHighlight: boolean;
  localDefaultPath: string;
  localOpenExternally: boolean;
}