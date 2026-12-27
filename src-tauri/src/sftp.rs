use crate::ssh::SessionMap;
use russh_sftp::client::SftpSession;
use std::path::Path;
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const CHUNK_SIZE: usize = 64 * 1024;
const PROGRESS_STEP_BYTES: u64 = 128 * 1024;

#[derive(serde::Serialize)]
pub struct RemoteEntry {
    pub name: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
}

#[derive(serde::Serialize, Clone)]
pub struct TransferProgress {
    pub transfer_id: String,
    pub done: u64,
    pub total: u64,
}

fn validate_entry_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name == "." || name == ".." {
        return Err("Invalid file or folder name.".into());
    }
    if name.contains('/') || name.contains('\\') || name.contains('\0') {
        return Err("Name cannot contain path separators or null bytes.".into());
    }
    let bytes = name.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err("Name cannot start with a Windows drive prefix.".into());
    }
    Ok(())
}

fn join_remote_path(base: &str, name: &str) -> String {
    let trimmed = base.trim_end_matches('/');
    if trimmed.is_empty() {
        format!("/{name}")
    } else {
        format!("{trimmed}/{name}")
    }
}

async fn get_sftp(session_id: &str, sessions: &SessionMap) -> Result<Arc<SftpSession>, String> {
    let (handle, sftp_slot) = {
        let guard = sessions.lock().await;
        let active = guard
            .get(session_id)
            .ok_or("SSH session not ready or closed.")?;
        (active.handle.clone(), active.sftp.clone())
    };

    let mut slot = sftp_slot.lock().await;
    if let Some(existing) = slot.as_ref() {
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
        .map_err(|e| format!("Failed to request SFTP subsystem: {e}"))?;

    let session = Arc::new(
        SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| format!("SFTP init failed: {e}"))?,
    );
    *slot = Some(session.clone());
    Ok(session)
}

#[tauri::command]
pub async fn sftp_canonicalize(
    session_id: String,
    path: String,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<String, String> {
    let sftp = get_sftp(&session_id, sessions.inner()).await?;
    sftp.canonicalize(&path)
        .await
        .map_err(|e| format!("Failed to resolve path '{path}': {e}"))
}

#[tauri::command]
pub async fn sftp_list_dir(
    session_id: String,
    path: String,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<Vec<RemoteEntry>, String> {
    let sftp = get_sftp(&session_id, sessions.inner()).await?;
    let entries = sftp
        .read_dir(&path)
        .await
        .map_err(|e| format!("Failed to list '{path}': {e}"))?;

    let mut list: Vec<RemoteEntry> = entries
        .into_iter()
        .filter_map(|e| {
            let name = e.file_name();
            if name == "." || name == ".." {
                return None;
            }
            let ft = e.file_type();
            let meta = e.metadata();
            Some(RemoteEntry {
                name,
                is_dir: ft.is_dir(),
                is_symlink: ft.is_symlink(),
                size: meta.size.unwrap_or(0),
            })
        })
        .collect();

    list.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(list)
}

#[tauri::command]
pub async fn sftp_upload(
    session_id: String,
    local_path: String,
    remote_dir: String,
    transfer_id: String,
    on_progress: Channel<TransferProgress>,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<String, String> {
    let file_name = Path::new(&local_path)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Invalid local file path.")?
        .to_string();
    validate_entry_name(&file_name)?;
    let remote_path = join_remote_path(&remote_dir, &file_name);

    let sftp = get_sftp(&session_id, sessions.inner()).await?;
    let mut local = tokio::fs::File::open(&local_path)
        .await
        .map_err(|e| format!("Failed to open local file: {e}"))?;
    let total = local.metadata().await.map(|m| m.len()).unwrap_or(0);

    let mut remote = sftp
        .create(&remote_path)
        .await
        .map_err(|e| format!("Failed to create remote file '{remote_path}': {e}"))?;

    let mut buf = vec![0u8; CHUNK_SIZE];
    let mut done: u64 = 0;
    let mut last_emit: u64 = 0;

    let _ = on_progress.send(TransferProgress {
        transfer_id: transfer_id.clone(),
        done: 0,
        total,
    });

    loop {
        let n = local
            .read(&mut buf)
            .await
            .map_err(|e| format!("Local read failed: {e}"))?;
        if n == 0 {
            break;
        }
        remote
            .write_all(&buf[..n])
            .await
            .map_err(|e| format!("Remote write failed: {e}"))?;
        done += n as u64;
        if done - last_emit >= PROGRESS_STEP_BYTES || done == total {
            last_emit = done;
            let _ = on_progress.send(TransferProgress {
                transfer_id: transfer_id.clone(),
                done,
                total,
            });
        }
    }

    remote
        .flush()
        .await
        .map_err(|e| format!("Remote flush failed: {e}"))?;
    remote
        .shutdown()
        .await
        .map_err(|e| format!("Remote close failed: {e}"))?;

    let _ = on_progress.send(TransferProgress {
        transfer_id,
        done,
        total: total.max(done),
    });

    Ok(remote_path)
}

#[tauri::command]
pub async fn sftp_download(
    session_id: String,
    remote_path: String,
    local_path: String,
    transfer_id: String,
    on_progress: Channel<TransferProgress>,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<(), String> {
    let sftp = get_sftp(&session_id, sessions.inner()).await?;
    let total = sftp
        .metadata(&remote_path)
        .await
        .ok()
        .and_then(|m| m.size)
        .unwrap_or(0);

    let mut remote = sftp
        .open(&remote_path)
        .await
        .map_err(|e| format!("Failed to open remote file '{remote_path}': {e}"))?;
    let mut local = tokio::fs::File::create(&local_path)
        .await
        .map_err(|e| format!("Failed to create local file: {e}"))?;

    let mut buf = vec![0u8; CHUNK_SIZE];
    let mut done: u64 = 0;
    let mut last_emit: u64 = 0;

    let _ = on_progress.send(TransferProgress {
        transfer_id: transfer_id.clone(),
        done: 0,
        total,
    });

    loop {
        let n = remote
            .read(&mut buf)
            .await
            .map_err(|e| format!("Remote read failed: {e}"))?;
        if n == 0 {
            break;
        }
        local
            .write_all(&buf[..n])
            .await
            .map_err(|e| format!("Local write failed: {e}"))?;
        done += n as u64;
        if done - last_emit >= PROGRESS_STEP_BYTES || (total > 0 && done == total) {
            last_emit = done;
            let _ = on_progress.send(TransferProgress {
                transfer_id: transfer_id.clone(),
                done,
                total,
            });
        }
    }

    local
        .flush()
        .await
        .map_err(|e| format!("Local flush failed: {e}"))?;

    let _ = on_progress.send(TransferProgress {
        transfer_id,
        done,
        total: total.max(done),
    });

    Ok(())
}

#[tauri::command]
pub async fn sftp_mkdir(
    session_id: String,
    parent_dir: String,
    name: String,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<String, String> {
    validate_entry_name(&name)?;
    let target = join_remote_path(&parent_dir, &name);
    let sftp = get_sftp(&session_id, sessions.inner()).await?;
    sftp.create_dir(&target)
        .await
        .map_err(|e| format!("Create folder failed: {e}"))?;
    Ok(target)
}

#[tauri::command]
pub async fn sftp_rename(
    session_id: String,
    old_path: String,
    parent_dir: String,
    new_name: String,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<String, String> {
    validate_entry_name(&new_name)?;
    let new_path = join_remote_path(&parent_dir, &new_name);
    let sftp = get_sftp(&session_id, sessions.inner()).await?;
    sftp.rename(&old_path, &new_path)
        .await
        .map_err(|e| format!("Rename failed: {e}"))?;
    Ok(new_path)
}

#[tauri::command]
pub async fn sftp_delete(
    session_id: String,
    path: String,
    is_dir: bool,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<(), String> {
    let sftp = get_sftp(&session_id, sessions.inner()).await?;
    if is_dir {
        sftp.remove_dir(&path)
            .await
            .map_err(|e| format!("Delete folder failed (must be empty): {e}"))
    } else {
        sftp.remove_file(&path)
            .await
            .map_err(|e| format!("Delete file failed: {e}"))
    }
}