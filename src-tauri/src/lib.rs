use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

mod host_keys;
mod local_fs;
mod secrets;
mod sftp;
mod ssh;
mod sql;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::all().difference(StateFlags::DECORATIONS))
                .build(),
        )
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(ssh::SessionMap::default())
        .manage(sql::SqlSessionMap::default())
        .manage(host_keys::PendingHostKeys::default())
        .setup(|app| {
            if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png")) {
                for window in app.webview_windows().values() {
                    let _ = window.set_icon(icon.clone());
                }
            }
            for window in app.webview_windows().values() {
                let _ = window.set_decorations(false);
            }
            let _ = sftp::cleanup_sftp_temp_files(24 * 60 * 60);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ssh::ssh_connect,
            ssh::ssh_write,
            ssh::ssh_resize,
            ssh::ssh_disconnect,
            host_keys::ssh_respond_host_key,
            secrets::secret_set,
            secrets::secret_has,
            secrets::secret_load,
            secrets::secret_delete,
            sql::sql_connect,
            sql::sql_query,
            sql::sql_disconnect,
            sql::sql_cancel,
            sftp::sftp_canonicalize,
            sftp::sftp_list_dir,
            sftp::sftp_upload,
            sftp::sftp_download,
            sftp::sftp_read_text_file,
            sftp::sftp_write_text_file,
            sftp::sftp_open_native,
            sftp::sftp_mkdir,
            sftp::sftp_rename,
            sftp::sftp_delete,
            sftp::sftp_cleanup_temp_files,
            local_fs::local_list_drives,
            local_fs::local_resolve_dir,
            local_fs::local_list_dir,
            local_fs::local_open_in_explorer,
            local_fs::local_open_file,
            local_fs::local_create_folder,
            local_fs::local_upload_to_remote,
            local_fs::local_write_text_file,
            local_fs::local_read_text_file
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|_, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                let _ = sftp::cleanup_sftp_temp_files(0);
            }
    });
}