use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use crate::ssh::SessionMap;
use russh_sftp::client::SftpSession;
use std::io::Read;
use std::sync::Arc;
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;

#[derive(serde::Serialize, Clone)]
pub struct LocalEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_ms: Option<u64>,
    pub readonly: bool,
}

#[derive(serde::Serialize, Clone)]
pub struct LocalDirListing {
    pub current_path: String,
    pub parent_path: Option<String>,
    pub entries: Vec<LocalEntry>,
    pub used_fallback: bool,
    pub fallback_reason: Option<String>,
}

#[derive(serde::Serialize, Clone)]
pub struct LocalResolveResult {
    pub path: String,
    pub used_fallback: bool,
    pub fallback_reason: Option<String>,
}

/// Strips Windows verbatim (`\\?\` / `\\?\UNC\`) prefixes for clean UI and Explorer compatibility.
fn clean_path_display(path: &Path) -> String {
    let raw = path.to_string_lossy().to_string();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw
    }
}

fn expand_tilde(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed == "~" {
        if let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
            return PathBuf::from(home);
        }
    } else if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        if let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
            return Path::new(&home).join(rest);
        }
    }
    PathBuf::from(trimmed)
}

fn is_dir_accessible(path: &Path) -> bool {
    path.is_dir() && std::fs::read_dir(path).is_ok()
}

fn default_accessible_dir() -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(up) = std::env::var("USERPROFILE") {
        if !up.trim().is_empty() {
            candidates.push(PathBuf::from(up));
        }
    }
    if let (Ok(drive), Ok(path)) = (std::env::var("HOMEDRIVE"), std::env::var("HOMEPATH")) {
        let combined = format!("{drive}{path}");
        if !combined.trim().is_empty() {
            candidates.push(PathBuf::from(combined));
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            candidates.push(PathBuf::from(home));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(public_dir) = std::env::var("PUBLIC") {
            if !public_dir.trim().is_empty() {
                candidates.push(PathBuf::from(public_dir));
            }
        }
        candidates.push(PathBuf::from(r"C:\"));
    }

    #[cfg(not(target_os = "windows"))]
    {
        candidates.push(PathBuf::from("/"));
    }

    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd);
    }

    for candidate in candidates {
        if is_dir_accessible(&candidate) {
            return Ok(candidate);
        }
    }

    Err("No accessible default directory could be found on this machine.".into())
}

fn resolve_dir_sync(preferred: Option<&str>) -> Result<LocalResolveResult, String> {
    let raw = preferred.map(str::trim).unwrap_or("");
    if raw.is_empty() {
        let fallback = default_accessible_dir()?;
        return Ok(LocalResolveResult {
            path: clean_path_display(&fallback),
            used_fallback: false,
            fallback_reason: None,
        });
    }

    let candidate = expand_tilde(raw);
    if is_dir_accessible(&candidate) {
        let resolved = if candidate.is_absolute() {
            candidate
        } else {
            std::fs::canonicalize(&candidate).unwrap_or(candidate)
        };
        return Ok(LocalResolveResult {
            path: clean_path_display(&resolved),
            used_fallback: false,
            fallback_reason: None,
        });
    }

    let reason = if !candidate.exists() {
        format!("Configured folder does not exist: {raw}")
    } else if !candidate.is_dir() {
        format!("Configured path is not a folder: {raw}")
    } else {
        format!("Access denied to configured folder: {raw}")
    };

    let fallback = default_accessible_dir()?;
    Ok(LocalResolveResult {
        path: clean_path_display(&fallback),
        used_fallback: true,
        fallback_reason: Some(reason),
    })
}

fn read_dir_sync(
    target: &Path,
    used_fallback: bool,
    fallback_reason: Option<String>,
) -> Result<LocalDirListing, String> {
    let iter = std::fs::read_dir(target)
        .map_err(|e| format!("Cannot open {}: {e}", clean_path_display(target)))?;

    let mut entries: Vec<LocalEntry> = Vec::new();
    for item in iter {
        let Ok(entry) = item else { continue };
        let entry_path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let meta = entry.metadata().ok();

        let is_dir = meta
            .as_ref()
            .map(|m| m.is_dir())
            .unwrap_or_else(|| entry_path.is_dir());
        let size = if is_dir {
            0
        } else {
            meta.as_ref().map(|m| m.len()).unwrap_or(0)
        };
        let modified_ms = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64);
        let readonly = meta
            .as_ref()
            .map(|m| m.permissions().readonly())
            .unwrap_or(false);

        entries.push(LocalEntry {
            name,
            path: clean_path_display(&entry_path),
            is_dir,
            size,
            modified_ms,
            readonly,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let parent_path = target.parent().map(clean_path_display);

    Ok(LocalDirListing {
        current_path: clean_path_display(target),
        parent_path,
        entries,
        used_fallback,
        fallback_reason,
    })
}

fn spawn_open_target(target: &Path, reveal_file: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        let display = clean_path_display(target);
        if reveal_file && target.is_file() {
            if display.contains('"') {
                return Err("Path contains an unsupported quote character.".into());
            }
            std::process::Command::new("explorer.exe")
                .raw_arg(format!("/select,\"{display}\""))
                .spawn()
                .map_err(|e| format!("Failed to open File Explorer: {e}"))?;
        } else {
            let open_dir = if target.is_dir() {
                target
            } else {
                target.parent().unwrap_or(target)
            };
            let dir_display = clean_path_display(open_dir);
            std::process::Command::new("explorer.exe")
                .arg(&dir_display)
                .spawn()
                .map_err(|e| format!("Failed to open File Explorer: {e}"))?;
        }
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        if reveal_file && target.is_file() {
            cmd.arg("-R");
        }
        cmd.arg(target)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = reveal_file;
        let open_dir = if target.is_dir() {
            target
        } else {
            target.parent().unwrap_or(target)
        };
        std::process::Command::new("xdg-open")
            .arg(open_dir)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
pub async fn local_list_drives() -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(|| {
        #[cfg(target_os = "windows")]
        {
            let mut drives = Vec::new();
            for letter in b'C'..=b'Z' {
                let root = format!(r"{}:\", letter as char);
                if Path::new(&root).is_dir() {
                    drives.push(root);
                }
            }
            drives
        }
        #[cfg(not(target_os = "windows"))]
        {
            vec!["/".to_string()]
        }
    })
    .await
    .map_err(|e| format!("Drive lookup failed: {e}"))
}

#[tauri::command]
pub async fn local_resolve_dir(
    preferred: Option<String>,
) -> Result<LocalResolveResult, String> {
    tokio::task::spawn_blocking(move || resolve_dir_sync(preferred.as_deref()))
        .await
        .map_err(|e| format!("Path resolve task failed: {e}"))?
}

#[tauri::command]
pub async fn local_list_dir(
    path: Option<String>,
    fallback_to_default: Option<bool>,
) -> Result<LocalDirListing, String> {
    let allow_fallback = fallback_to_default.unwrap_or(true);

    tokio::task::spawn_blocking(move || {
        let raw = path.as_deref().map(str::trim).unwrap_or("");
        if raw.is_empty() || allow_fallback {
            let resolved = resolve_dir_sync(if raw.is_empty() { None } else { Some(raw) })?;
            return read_dir_sync(
                Path::new(&resolved.path),
                resolved.used_fallback,
                resolved.fallback_reason,
            );
        }

        let target = expand_tilde(raw);
        let abs_target = if target.is_absolute() {
            target
        } else {
            std::fs::canonicalize(&target).unwrap_or(target)
        };
        if !abs_target.exists() {
            return Err(format!("Folder does not exist: {raw}"));
        }
        if !abs_target.is_dir() {
            return Err(format!("Not a folder: {raw}"));
        }
        read_dir_sync(&abs_target, false, None)
    })
    .await
    .map_err(|e| format!("Directory read task failed: {e}"))?
}

#[tauri::command]
pub async fn local_open_in_explorer(
    path: Option<String>,
    reveal_file: Option<bool>,
) -> Result<(), String> {
    let reveal = reveal_file.unwrap_or(false);

    tokio::task::spawn_blocking(move || {
        let raw = path.as_deref().map(str::trim).unwrap_or("");
        let target = if raw.is_empty() {
            default_accessible_dir()?
        } else {
            let candidate = expand_tilde(raw);
            if reveal && candidate.is_file() {
                candidate
            } else if is_dir_accessible(&candidate) {
                candidate
            } else if reveal {
                return Err(format!("File does not exist: {raw}"));
            } else {
                default_accessible_dir()?
            }
        };

        let abs = if target.is_absolute() {
            target
        } else {
            std::fs::canonicalize(&target).unwrap_or(target)
        };
        spawn_open_target(&abs, reveal)
    })
    .await
    .map_err(|e| format!("Open Explorer task failed: {e}"))?
}

#[tauri::command]
pub async fn local_open_file(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let target = expand_tilde(&path);
        if !target.exists() {
            return Err(format!("Path does not exist: {}", path.trim()));
        }
        let display = clean_path_display(&target);

        #[cfg(target_os = "windows")]
        {
            std::process::Command::new("explorer.exe")
                .arg(&display)
                .spawn()
                .map_err(|e| format!("Failed to open path: {e}"))?;
            Ok(())
        }

        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open")
                .arg(&display)
                .spawn()
                .map_err(|e| format!("Failed to open path: {e}"))?;
            Ok(())
        }

        #[cfg(all(unix, not(target_os = "macos")))]
        {
            std::process::Command::new("xdg-open")
                .arg(&display)
                .spawn()
                .map_err(|e| format!("Failed to open path: {e}"))?;
            Ok(())
        }
    })
    .await
    .map_err(|e| format!("Open file task failed: {e}"))?
}

#[tauri::command]
pub async fn local_create_folder(parent: String, name: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let trimmed = name.trim();
        if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
            return Err("Enter a valid folder name.".into());
        }
        if trimmed
            .chars()
            .any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        {
            return Err("Folder name contains invalid Windows characters.".into());
        }

        let new_path = expand_tilde(&parent).join(trimmed);
        std::fs::create_dir(&new_path)
            .map_err(|e| format!("Failed to create folder: {e}"))?;
        Ok(clean_path_display(&new_path))
    })
    .await
    .map_err(|e| format!("Create folder task failed: {e}"))?
}

#[derive(serde::Serialize, Clone)]
pub struct UploadResult {
    pub local_path: String,
    pub remote_path: String,
    pub file_name: String,
    pub bytes_uploaded: u64,
}

async fn get_or_init_sftp(
    session_id: &str,
    sessions: &SessionMap,
) -> Result<Arc<SftpSession>, String> {
    let (handle, sftp_slot) = {
        let guard = sessions.lock().await;
        let active = guard
            .get(session_id)
            .ok_or_else(|| "Active SSH session not found or disconnected.".to_string())?;
        (active.handle.clone(), active.sftp.clone())
    };

    let mut slot_guard = sftp_slot.lock().await;
    if let Some(existing) = slot_guard.as_ref() {
        return Ok(existing.clone());
    }

    let channel = {
        let h = handle.lock().await;
        h.channel_open_session()
            .await
            .map_err(|e| format!("Failed to open SFTP channel: {e}"))?
    };

    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| format!("Failed to start SFTP subsystem: {e}"))?;

    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("Failed to initialize SFTP session: {e}"))?;

    let arc = Arc::new(sftp);
    *slot_guard = Some(arc.clone());
    Ok(arc)
}

async fn resolve_remote_dir(
    sftp: &SftpSession,
    raw_dir: Option<&str>,
) -> Result<String, String> {
    let trimmed = raw_dir.map(str::trim).unwrap_or("");
    let raw_target = if trimmed.is_empty() || trimmed == "~" {
        sftp.canonicalize(".")
            .await
            .map_err(|e| format!("Failed to resolve remote home directory: {e}"))?
    } else if let Some(rest) = trimmed.strip_prefix("~/") {
        let home = sftp
            .canonicalize(".")
            .await
            .map_err(|e| format!("Failed to resolve remote home directory: {e}"))?;
        let base = home.trim_end_matches('/');
        if base.is_empty() {
            format!("/{rest}")
        } else {
            format!("{base}/{rest}")
        }
    } else {
        trimmed.to_string()
    };

    let normalized = if raw_target == "/" {
        "/".to_string()
    } else {
        let stripped = raw_target.trim_end_matches('/');
        if stripped.is_empty() {
            "/".to_string()
        } else {
            stripped.to_string()
        }
    };

    let meta = sftp
        .metadata(normalized.as_str())
        .await
        .map_err(|e| format!("Remote directory inaccessible ({normalized}): {e}"))?;
    if !meta.is_dir() {
        return Err(format!("Remote target is not a directory: {normalized}"));
    }

    Ok(normalized)
}

#[tauri::command]
pub async fn local_upload_to_remote(
    session_id: String,
    local_path: String,
    remote_dir: Option<String>,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<UploadResult, String> {
    let source = expand_tilde(&local_path);
    let source_meta = std::fs::metadata(&source)
        .map_err(|e| format!("Cannot read local file {}: {e}", clean_path_display(&source)))?;
    if !source_meta.is_file() {
        return Err("Only files can be uploaded directly.".into());
    }

    let file_name = source
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "Invalid local file name.".to_string())?;
    if file_name.is_empty() || file_name.contains('/') || file_name.contains('\0') {
        return Err("File name contains characters not supported for SFTP upload.".into());
    }

    let sftp = get_or_init_sftp(&session_id, sessions.inner()).await?;
    let target_dir = resolve_remote_dir(&sftp, remote_dir.as_deref()).await?;
    let remote_path = if target_dir == "/" {
        format!("/{file_name}")
    } else {
        format!("{target_dir}/{file_name}")
    };

    let mut remote_file = sftp
        .create(remote_path.as_str())
        .await
        .map_err(|e| format!("Failed to create remote file {remote_path}: {e}"))?;

    let (tx, mut rx) = mpsc::channel::<Result<Vec<u8>, String>>(8);
    let source_for_task = source.clone();
    let reader_task = tokio::task::spawn_blocking(move || {
        let mut f = match std::fs::File::open(&source_for_task) {
            Ok(file) => file,
            Err(e) => {
                let _ = tx.blocking_send(Err(format!("Failed to open local file: {e}")));
                return;
            }
        };

        let mut buf = vec![0u8; 256 * 1024];
        loop {
            match f.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if tx.blocking_send(Ok(buf[..n].to_vec())).is_err() {
                        break;
                    }
                }
                Err(e) => {
                    let _ = tx.blocking_send(Err(format!("Local read error: {e}")));
                    break;
                }
            }
        }
    });

    let mut bytes_uploaded: u64 = 0;
    let mut upload_err: Option<String> = None;

    while let Some(chunk_res) = rx.recv().await {
        match chunk_res {
            Ok(chunk) => {
                if let Err(e) = remote_file.write_all(&chunk).await {
                    upload_err = Some(format!("Upload write failed ({remote_path}): {e}"));
                    break;
                }
                bytes_uploaded += chunk.len() as u64;
            }
            Err(msg) => {
                upload_err = Some(msg);
                break;
            }
        }
    }

    drop(rx);
    let _ = reader_task.await;

    if let Some(err_msg) = upload_err {
        let _ = remote_file.shutdown().await;
        return Err(err_msg);
    }

    remote_file
        .flush()
        .await
        .map_err(|e| format!("Upload flush failed ({remote_path}): {e}"))?;
    remote_file
        .shutdown()
        .await
        .map_err(|e| format!("Upload close failed ({remote_path}): {e}"))?;

    Ok(UploadResult {
        local_path: clean_path_display(&source),
        remote_path,
        file_name,
        bytes_uploaded,
    })
}

const MAX_IMPORT_BYTES: u64 = 10 * 1024 * 1024;

#[tauri::command]
pub async fn local_write_text_file(path: String, contents: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let target = expand_tilde(&path);
        if let Some(parent) = target.parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create parent folder: {e}"))?;
            }
        }
        std::fs::write(&target, contents.as_bytes())
            .map_err(|e| format!("Failed to write {}: {e}", clean_path_display(&target)))
    })
    .await
    .map_err(|e| format!("File write task failed: {e}"))?
}

#[tauri::command]
pub async fn local_read_text_file(path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let target = expand_tilde(&path);
        let meta = std::fs::metadata(&target)
            .map_err(|e| format!("Cannot read {}: {e}", clean_path_display(&target)))?;
        if !meta.is_file() {
            return Err("Selected path is not a file.".into());
        }
        if meta.len() > MAX_IMPORT_BYTES {
            return Err("Backup file is too large (max 10 MB).".into());
        }
        std::fs::read_to_string(&target)
            .map_err(|e| format!("Failed to read {}: {e}", clean_path_display(&target)))
    })
    .await
    .map_err(|e| format!("File read task failed: {e}"))?
}