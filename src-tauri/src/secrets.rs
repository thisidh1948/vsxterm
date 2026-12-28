use keyring::Entry;

const SERVICE_NAME: &str = "VSXterm";

fn validate_kind(kind: &str) -> Result<&str, String> {
    match kind {
        "password" | "passphrase" => Ok(kind),
        _ => Err("Invalid secret kind (expected 'password' or 'passphrase').".into()),
    }
}

fn entry_for(session_id: &str, kind: &str) -> Result<Entry, String> {
    let valid_kind = validate_kind(kind)?;
    let account = format!("{session_id}:{valid_kind}");
    Entry::new(SERVICE_NAME, &account).map_err(|e| format!("Credential store error: {e}"))
}

pub fn save_secret(session_id: &str, kind: &str, value: &str) -> Result<(), String> {
    let entry = entry_for(session_id, kind)?;
    entry
        .set_password(value)
        .map_err(|e| format!("Failed to save credential: {e}"))
}

pub fn load_secret(session_id: &str, kind: &str) -> Result<Option<String>, String> {
    let entry = entry_for(session_id, kind)?;
    match entry.get_password() {
        Ok(val) => Ok(Some(val)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Failed to read credential: {e}")),
    }
}

pub fn remove_secret(session_id: &str, kind: &str) -> Result<(), String> {
    let entry = entry_for(session_id, kind)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Failed to delete credential: {e}")),
    }
}

#[tauri::command]
pub fn secret_set(session_id: String, kind: String, value: String) -> Result<(), String> {
    save_secret(&session_id, &kind, &value)
}

#[tauri::command]
pub fn secret_has(session_id: String, kind: String) -> Result<bool, String> {
    Ok(load_secret(&session_id, &kind)?.is_some())
}

#[tauri::command]
pub fn secret_load(session_id: String, kind: String) -> Result<Option<String>, String> {
    load_secret(&session_id, &kind)
}

#[tauri::command]
pub fn secret_delete(session_id: String, kind: String) -> Result<(), String> {
    remove_secret(&session_id, &kind)
}