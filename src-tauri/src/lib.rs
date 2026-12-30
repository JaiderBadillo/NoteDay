#[cfg(windows)]
mod behind;
mod excel;
#[cfg(windows)]
mod notices;
#[cfg(windows)]
mod old_name;
#[cfg(windows)]
mod startup;
#[cfg(windows)]
mod tasks_window;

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
        Migration {
            version: 5,
            description: "payments",
            sql: include_str!("local_5.sql"),
            kind: MigrationKind::Up,
        },
    ];

    let context = tauri::generate_context!();
    // Before anything opens the new folder.
    #[cfg(windows)]
    if let (Some(roaming), Some(local)) = (std::env::var_os("APPDATA"), std::env::var_os("LOCALAPPDATA"))
        && let Err(e) = old_name::bring_data(roaming.as_ref(), local.as_ref(), &context.config().identifier)
    {
        eprintln!("the data of the old name was not copied: {e}");
    }

    let builder = tauri::Builder::default();
    // First, so that a link from a notice reaches the window that is already open.
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        // Windows may start the tasks when the app is already open.
        if !args.iter().any(|a| a == startup::TASKS_ONLY) {
            tasks_window::open_main(app);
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
    let builder = builder.invoke_handler(tauri::generate_handler![notices::schedule_notices, excel::money_xlsx, startup::starts_with_windows, startup::set_startup, tasks_window::show_tasks]);
    #[cfg(not(windows))]
    let builder = builder.invoke_handler(tauri::generate_handler![excel::money_xlsx]);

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
            #[cfg(windows)]
            tasks_window::setup(app, std::env::args().any(|a| a == startup::TASKS_ONLY))?;
            Ok(())
        });
    #[cfg(windows)]
    let builder = builder.on_window_event(tasks_window::on_event);

    builder
        .run(context)
        .expect("error while running tauri application");
}
