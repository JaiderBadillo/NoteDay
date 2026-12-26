#[cfg(windows)]
mod notices;

#[cfg(desktop)]
use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![
        Migration {
            version: 1,
            description: "notes_and_images",
            sql: include_str!("local.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "folders_titles_trash",
            sql: include_str!("local_2.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "agenda",
            sql: include_str!("local_3.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "money",
            sql: include_str!("local_4.sql"),
            kind: MigrationKind::Up,
        },
    ];

    let builder = tauri::Builder::default();
    // First, so that a link from an email reaches the window that is already open.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));
    let builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:noteday.db", migrations)
                .build(),
        );

    #[cfg(windows)]
    let builder = builder.invoke_handler(tauri::generate_handler![notices::schedule_notices]);

    #[cfg(desktop)]
    let builder = builder
        .setup(|app| {
            if let (Some(window), Some(name)) =
                (app.get_webview_window("main"), &app.config().product_name)
            {
                window.set_title(name)?;
            }
            // The app also works without its installer, which would register the links.
            #[cfg(windows)]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                app.deep_link().register_all()?;
            }
            tauri::WebviewWindowBuilder::new(
                app,
                "widget",
                tauri::WebviewUrl::App("widget.html".into()),
            )
            .title("Tareas")
            .inner_size(350.0, 400.0)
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
