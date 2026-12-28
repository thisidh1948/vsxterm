export type SqlDatabaseType = "oracle" | "postgresql" | "mysql" | "mongodb";

export interface SqlConnection {
  id: string;
  name: string;
  databaseType: SqlDatabaseType;
  username: string;
  passwordSaved?: boolean;
  jdbcUrl?: string;
  hostname?: string;
  port?: number;
  databaseName?: string;
}

export interface SqlColumn {
  name: string;
  values: unknown[];
}

export interface SqlQueryResult {
  columns: string[];
  rows: unknown[][];
  affectedRows: number;
  elapsedMs: number;
}
