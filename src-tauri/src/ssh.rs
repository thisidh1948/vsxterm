use crate::host_keys::{
    self, HostKeyDecision, HostKeyPromptPayload, PendingHostKeys, VerifyOutcome,
};
use russh::ChannelMsg;
use russh::client::{self, Handle};
use russh::keys::{PrivateKeyWithHashAlg, PublicKeyOrCertificate, load_secret_key};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tauri::Emitter;
use tauri::ipc::Channel;
use tokio::sync::{Mutex, mpsc, oneshot};

pub struct ClientHandler {
    pub host: String,
    pub port: u16,
    pub session_id: String,
    pub app: tauri::AppHandle,
    pub pending_host_keys: PendingHostKeys,
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = match server_public_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key,
            PublicKeyOrCertificate::Certificate(_) => {
                // Reject unvalidated SSH host certificates until CA pinning is implemented.
                return Ok(false);
            }
        };

        let (status, changed_line) = match host_keys::verify_host_key(&self.host, self.port, key) {
            VerifyOutcome::Trusted => return Ok(true),
            VerifyOutcome::Revoked { line } => {
                eprintln!(
                    "Host key for {}:{} is revoked (known_hosts line {line})",
                    self.host, self.port
                );
                return Ok(false);
            }
            VerifyOutcome::Error(msg) => {
                eprintln!(
                    "Host key check error for {}:{}: {msg}",
                    self.host, self.port
                );
                return Ok(false);
            }
            VerifyOutcome::Unknown => ("unknown", None),
            VerifyOutcome::Changed { line } => ("changed", Some(line)),
        };

        let known_hosts_path = host_keys::get_known_hosts_path()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| "~/.ssh/known_hosts".to_string());

        let request_id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel::<HostKeyDecision>();
        self.pending_host_keys
            .lock()
            .await
            .insert(request_id.clone(), tx);

        let payload = HostKeyPromptPayload {
            request_id: request_id.clone(),
            session_id: self.session_id.clone(),
            host: self.host.clone(),
            port: self.port,
            algorithm: key.algorithm().to_string(),
            fingerprint: host_keys::key_fingerprint_sha256(key),
            status: status.to_string(),
            changed_line,
            known_hosts_path,
        };

        if self.app.emit("host-key-prompt", &payload).is_err() {
            self.pending_host_keys.lock().await.remove(&request_id);
            return Ok(false);
        }

        let decision = match tokio::time::timeout(Duration::from_secs(120), rx).await {
            Ok(Ok(d)) => d,
            _ => {
                self.pending_host_keys.lock().await.remove(&request_id);
                return Ok(false);
            }
        };

        match decision {
            HostKeyDecision::Reject => Ok(false),
            HostKeyDecision::TrustOnce => Ok(true),
            HostKeyDecision::TrustAndSave => {
                let replace = status == "changed";
                if host_keys::save_host_key(&self.host, self.port, key, replace).is_err() {
                    return Ok(false);
                }
                Ok(true)
            }
        }
    }
}

pub enum PtyCommand {
    Write(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

pub struct ActiveSession {
    pub handle: Arc<Mutex<Handle<ClientHandler>>>,
    pub pty_tx: mpsc::Sender<PtyCommand>,
    pub sftp: Arc<Mutex<Option<Arc<russh_sftp::client::SftpSession>>>>,
}

pub type SessionMap = Arc<Mutex<HashMap<String, ActiveSession>>>;

#[derive(serde::Deserialize)]
pub struct ConnectParams {
    pub session_id: String,
    pub saved_session_id: Option<String>,
    pub auth_type: Option<String>, // "password" | "key"
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: Option<String>,
    pub key_path: Option<String>,
    pub key_passphrase: Option<String>,
    pub term: String,
    pub cols: u32,
    pub rows: u32,
}

fn expand_tilde(path: &str) -> String {
    if let Some(rest) = path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        if let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
            return std::path::Path::new(&home)
                .join(rest)
                .to_string_lossy()
                .to_string();
        }
    }
    path.to_string()
}

#[tauri::command]
pub async fn ssh_connect(
    params: ConnectParams,
    on_data: Channel<Vec<u8>>,
    app: tauri::AppHandle,
    sessions: tauri::State<'_, SessionMap>,
    pending_host_keys: tauri::State<'_, PendingHostKeys>,
) -> Result<(), String> {
    let mut config = client::Config::default();
    config.inactivity_timeout = Some(Duration::from_secs(3600));
    config.keepalive_interval = Some(Duration::from_secs(30));
    config.nodelay = true;
    let config = Arc::new(config);

    let handler = ClientHandler {
        host: params.host.clone(),
        port: params.port,
        session_id: params.session_id.clone(),
        app,
        pending_host_keys: pending_host_keys.inner().clone(),
    };

    let mut handle = client::connect(config, (params.host.as_str(), params.port), handler)
        .await
        .map_err(|e| format!("Connection failed: {e}"))?;

    let saved_id = params
        .saved_session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let key_path = params
        .key_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let explicit_password = params.password.as_deref().filter(|s| !s.is_empty());
    let explicit_passphrase = params.key_passphrase.as_deref().filter(|s| !s.is_empty());

    let auth_mode = params.auth_type.as_deref().unwrap_or_else(|| {
        if key_path.is_some() {
            "key"
        } else {
            "password"
        }
    });

    let auth_ok = if auth_mode == "key" {
        let raw_path = key_path.ok_or("Provide a private key file path.")?;
        let resolved_path = expand_tilde(raw_path);

        let passphrase = match explicit_passphrase {
            Some(p) => Some(p.to_string()),
            None => match saved_id {
                Some(id) => crate::secrets::load_secret(id, "passphrase")?,
                None => None,
            },
        };

        let key = load_secret_key(&resolved_path, passphrase.as_deref())
            .map_err(|e| format!("Key load failed ({resolved_path}): {e}"))?;
        let hash_alg = handle
            .best_supported_rsa_hash()
            .await
            .ok()
            .flatten()
            .flatten();
        handle
            .authenticate_publickey(
                &params.username,
                PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg),
            )
            .await
            .map_err(|e| format!("Key auth failed: {e}"))?
            .success()
    } else {
        let pw = match explicit_password {
            Some(p) => p.to_string(),
            None => match saved_id {
                Some(id) => crate::secrets::load_secret(id, "password")?
                    .ok_or("No password provided and none saved in Windows Credential Manager.")?,
                None => return Err("Provide a password or switch to Private Key auth.".into()),
            },
        };

        handle
            .authenticate_password(&params.username, &pw)
            .await
            .map_err(|e| format!("Password auth failed: {e}"))?
            .success()
    };

    if !auth_ok {
        return Err("Authentication rejected by server.".into());
    }

    let mut channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("Channel open failed: {e}"))?;

    channel
        .request_pty(false, &params.term, params.cols, params.rows, 0, 0, &[])
        .await
        .map_err(|e| format!("PTY request failed: {e}"))?;

    channel
        .request_shell(true)
        .await
        .map_err(|e| format!("Shell request failed: {e}"))?;

    let (pty_tx, mut pty_rx) = mpsc::channel::<PtyCommand>(256);
    let shared_handle = Arc::new(Mutex::new(handle));

    sessions.lock().await.insert(
        params.session_id.clone(),
        ActiveSession {
            handle: shared_handle,
            pty_tx,
            sftp: Arc::new(Mutex::new(None)),
        },
    );

    let sid = params.session_id.clone();
    let sessions_clone = sessions.inner().clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                Some(cmd) = pty_rx.recv() => match cmd {
                    PtyCommand::Write(bytes) => {
                        if channel.data(&bytes[..]).await.is_err() {
                            break;
                        }
                    }
                    PtyCommand::Resize { cols, rows } => {
                        let _ = channel.window_change(cols, rows, 0, 0).await;
                    }
                    PtyCommand::Close => {
                        let _ = channel.eof().await;
                        break;
                    }
                },
                msg = channel.wait() => match msg {
                    Some(ChannelMsg::Data { data }) => {
                        if on_data.send(data.to_vec()).is_err() {
                            break;
                        }
                    }
                    Some(ChannelMsg::ExtendedData { data, ext: 1 }) => {
                        if on_data.send(data.to_vec()).is_err() {
                            break;
                        }
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                    _ => {}
                }
            }
        }
        let _ = on_data.send(
            b"\r\n\x1b[33m[Session closed]\x1b[0m\r\n\x1b[36mPress r or R to reconnect.\x1b[0m\r\n".to_vec()
        );
        sessions_clone.lock().await.remove(&sid);
    });

    Ok(())
}

#[tauri::command]
pub async fn ssh_write(
    session_id: String,
    data: Vec<u8>,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<(), String> {
    let tx = sessions
        .lock()
        .await
        .get(&session_id)
        .map(|s| s.pty_tx.clone())
        .ok_or("Session not found")?;
    tx.send(PtyCommand::Write(data))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ssh_resize(
    session_id: String,
    cols: u32,
    rows: u32,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<(), String> {
    let tx = sessions
        .lock()
        .await
        .get(&session_id)
        .map(|s| s.pty_tx.clone())
        .ok_or("Session not found")?;
    tx.send(PtyCommand::Resize { cols, rows })
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ssh_disconnect(
    session_id: String,
    sessions: tauri::State<'_, SessionMap>,
) -> Result<(), String> {
    if let Some(active) = sessions.lock().await.remove(&session_id) {
        if let Some(sftp) = active.sftp.lock().await.take() {
            let _ = sftp.close().await;
        }
        let _ = active.pty_tx.send(PtyCommand::Close).await;
        let _ = active
            .handle
            .lock()
            .await
            .disconnect(russh::Disconnect::ByApplication, "Session closed", "en")
            .await;
    }
    Ok(())
}
