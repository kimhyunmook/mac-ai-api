#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod workspace;
use std::{
    process::{Child, Command},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Default)]
struct Services(Mutex<Vec<Child>>);

#[derive(Clone)]
pub struct NativeApi {
    pub url: String,
    pub key: String,
    pub token: String,
}
#[derive(Default)]
pub struct NativeConnection(pub Mutex<Option<NativeApi>>);
impl Services {
    fn stop(&self) {
        if let Ok(mut children) = self.0.lock() {
            for child in children.iter_mut().rev() {
                if child.try_wait().ok().flatten().is_some() {
                    continue;
                }
                #[cfg(unix)]
                let _ = Command::new("/bin/kill")
                    .args(["-TERM", &child.id().to_string()])
                    .status();
                let started = Instant::now();
                while started.elapsed() < Duration::from_secs(15) {
                    if child.try_wait().ok().flatten().is_some() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                let _ = child.kill();
                let _ = child.wait();
            }
            children.clear();
        }
    }
}
impl Drop for Services {
    fn drop(&mut self) {
        self.stop();
    }
}
fn wait_ready(port: u16, services: &Services) -> Result<(), Box<dyn std::error::Error>> {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(45) {
        for child in services.0.lock().unwrap().iter_mut() {
            if child.try_wait()?.is_some() {
                return Err(
                    "A local service stopped during startup; check database settings".into(),
                );
            }
        }
        if std::net::TcpStream::connect_timeout(
            &format!("127.0.0.1:{port}").parse()?,
            Duration::from_millis(200),
        )
        .is_ok()
        {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Err("Local service startup timed out".into())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "Invalid external URL")?;
    if !matches!(parsed.scheme(), "http" | "https")
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("Only public HTTP and HTTPS URLs can be opened".into());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("/usr/bin/open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|_| "Could not open the system browser".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Opening Hugging Face links requires macOS".into())
    }
}

fn main() {
    let app = tauri::Builder::default()
        .manage(Services::default())
        .manage(NativeConnection::default())
        .manage(workspace::Workspace::default())
        .invoke_handler(tauri::generate_handler![
            workspace::select_workspace,
            workspace::get_workspace,
            workspace::authorize_workspace_request,
            workspace::list_workspace,
            workspace::read_workspace_file,
            workspace::search_workspace,
            workspace::clear_workspace,
            open_external_url
        ])
        .setup(|app| {
            let result = (|| -> Result<(), Box<dyn std::error::Error>> {
                let url = if cfg!(debug_assertions) {
                    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
                    let mut settings = std::collections::HashMap::<String, String>::new();
                    if root.join(".env").exists() {
                        for item in dotenvy::from_path_iter(root.join(".env"))? {
                            let (key, value) = item?;
                            settings.insert(key, value);
                        }
                    }
                    let port = settings
                        .get("AI_API_PORT")
                        .cloned()
                        .unwrap_or_else(|| "8080".into());
                    let token = uuid::Uuid::new_v4().to_string();
                    settings.insert("DESKTOP_WORKSPACE_TOKEN".into(), token.clone());
                    *app.state::<NativeConnection>().0.lock().unwrap() = Some(NativeApi {
                        url: format!("http://127.0.0.1:{port}"),
                        key: settings
                            .get("AI_API_KEY")
                            .cloned()
                            .ok_or("AI_API_KEY is required")?,
                        token,
                    });
                    let guard = std::net::TcpListener::bind(format!("127.0.0.1:{port}"))?;
                    drop(guard);
                    app.state::<Services>().0.lock().unwrap().push(
                        Command::new(root.join("gui/node_modules/node/bin/node"))
                            .arg(root.join("server/dist/server.cjs"))
                            .current_dir(root.join("server"))
                            .env("DESKTOP_PARENT_PID", std::process::id().to_string())
                            .envs(settings)
                            .spawn()?,
                    );
                    "http://127.0.0.1:3000".to_owned()
                } else {
                    let config = app.path().app_config_dir()?;
                    std::fs::create_dir_all(&config)?;
                    let env_file = config.join(".env");
                    let mut settings = std::collections::HashMap::<String, String>::new();
                    if env_file.exists() {
                        for item in dotenvy::from_path_iter(&env_file)? {
                            let (key, value) = item?;
                            settings.insert(key, value);
                        }
                    }
                    settings
                        .entry("AI_API_KEY".into())
                        .or_insert_with(|| uuid::Uuid::new_v4().to_string());
                    settings.insert("AI_API_PORT".into(), "43128".into());
                    let token = uuid::Uuid::new_v4().to_string();
                    settings.insert("DESKTOP_WORKSPACE_TOKEN".into(), token.clone());
                    *app.state::<NativeConnection>().0.lock().unwrap() = Some(NativeApi {
                        url: "http://127.0.0.1:43128".into(),
                        key: settings["AI_API_KEY"].clone(),
                        token,
                    });
                    // Refuse an occupied port before granting IPC access to the local page.
                    let api_guard = std::net::TcpListener::bind("127.0.0.1:43128")?;
                    let gui_guard = std::net::TcpListener::bind("127.0.0.1:43127")?;
                    let runtime = app.path().resource_dir()?.join("runtime");
                    let services = app.state::<Services>();
                    drop(api_guard);
                    services.0.lock().unwrap().push(
                        Command::new(runtime.join("node"))
                            .arg(runtime.join("server.cjs"))
                            .current_dir(&runtime)
                            .env("MAC_AI_ENGINE", runtime.join("python-api/mac-ai-api"))
                            .env("DESKTOP_PARENT_PID", std::process::id().to_string())
                            .envs(&settings)
                            .spawn()?,
                    );
                    drop(gui_guard);
                    services.0.lock().unwrap().push(
                        Command::new(runtime.join("node"))
                            .arg(runtime.join("next-parent.mjs"))
                            .current_dir(runtime.join("next"))
                            .env("DESKTOP_PARENT_PID", std::process::id().to_string())
                            .envs(settings.iter().filter(|(key, _)| matches!(key.as_str(),
                                "AI_API_KEY" | "AI_API_PORT" | "AI_CONTEXT_TOKENS" | "AI_MAX_OUTPUT_TOKENS" | "AI_REQUEST_TIMEOUT_SECONDS")))
                            .env_remove("DATABASE_URL")
                            .env_remove("HUGGINGFACE_API_KEY")
                            .env_remove("DESKTOP_WORKSPACE_TOKEN")
                            .env_remove("MCP_EXTERNAL_SERVERS")
                            .env_remove("SERVICE_TOKEN")
                            .env("HOSTNAME", "127.0.0.1")
                            .env("PORT", "43127")
                            .env("NEXT_TELEMETRY_DISABLED", "1")
                            .spawn()?,
                    );
                    wait_ready(43127, &services)?;
                    "http://127.0.0.1:43127".to_owned()
                };
                let config = app
                    .state::<NativeConnection>()
                    .0
                    .lock()
                    .unwrap()
                    .clone()
                    .ok_or("Native API missing")?;
                let client = reqwest::blocking::Client::builder()
                    .no_proxy()
                    .timeout(Duration::from_secs(1))
                    .build()?;
                let started = Instant::now();
                loop {
                    for child in app.state::<Services>().0.lock().unwrap().iter_mut() {
                        if child.try_wait()?.is_some() {
                            return Err("NestJS or AI Engine stopped; check backend settings".into());
                        }
                    }
                    // /ready also probes Ollama. The dashboard must open even when inference is offline.
                    if client
                        .get(format!("{}/api/model-settings/active", config.url))
                        .bearer_auth(&config.key)
                        .send()
                        .and_then(|r| r.error_for_status())
                        .and_then(|r| r.json::<serde_json::Value>())
                        .is_ok_and(|body| body["active"].is_string())
                    {
                        break;
                    }
                    if started.elapsed() > Duration::from_secs(45) {
                        return Err("Service readiness timed out".into());
                    }
                    std::thread::sleep(Duration::from_millis(200));
                }
                let _window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                    .title("Mac AI")
                    .inner_size(1200.0, 820.0)
                    .min_inner_size(720.0, 540.0)
                    .on_navigation(move |target| target.origin().ascii_serialization() == url)
                    .build()?;
                #[cfg(target_os = "macos")]
                _window.with_webview(|view| {
                    // Tauri supplies the live WKWebView on the main thread.
                    let webview = view.inner().cast::<objc2_web_kit::WKWebView>();
                    unsafe { (*webview).setAllowsBackForwardNavigationGestures(true) };
                })?;
                Ok(())
            })();
            if let Err(error) = result {
                // Tauri panics on a setup error inside the macOS launch callback.
                app.state::<Services>().stop();
                let message = if error.downcast_ref::<std::io::Error>().is_some_and(|e| e.kind() == std::io::ErrorKind::AddrInUse) {
                    "다른 프로그램이 앱 포트를 사용 중입니다. 실행 중인 Mac AI가 있는지 확인해 주세요."
                } else if error.is::<dotenvy::Error>() {
                    "설정 파일(.env)의 형식을 확인해 주세요."
                } else {
                    "로컬 서비스를 시작하지 못했습니다. PostgreSQL 연결과 앱 설정을 확인해 주세요."
                };
                eprintln!("Mac AI: {message}");
                rfd::MessageDialog::new()
                    .set_level(rfd::MessageLevel::Error)
                    .set_title("Mac AI 시작 오류")
                    .set_description(message)
                    .show();
                app.handle().exit(1);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Unable to start Mac AI");
    app.run(|handle, event| {
        if matches!(
            event,
            tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }
        ) {
            handle.state::<Services>().stop();
        }
    });
}
