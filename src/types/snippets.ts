export interface CommandSnippet {
  id: string;
  name: string;
  command: string;
  hasParams: boolean;
  params: string[];
  paramHistory: string[][];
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