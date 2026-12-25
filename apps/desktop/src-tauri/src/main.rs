#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::File;
use std::io::{Read, Write};
use std::process::Command;

const ALLOWED_RELEASE_PREFIX: &str =
    "https://github.com/rahulhingve/A-1-mobile-shop/releases/download/";

#[tauri::command]
async fn download_and_launch_windows_update(
    url: String,
    version_label: String,
) -> Result<String, String> {
    if !url.starts_with(ALLOWED_RELEASE_PREFIX) || !url.ends_with(".exe") {
        return Err("Untrusted update download URL blocked".to_string());
    }

    let safe_ver: String = version_label
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .take(32)
        .collect();
    let safe_ver = if safe_ver.is_empty() {
        "latest".to_string()
    } else {
        safe_ver
    };

    let dest_path = std::env::temp_dir().join(format!("mobile-shop-pos-{}-setup.exe", safe_ver));
    let dest_clone = dest_path.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let resp = ureq::get(&url)
            .set("User-Agent", "MobileShopPOS-WindowsUpdater")
            .call()
            .map_err(|e| format!("Download request failed: {}", e))?;

        let mut reader = resp.into_reader();
        let mut out = File::create(&dest_clone)
            .map_err(|e| format!("Could not create temp installer: {}", e))?;

        let mut magic = [0u8; 2];
        let mut got_magic = false;
        let mut total_bytes: usize = 0;
        let mut buf = [0u8; 32768];

        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| format!("Download read error: {}", e))?;
            if n == 0 {
                break;
            }
            if !got_magic && n >= 2 {
                magic.copy_from_slice(&buf[0..2]);
                got_magic = true;
            }
            out.write_all(&buf[0..n])
                .map_err(|e| format!("Disk write error: {}", e))?;
            total_bytes += n;
        }
        out.flush().map_err(|e| format!("Flush error: {}", e))?;

        // Verify valid Windows PE executable header ("MZ") & reasonable size
        if !got_magic || magic != [0x4D, 0x5A] || total_bytes < 100_000 {
            let _ = std::fs::remove_file(&dest_clone);
            return Err("Downloaded installer failed PE integrity check".to_string());
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Updater thread error: {}", e))??;

    Command::new(&dest_path)
        .spawn()
        .map_err(|e| format!("Failed to launch installer: {}", e))?;

    Ok(dest_path.to_string_lossy().to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![download_and_launch_windows_update])
        .run(tauri::generate_context!())
        .expect("error while running Mobile Shop POS desktop app");
}
