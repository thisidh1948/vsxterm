export type SplitDirection = "row" | "column";
export type ConnectionStatus = "connecting" | "connected" | "error";
export type AuthType = "password" | "key";
export type SshStartupAction =
  | { type: "none" }
  | { type: "snippet"; snippetId: string }
  | { type: "macro"; macroId: string }
  | { type: "custom"; command: string; appendEnter: boolean };
export type SidebarTab = "sessions" | "sql" | "notes" | "sftp" | "snippets" | "local";
export type ActivityView = "workspaces" | "terminals" | "settings";

export interface SessionConnectConfig {
  kind?: "ssh" | "sql";
  savedSessionId?: string;
  authType: AuthType;
  name?: string;
  host: string;
  port: number;
  username: string;
  password?: string;
  keyPath?: string;
  keyPassphrase?: string;
  term?: string;
  databaseType?: "oracle" | "postgresql" | "mysql" | "mongodb";
  jdbcUrl?: string;
  databaseName?: string;
  startupAction?: SshStartupAction;
}

export interface SavedSession {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  keyPath?: string;
  hasSavedPassword?: boolean;
  hasSavedPassphrase?: boolean;
  term?: string;
  startupAction?: SshStartupAction;
}

export interface PaneLeaf {
  type: "leaf";
  paneId: string;
  sessionId: string;
  config: SessionConnectConfig;
}

export interface PaneSplit {
  type: "split";
  id: string;
  direction: SplitDirection;
  ratio: number;
  first: PaneNode;
  second: PaneNode;
}

export type PaneNode = PaneLeaf | PaneSplit;

export interface WorkspaceTab {
  id: string;
  title: string;
  root: PaneNode;
  activePaneId: string;
  zoomedPaneId: string | null;
  broadcastEnabled: boolean;
}

export interface PaneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutDivider {
  id: string;
  direction: SplitDirection;
  x: number;
  y: number;
  w: number;
  h: number;
  containerStart: number;
  containerSize: number;
}