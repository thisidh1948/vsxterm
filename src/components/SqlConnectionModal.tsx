import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Database, Eye, EyeOff, Plug, Save, X } from "lucide-react";
import type { SqlConnection, SqlDatabaseType } from "../types/sql";

interface Props {
  initial?: SqlConnection | null;
  onClose: () => void;
  onSave: (connection: Omit<SqlConnection, "id"> & { id?: string; password?: string }, savePassword: boolean) => void;
  onConnect: (connection: SqlConnection, password?: string) => void;
}

export function SqlConnectionModal({ initial, onClose, onSave, onConnect }: Props) {
  const [name, setName] = useState(initial?.name ?? "");
  const [databaseType, setDatabaseType] = useState<SqlDatabaseType>(initial?.databaseType ?? "postgresql");
  const [username, setUsername] = useState(initial?.username ?? "");
  const [password, setPassword] = useState("");
  const [jdbcUrl, setJdbcUrl] = useState(initial?.jdbcUrl ?? "");
  const [hostname, setHostname] = useState(initial?.hostname ?? "");
  const [port, setPort] = useState(String(initial?.port ?? (databaseType === "oracle" ? 1521 : databaseType === "mysql" ? 3306 : 5432)));
  const [databaseName, setDatabaseName] = useState(initial?.databaseName ?? "");
  const [savePassword, setSavePassword] = useState(Boolean(initial?.passwordSaved));
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!initial?.id || !initial.passwordSaved) return;
    let cancelled = false;
    void invoke<string | null>("secret_load", {
      sessionId: `sql:${initial.id}`,
      kind: "password",
    })
      .then((savedPassword) => {
        if (!cancelled && savedPassword) setPassword(savedPassword);
      })
      .catch((err) => setError(String(err)));
    return () => {
      cancelled = true;
    };
  }, [initial?.id, initial?.passwordSaved]);

  const buildConnection = (): SqlConnection => ({
    id: initial?.id ?? crypto.randomUUID(),
    name: name.trim() || `${databaseType} connection`,
    databaseType,
    username: username.trim(),
    passwordSaved: savePassword,
    jdbcUrl: jdbcUrl.trim() || undefined,
    hostname: hostname.trim() || undefined,
    port: Number(port) || undefined,
    databaseName: databaseName.trim() || undefined,
  });

  const handleSave = (connect: boolean) => {
    setError(null);
    if (!jdbcUrl.trim() && !hostname.trim()) {
      setError("Enter a JDBC URL or hostname.");
      return;
    }
    if (!jdbcUrl.trim() && databaseType !== "mongodb" && !username.trim()) {
      setError("Username is required.");
      return;
    }
    const connection = buildConnection();
    onSave(connection, savePassword);
    if (savePassword && password) {
      invoke("secret_set", { sessionId: `sql:${connection.id}`, kind: "password", value: password }).catch((err) => setError(String(err)));
    } else if (!savePassword) {
      invoke("secret_delete", { sessionId: `sql:${connection.id}`, kind: "password" }).catch((err) => setError(String(err)));
    }
    if (connect) onConnect(connection, password || undefined);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" onMouseDown={onClose}>
      <div className="w-full max-w-xl overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex h-12 items-center justify-between border-b border-neutral-800 px-4">
          <div className="flex items-center gap-2"><Database className="h-4 w-4 text-sky-400" /><span className="text-sm font-medium">{initial ? "Edit SQL Connection" : "New SQL Connection"}</span></div>
          <button type="button" onClick={onClose} className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"><X className="h-4 w-4" /></button>
        </div>
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          <label className="sm:col-span-2 text-xs text-neutral-400">Session Name<input className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 outline-none focus:border-sky-500" value={name} onChange={(e) => setName(e.target.value)} placeholder="Production Oracle" /></label>
          <label className="text-xs text-neutral-400">Database
            <select className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100" value={databaseType} onChange={(e) => { const type = e.target.value as SqlDatabaseType; setDatabaseType(type); setPort(String(type === "oracle" ? 1521 : type === "mysql" ? 3306 : type === "mongodb" ? 27017 : 5432)); }}>
              <option value="oracle">Oracle</option><option value="postgresql">PostgreSQL</option><option value="mysql">MySQL</option><option value="mongodb">MongoDB</option>
            </select>
          </label>
          <label className="text-xs text-neutral-400">Port<input className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100" value={port} onChange={(e) => setPort(e.target.value)} /></label>
          <label className="text-xs text-neutral-400 sm:col-span-2">{databaseType === "oracle" ? "Oracle connection string" : "JDBC URL"} <span className="text-neutral-600">(or use hostname fields)</span><input className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 font-mono text-xs text-neutral-100" value={jdbcUrl} onChange={(e) => setJdbcUrl(e.target.value)} placeholder={databaseType === "oracle" ? "tcps://host:2484/service" : "jdbc:postgresql://host:5432/database"} /></label>
          {databaseType === "oracle" && <div className="sm:col-span-2 rounded border border-sky-500/20 bg-sky-950/20 px-3 py-2 text-[11px] text-sky-300">Oracle supports TCP or TCPS Easy Connect strings, for example <span className="font-mono">tcps://host:1522/service</span> or <span className="font-mono">jdbc:oracle:thin://host:1522/service</span>.</div>}
          <label className="text-xs text-neutral-400">Hostname<input className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100" value={hostname} onChange={(e) => setHostname(e.target.value)} /></label>
          <label className="text-xs text-neutral-400">Database name<input className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100" value={databaseName} onChange={(e) => setDatabaseName(e.target.value)} /></label>
          <label className="text-xs text-neutral-400">Username<input className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
          <label className="text-xs text-neutral-400">Password
            <div className="relative mt-1"><input type={showPassword ? "text" : "password"} className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 pr-9 text-sm text-neutral-100" value={password} onChange={(e) => setPassword(e.target.value)} /><button type="button" onClick={() => setShowPassword((v) => !v)} className="absolute top-1/2 right-2 -translate-y-1/2 text-neutral-500">{showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div>
          </label>
          <label className="sm:col-span-2 flex items-center gap-2 text-xs text-neutral-400"><input type="checkbox" checked={savePassword} onChange={(e) => setSavePassword(e.target.checked)} />Save password securely</label>
          {error && <div className="sm:col-span-2 rounded border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">{error}</div>}
        </div>
        <div className="flex justify-end gap-2 border-t border-neutral-800 px-4 py-3">
          <button type="button" onClick={() => handleSave(false)} className="flex items-center gap-1.5 rounded border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800"><Save className="h-3.5 w-3.5" />Save</button>
          <button type="button" onClick={() => handleSave(true)} className="flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"><Plug className="h-3.5 w-3.5" />Connect</button>
        </div>
      </div>
    </div>
  );
}
