import { Copy, Database, Pencil, Plug, Plus, Search, Trash2 } from "lucide-react";
import { useSqlStore } from "../store/useSqlStore";
import type { SqlConnection } from "../types/sql";
import { useState } from "react";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";

interface Props {
  onAdd: () => void;
  onEdit: (connection: SqlConnection) => void;
  onConnect: (connection: SqlConnection) => void;
  onDuplicate: (connection: SqlConnection) => void;
}

export function SqlConnectionsPanel({ onAdd, onEdit, onConnect, onDuplicate }: Props) {
  const { connections, removeConnection } = useSqlStore();
  const [confirmDelete, setConfirmDelete] = useState<SqlConnection | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredConnections = normalizedQuery
    ? connections.filter((connection) =>
        [
          connection.name,
          connection.databaseType,
          connection.hostname,
          connection.jdbcUrl,
        ].some((value) => value?.toLowerCase().includes(normalizedQuery))
      )
    : connections;

  const remove = (connection: SqlConnection) => {
    setConfirmDelete(connection);
  };

  const testConnection = async (connection: SqlConnection) => {
    onConnect(connection);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col p-2.5">
      <div className="mb-2.5 flex items-center gap-1">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search connections"
            className="w-full rounded border border-neutral-800 bg-neutral-950 py-1.5 pr-2 pl-8 text-xs text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-sky-500"
          />
        </div>
        <button
          type="button"
          title="Add SQL connection"
          onClick={onAdd}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-sky-400"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {filteredConnections.map((connection) => (
          <div key={connection.id} className="group flex items-center gap-2 rounded border border-transparent px-2 py-2 hover:border-neutral-800 hover:bg-neutral-900">
            <Database className="h-4 w-4 shrink-0 text-sky-500" />
            <button type="button" onClick={() => testConnection(connection)} className="min-w-0 flex-1 text-left">
              <div className="truncate text-xs text-neutral-200">{connection.name}</div>
              <div className="mt-0.5 truncate text-[10px] text-neutral-500">{connection.databaseType} · {connection.hostname || connection.jdbcUrl || "JDBC"}</div>
            </button>
            <div className="hidden items-center gap-0.5 group-hover:flex">
              <button type="button" title="Connect" onClick={() => onConnect(connection)} className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-emerald-400"><Plug className="h-3 w-3" /></button>
              <button type="button" title="Edit" onClick={() => onEdit(connection)} className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"><Pencil className="h-3 w-3" /></button>
              <button type="button" title="Duplicate" onClick={() => onDuplicate(connection)} className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-sky-400"><Copy className="h-3 w-3" /></button>
              <button
                type="button"
                title="Delete"
                onClick={(event) => {
                  event.stopPropagation();
                  remove(connection);
                }}
                className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-rose-400"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}
        {filteredConnections.length === 0 && (
          <div className="px-2 py-8 text-center">
            <Database className="mx-auto mb-2 h-5 w-5 text-neutral-700" />
            <div className="text-xs text-neutral-500">
              {connections.length === 0 ? "No SQL connections" : "No matching connections"}
            </div>
            {connections.length === 0 && (
              <button type="button" onClick={onAdd} className="mt-2 text-xs text-sky-400 hover:text-sky-300">
                Add connection
              </button>
            )}
          </div>
        )}
      </div>
      {confirmDelete && (
        <ConfirmDeleteModal
          title="Delete SQL connection"
          description={`Delete "${confirmDelete.name}"? This will also remove its saved password.`}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            removeConnection(confirmDelete.id);
            setConfirmDelete(null);
          }}
        />
      )}
    </div>
  );
}
