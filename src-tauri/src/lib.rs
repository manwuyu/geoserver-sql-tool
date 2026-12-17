#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![geoserver::geoserver_request, open_backup_directory])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

mod geoserver;

#[cfg(target_os = "ios")]
#[tauri::command]
fn open_backup_directory(_app: tauri::AppHandle) -> Result<(), String> {
  Err("iOS 不支持直接打开应用沙盒目录；完整备份已写入应用数据目录，可通过导出功能保存到文件。".to_string())
}

#[cfg(not(target_os = "ios"))]
#[tauri::command]
fn open_backup_directory(app: tauri::AppHandle) -> Result<(), String> {
  use tauri::Manager;

  let directory = app
    .path()
    .app_data_dir()
    .map_err(|_| "无法获取应用数据目录。".to_string())?
    .join("GeoServer SQL 工具")
    .join("backups");
  std::fs::create_dir_all(&directory).map_err(|_| "无法创建备份目录。".to_string())?;

  #[cfg(target_os = "windows")]
  let result = std::process::Command::new("explorer.exe").arg(&directory).spawn();
  #[cfg(target_os = "macos")]
  let result = std::process::Command::new("open").arg(&directory).spawn();
  #[cfg(target_os = "linux")]
  let result = std::process::Command::new("xdg-open").arg(&directory).spawn();

  result.map(|_| ()).map_err(|_| "系统文件管理器无法打开备份目录。".to_string())
}
