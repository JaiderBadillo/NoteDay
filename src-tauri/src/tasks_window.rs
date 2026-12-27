//! The floating tasks window, the icon next to the clock, and closing the main window.

use std::{fs, path::PathBuf};

use tauri::{
    App, AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

fn place(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("ventana-tareas.txt"))
}

/// The last position, if a screen still shows it.
fn last_place(app: &AppHandle) -> Option<PhysicalPosition<i32>> {
    let text = fs::read_to_string(place(app).ok()?).ok()?;
    let (x, y) = text.split_once(' ')?;
    let at = PhysicalPosition::new(x.parse().ok()?, y.parse().ok()?);
    let seen = |m: &tauri::Monitor| {
        let (from, size) = (m.position(), m.size());
        // Enough of its header to drag it.
        (from.x - 200..from.x + size.width as i32 - 100).contains(&at.x) && (from.y..from.y + size.height as i32 - 60).contains(&at.y)
    };
    app.available_monitors().ok()?.iter().any(seen).then_some(at)
}

pub fn open_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn setup(app: &App, tasks_only: bool) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(app, "widget", WebviewUrl::App("widget.html".into()))
        .title("Tareas")
        .inner_size(350.0, 460.0)
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // Only a window that is created visible can appear without taking the keyboard.
        .focused(false)
        .build()?;
    if let Some(at) = last_place(app.handle()) {
        window.set_position(at)?;
    }
    if !tasks_only {
        open_main(app.handle());
    }

    let open = MenuItem::with_id(app, "open", format!("Abrir {}", app.package_info().name), true, None::<&str>)?;
    let tasks = MenuItem::with_id(app, "tasks", "Mostrar u ocultar tareas", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::new()
        .tooltip(&app.package_info().name)
        .menu(&Menu::with_items(app, &[&open, &tasks, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => open_main(app),
            "tasks" => {
                if let Some(window) = app.get_webview_window("widget") {
                    let _ = if window.is_visible().unwrap_or(false) { window.hide() } else { window.show() };
                }
            }
            _ => app.exit(0),
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                open_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    match (window.label(), event) {
        // With the switch on, the tasks stay in view; "Salir" in the tray icon ends the app.
        ("main", WindowEvent::CloseRequested { api, .. }) if crate::startup::starts_with_windows(app.clone()) => {
            api.prevent_close();
            let _ = window.hide();
        }
        // The tasks window alone must not keep the app running.
        ("main", WindowEvent::Destroyed) => app.exit(0),
        // Written at once: turning the computer off gives no warning. Hidden windows are far off screen.
        ("widget", WindowEvent::Moved(at)) if at.x > -30_000 => {
            if let Ok(file) = place(app) {
                let _ = fs::write(file, format!("{} {}", at.x, at.y));
            }
        }
        _ => {}
    }
}
