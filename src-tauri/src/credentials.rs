use tauri::Manager;

fn credential_path(app: &tauri::AppHandle, id: &str) -> Result<std::path::PathBuf, String> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err("环境标识无效。".into());
    }
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_| "无法获取应用数据目录。".to_string())?;
    Ok(root.join("credentials").join(format!("{id}.dpapi")))
}

#[cfg(windows)]
fn crypt(input: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    };
    let input_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(input.len()).map_err(|_| "凭据过长。".to_string())?,
        pbData: input.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    // DPAPI 使用当前 Windows 用户密钥；凭据文件只能由原用户解密，不写入 localStorage。
    unsafe {
        let result = if protect {
            CryptProtectData(
                &input_blob,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input_blob,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if result == 0 {
            return Err("无法使用 Windows 用户密钥加密或恢复环境密码。".into());
        }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        if !protect {
            std::ptr::write_bytes(output.pbData, 0, output.cbData as usize);
        }
        LocalFree(output.pbData as _);
        Ok(bytes)
    }
}

#[cfg(not(windows))]
fn crypt(_input: &[u8], _protect: bool) -> Result<Vec<u8>, String> {
    Err("本机记住密码目前支持 Windows；其他平台请使用加密环境导入导出。".into())
}

#[tauri::command]
pub fn save_environment_password(
    app: tauri::AppHandle,
    environment_id: String,
    base_url: String,
    username: String,
    password: String,
) -> Result<(), String> {
    let path = credential_path(&app, &environment_id)?;
    let value =
        serde_json::json!({ "baseUrl": base_url, "username": username, "password": password });
    let mut plaintext = serde_json::to_vec(&value).map_err(|_| "无法编码环境凭据。".to_string())?;
    let result = crypt(&plaintext, true);
    plaintext.fill(0);
    let encrypted = result?;
    std::fs::create_dir_all(path.parent().unwrap())
        .map_err(|_| "无法创建本机凭据目录。".to_string())?;
    let temporary = path.with_extension("tmp");
    std::fs::write(&temporary, encrypted).map_err(|_| "无法保存加密环境密码。".to_string())?;
    std::fs::rename(&temporary, &path).map_err(|_| "无法完成环境密码保存。".to_string())?;
    Ok(())
}

#[tauri::command]
pub fn load_environment_password(
    app: tauri::AppHandle,
    environment_id: String,
    base_url: String,
    username: String,
) -> Result<Option<String>, String> {
    let path = credential_path(&app, &environment_id)?;
    let encrypted = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取加密环境密码。".into()),
    };
    let mut plaintext = crypt(&encrypted, false)?;
    let value: Result<serde_json::Value, _> = serde_json::from_slice(&plaintext);
    plaintext.fill(0);
    let value = value.map_err(|_| "本机环境密码文件损坏。".to_string())?;
    if value["baseUrl"].as_str() != Some(base_url.as_str())
        || value["username"].as_str() != Some(username.as_str())
    {
        return Ok(None);
    }
    Ok(value["password"].as_str().map(str::to_owned))
}

#[cfg(all(test, windows))]
mod tests {
    use super::crypt;

    #[test]
    fn windows_user_encryption_round_trip_and_corruption_rejection() {
        let password = b"test-password-never-plain-on-disk";
        let encrypted = crypt(password, true).unwrap();
        assert!(
            !encrypted
                .windows(password.len())
                .any(|part| part == password)
        );
        assert_eq!(crypt(&encrypted, false).unwrap(), password);
        let mut corrupt = encrypted;
        let last = corrupt.len() - 1;
        corrupt[last] ^= 1;
        assert!(crypt(&corrupt, false).is_err());
    }
}
