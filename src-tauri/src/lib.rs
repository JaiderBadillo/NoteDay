#[cfg(desktop)]
use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![Migration {
        version: 1,
        description: "notes_and_images",
        sql: include_str!("local.sql"),
        kind: MigrationKind::Up,
    }];

    let builder = tauri::Builder::default().plugin(
        tauri_plugin_sql::Builder::default()
            .add_migrations("sqlite:noteday.db", migrations)
            .build(),
    );

    #[cfg(desktop)]
    let builder = builder
        .setup(|app| {
            tauri::WebviewWindowBuilder::new(
                app,
                "widget",
                tauri::WebviewUrl::App("widget.html".into()),
            )
            .title("Tareas")
            .inner_size(260.0, 220.0)
            .decorations(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // The tasks window alone must not keep the app running.
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        });

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
