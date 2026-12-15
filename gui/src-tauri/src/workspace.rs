use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

#[derive(Default)]
pub struct Workspace(pub Mutex<Option<PathBuf>>);
#[derive(Serialize, Deserialize)]
pub struct Entry {
    path: String,
    directory: bool,
}
fn native_files(
    connection: &crate::NativeConnection,
    action: &str,
    arguments: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let config = connection
        .0
        .lock()
        .map_err(|_| "Connection locked")?
        .clone()
        .ok_or("Native API is not ready")?;
    reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?
        .post(format!("{}/api/local/files", config.url))
        .bearer_auth(config.key)
        .header("x-desktop-workspace-token", config.token)
        .json(&serde_json::json!({"action":action,"arguments":arguments}))
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|_| "선택 폴더의 파일에 접근하지 못했습니다.")?
        .json()
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn select_workspace(
    state: tauri::State<Workspace>,
    connection: tauri::State<crate::NativeConnection>,
) -> Result<Option<String>, String> {
    let Some(folder) = rfd::FileDialog::new()
        .set_title("프로젝트 폴더 선택")
        .pick_folder()
    else {
        return Ok(None);
    };
    let folder = folder.canonicalize().map_err(|e| e.to_string())?;
    update_backend(&connection, Some(&folder))?;
    *state.0.lock().map_err(|_| "Workspace locked")? = Some(folder.clone());
    Ok(Some(folder.to_string_lossy().into_owned()))
}
#[tauri::command]
pub fn list_workspace(
    connection: tauri::State<crate::NativeConnection>,
    path: String,
) -> Result<Vec<Entry>, String> {
    let response = native_files(
        &connection,
        "list_directory",
        serde_json::json!({"path":path}),
    )?;
    serde_json::from_value(response["entries"].clone()).map_err(|e| e.to_string())
}
#[tauri::command]
pub fn read_workspace_file(
    connection: tauri::State<crate::NativeConnection>,
    path: String,
) -> Result<String, String> {
    let response = native_files(&connection, "attach_file", serde_json::json!({"path":path}))?;
    response["content"]
        .as_str()
        .map(str::to_owned)
        .ok_or("No file content returned".into())
}
#[tauri::command]
pub fn search_workspace(
    connection: tauri::State<crate::NativeConnection>,
    query: String,
) -> Result<Vec<Entry>, String> {
    if query.trim().is_empty() {
        return Ok(vec![]);
    }
    let response = native_files(
        &connection,
        "search_files",
        serde_json::json!({"query":query,"mode":"name"}),
    )?;
    Ok(response["matches"]
        .as_array()
        .ok_or("Invalid search response")?
        .iter()
        .filter_map(|item| {
            item["path"].as_str().map(|path| Entry {
                path: path.into(),
                directory: false,
            })
        })
        .collect())
}

fn update_backend(connection: &crate::NativeConnection, path: Option<&Path>) -> Result<(), String> {
    let config = connection
        .0
        .lock()
        .map_err(|_| "Connection locked")?
        .clone()
        .ok_or("Native API is not ready")?;
    reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?
        .post(format!("{}/api/local/workspace", config.url))
        .bearer_auth(config.key)
        .header("x-desktop-workspace-token", config.token)
        .json(&serde_json::json!({"path":path.map(|p|p.to_string_lossy())}))
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub fn clear_workspace(
    state: tauri::State<Workspace>,
    connection: tauri::State<crate::NativeConnection>,
) -> Result<(), String> {
    update_backend(&connection, None)?;
    *state.0.lock().map_err(|_| "Workspace locked")? = None;
    Ok(())
}

// The IPC command is restricted to the main loopback webview by Tauri ACL.
#[tauri::command]
pub fn authorize_workspace_request(
    connection: tauri::State<crate::NativeConnection>,
) -> Result<String, String> {
    let config = connection
        .0
        .lock()
        .map_err(|_| "Connection locked")?
        .clone()
        .ok_or("Native API is not ready")?;
    let response: serde_json::Value = reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?
        .post(format!("{}/api/local/ticket", config.url))
        .bearer_auth(config.key)
        .header("x-desktop-workspace-token", config.token)
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|_| "폴더 접근 권한을 발급하지 못했습니다. 앱을 다시 실행해 주세요.")?
        .json()
        .map_err(|e| e.to_string())?;
    response["ticket"]
        .as_str()
        .map(str::to_owned)
        .ok_or("No desktop ticket returned".into())
}

#[tauri::command]
pub fn get_workspace(state: tauri::State<Workspace>) -> Result<Option<String>, String> {
    Ok(state
        .0
        .lock()
        .map_err(|_| "Workspace locked")?
        .as_ref()
        .map(|path| path.to_string_lossy().into_owned()))
}
