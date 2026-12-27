export interface CommandSnippet {
  id: string;
  name: string;
  command: string;
  group?: string;
  appendEnter: boolean;
}

export interface MacroStep {
  data: string;
  delayMs: number;
}

export interface TerminalMacro {
  id: string;
  name: string;
  steps: MacroStep[];
  createdAt: number;
}