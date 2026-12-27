use russh::keys::known_hosts::{check_known_hosts_path, learn_known_hosts_path};
use russh::keys::{HashAlg, PublicKey};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::{Mutex, oneshot};

#[derive(serde::Deserialize, Clone, Copy, Debug)]
#[serde(rename_all = "snake_case")]
pub enum HostKeyDecision {
    Reject,
    TrustOnce,
    TrustAndSave,
}

#[derive(serde::Serialize, Clone)]
pub struct HostKeyPromptPayload {
    pub request_id: String,
    pub session_id: String,
    pub host: String,
    pub port: u16,
    pub algorithm: String,
    pub fingerprint: String,
    pub status: String, // "unknown" | "changed"
    pub changed_line: Option<usize>,
    pub known_hosts_path: String,
}

pub type PendingHostKeys = Arc<Mutex<HashMap<String, oneshot::Sender<HostKeyDecision>>>>;

pub enum VerifyOutcome {
    Trusted,
    Unknown,
    Changed { line: usize },
    Revoked { line: usize },
    Error(String),
}

pub fn get_known_hosts_path() -> Result<PathBuf, String> {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .map_err(|_| "Could not determine user home directory for known_hosts.".to_string())?;
    Ok(Path::new(&home).join(".ssh").join("known_hosts"))
}

pub fn format_host_port(host: &str, port: u16) -> String {
    if port == 22 {
        host.to_string()
    } else {
        format!("[{host}]:{port}")
    }
}

pub fn key_fingerprint_sha256(key: &PublicKey) -> String {
    key.fingerprint(HashAlg::Sha256).to_string()
}

fn token_matches_host(token: &str, target_host_port: &str) -> bool {
    token.eq_ignore_ascii_case(target_host_port)
}

/// Checks `@revoked` entries directly before trusting `check_known_hosts_path`.
/// (Workaround for russh 0.65.1 where `@revoked` lines are ignored when a plain entry also exists.)
fn find_revoked_line(path: &Path, host: &str, port: u16, key: &PublicKey) -> Option<usize> {
    let content = std::fs::read_to_string(path).ok()?;
    let target = format_host_port(host, port);
    let openssh = key.to_openssh().ok()?;
    let mut key_parts = openssh.split_ascii_whitespace();
    let key_alg = key_parts.next()?;
    let key_b64 = key_parts.next()?;

    for (idx, raw_line) in content.lines().enumerate() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split_ascii_whitespace();
        if parts.next() != Some("@revoked") {
            continue;
        }
        let hosts_field = match parts.next() {
            Some(h) => h,
            None => continue,
        };
        let entry_alg = match parts.next() {
            Some(a) => a,
            None => continue,
        };
        let entry_b64 = match parts.next() {
            Some(b) => b,
            None => continue,
        };

        let host_match = hosts_field
            .split(',')
            .any(|t| token_matches_host(t, &target));

        if host_match && entry_alg == key_alg && entry_b64 == key_b64 {
            return Some(idx + 1);
        }
    }
    None
}

pub fn verify_host_key(host: &str, port: u16, key: &PublicKey) -> VerifyOutcome {
    let path = match get_known_hosts_path() {
        Ok(p) => p,
        Err(msg) => return VerifyOutcome::Error(msg),
    };

    if !path.exists() {
        return VerifyOutcome::Unknown;
    }

    if let Some(line) = find_revoked_line(&path, host, port, key) {
        return VerifyOutcome::Revoked { line };
    }

    match check_known_hosts_path(host, port, key, &path) {
        Ok(true) => VerifyOutcome::Trusted,
        Ok(false) => VerifyOutcome::Unknown,
        Err(russh::keys::Error::KeyChanged { line }) => VerifyOutcome::Changed { line },
        Err(e) => VerifyOutcome::Error(format!("known_hosts check failed: {e}")),
    }
}

/// Removes matching plain entries for `host`/`[host]:port` while leaving comments,
/// markers (`@revoked`, `@cert-authority`), and unrelated hosts untouched.
fn remove_plain_host_entries(path: &Path, host: &str, port: u16) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }

    let content = std::fs::read_to_string(path)
        .map_err(|e| format!("Failed to read known_hosts: {e}"))?;
    let target = format_host_port(host, port);
    let mut kept_lines: Vec<String> = Vec::new();

    for raw_line in content.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with('@') {
            kept_lines.push(raw_line.to_string());
            continue;
        }

        let mut parts = trimmed.split_ascii_whitespace();
        let hosts_field = match parts.next() {
            Some(h) => h,
            None => {
                kept_lines.push(raw_line.to_string());
                continue;
            }
        };
        let rest_tokens: Vec<&str> = parts.collect();

        let remaining_hosts: Vec<&str> = hosts_field
            .split(',')
            .filter(|t| !token_matches_host(t, &target))
            .collect();

        if remaining_hosts.is_empty() {
            // Drop this line completely
            continue;
        } else if remaining_hosts.len() != hosts_field.split(',').count() {
            // Strip only the matching host token from a comma-separated line
            kept_lines.push(format!("{} {}", remaining_hosts.join(","), rest_tokens.join(" ")));
        } else {
            kept_lines.push(raw_line.to_string());
        }
    }

    let mut updated = kept_lines.join("\n");
    if !updated.is_empty() {
        updated.push('\n');
    }

    std::fs::write(path, updated)
        .map_err(|e| format!("Failed to update known_hosts: {e}"))
}

pub fn save_host_key(
    host: &str,
    port: u16,
    key: &PublicKey,
    replace_existing: bool,
) -> Result<(), String> {
    let path = get_known_hosts_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create .ssh directory: {e}"))?;
    }

    if replace_existing {
        remove_plain_host_entries(&path, host, port)?;
    }

    learn_known_hosts_path(host, port, key, &path)
        .map_err(|e| format!("Failed to save host key to known_hosts: {e}"))
}

#[tauri::command]
pub async fn ssh_respond_host_key(
    request_id: String,
    decision: HostKeyDecision,
    pending: tauri::State<'_, PendingHostKeys>,
) -> Result<(), String> {
    if let Some(tx) = pending.lock().await.remove(&request_id) {
        let _ = tx.send(decision);
    }
    Ok(())
}