pub mod transfer;
mod inline_images;
mod mail_link;
pub mod crypto;
pub mod db;
pub mod simplelogin;
pub mod smtp;
pub mod imap_sync;
pub mod html_check;
pub mod thread;
pub mod commands;

#[cfg(test)]
mod test_support;

use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(transfer::Receiver::default())
        .setup(|app| {
            // The database and the key that seals secrets live in the app's own data folder.
            // SCM_DATA_DIR and SCM_MASTER_KEY only override them, for development and tests.
            let app_data = app.path().app_data_dir()?;
            let db_path = db::resolve_db_path(&app_data, std::env::var("SCM_DATA_DIR").ok());
            let conn = db::open_connection(&db_path)?;
            crypto::restrict_to_owner(&db_path)?;
            let data_dir = db_path.parent().unwrap_or(app_data.as_path()).to_path_buf();
            let master_key = crypto::load_or_create_master_key(&data_dir, std::env::var("SCM_MASTER_KEY").ok())?;
            app.manage(db::AppState {
                conn: Mutex::new(conn),
                check_lock: Mutex::new(()),
                secret_box: crypto::SecretBox::new(&master_key),
                db_path,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mail_link::open_mail_link,
            transfer::begin_transfer,
            transfer::cancel_transfer,
            transfer::export_transfer,
            transfer::import_transfer,
            commands::get_session,
            commands::get_settings,
            commands::save_settings,
            commands::put_secret,
            commands::test_simplelogin,
            commands::sync_aliases,
            commands::get_aliases,
            commands::patch_alias,
            commands::get_accounts,
            commands::create_account,
            commands::update_account,
            commands::delete_account,
            commands::test_smtp,
            commands::test_imap,
            commands::resolve_recipient,
            commands::send_email,
            commands::get_sends,
            commands::get_inbox,
            commands::get_message,
            commands::restore_inline_images,
            commands::set_message_seen,
            commands::check_inbox,
            commands::list_folders,
            commands::set_folder_checked,
            commands::get_devices,
            commands::revoke_device,
            commands::alias_suggestions,
            commands::create_alias,
            commands::list_drafts,
            commands::save_draft,
            commands::delete_draft,
            commands::set_message_starred,
            commands::get_thread,
            commands::storage_usage,
            commands::move_message,
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
