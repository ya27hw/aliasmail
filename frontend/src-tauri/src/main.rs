// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--export-to-phone")) {
        let Some(dir) = std::env::args_os().nth(2) else {
            std::process::exit(2);
        };
        if let Err(error) = app_lib::transfer::export_pipe(std::path::Path::new(&dir)) {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    app_lib::run();
}
