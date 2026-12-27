//! Opening the tasks window when this person signs in to Windows, without administrator rights.
//! The installer template of Tauri removes the entry when the app is uninstalled.

use tauri::{AppHandle, Runtime};
use windows_registry::CURRENT_USER;

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Where the Task Manager writes that someone turned an entry off: an odd first byte.
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
/// Start with only the tasks window.
pub const TASKS_ONLY: &str = "--tareas";

fn is_on(command: Option<String>, approved: Option<Vec<u8>>) -> bool {
    command.is_some() && approved.is_none_or(|bytes| bytes.first().is_none_or(|b| b % 2 == 0))
}

#[tauri::command]
pub fn starts_with_windows<R: Runtime>(app: AppHandle<R>) -> bool {
    let name = &app.package_info().name;
    is_on(
        CURRENT_USER.open(RUN).and_then(|key| key.get_string(name)).ok(),
        CURRENT_USER.open(APPROVED).and_then(|key| key.get_value(name)).ok().map(|value| value.to_vec()),
    )
}

#[tauri::command]
pub fn set_startup<R: Runtime>(app: AppHandle<R>, on: bool) -> Result<(), String> {
    let name = &app.package_info().name;
    let work = || -> Result<(), Box<dyn std::error::Error>> {
        let run = CURRENT_USER.create(RUN)?;
        if !on {
            return Ok(if run.get_value(name).is_ok() { run.remove_value(name)? });
        }
        run.set_string(name, format!("\"{}\" {TASKS_ONLY}", std::env::current_exe()?.display()))?;
        // Turned on here by hand, so an older "off" from the Task Manager no longer counts.
        let approved = CURRENT_USER.create(APPROVED)?;
        Ok(if approved.get_value(name).is_ok() { approved.remove_value(name)? })
    };
    work().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::is_on;

    #[test]
    fn the_task_manager_can_turn_it_off() {
        let command = || Some("x".to_string());
        assert!(is_on(command(), None));
        assert!(is_on(command(), Some(vec![2, 0, 0])));
        assert!(!is_on(command(), Some(vec![3, 0, 0])));
        assert!(!is_on(None, None));
    }
}
