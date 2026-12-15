fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "select_workspace",
            "get_workspace",
            "authorize_workspace_request",
            "clear_workspace",
            "list_workspace",
            "search_workspace",
            "read_workspace_file",
        ]),
    ))
    .expect("Failed to generate desktop command permissions");
}
