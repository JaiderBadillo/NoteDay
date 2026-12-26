//! Windows notices about tasks that are due. Windows keeps the schedule itself, so they
//! appear with the app closed. It needs the Start menu shortcut that the installer creates.

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use windows::{
    Data::Xml::Dom::XmlDocument,
    Foundation::DateTime,
    UI::Notifications::{NotificationSetting, ScheduledToastNotification, ToastNotificationManager},
    core::{HSTRING, Result},
};

const GROUP: &str = "tareas";

#[derive(Deserialize)]
pub struct Notice {
    /// "hoy" or "man" and the day: at most 14 characters, Windows allows 16 on old versions.
    tag: String,
    /// Milliseconds since 1970.
    at: i64,
    title: String,
    body: String,
}

#[derive(Serialize)]
pub struct Answer {
    allowed: bool,
    /// Tags of the notices that Windows has shown and still keeps.
    shown: Vec<String>,
}

/// Replaces every scheduled notice with these.
#[tauri::command]
pub fn schedule_notices(app: AppHandle, notices: Vec<Notice>) -> Answer {
    // Windows refuses all of this while the app has no shortcut, for example when it was not installed.
    replace(&app.config().identifier, notices).unwrap_or(Answer {
        allowed: false,
        shown: vec![],
    })
}

fn replace(id: &str, notices: Vec<Notice>) -> Result<Answer> {
    let app = HSTRING::from(id);
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&app)?;
    let allowed = notifier.Setting()? == NotificationSetting::Enabled;
    for old in notifier.GetScheduledToastNotifications()? {
        notifier.RemoveFromSchedule(&old)?;
    }
    for notice in &notices {
        let toast = XmlDocument::new()?;
        toast.LoadXml(&HSTRING::from(xml(id, notice)))?;
        let toast =
            ScheduledToastNotification::CreateScheduledToastNotification(&toast, time(notice.at))?;
        toast.SetTag(&HSTRING::from(&notice.tag))?;
        toast.SetGroup(&HSTRING::from(GROUP))?;
        notifier.AddToSchedule(&toast)?;
    }
    let shown = ToastNotificationManager::History()?
        .GetHistoryWithId(&app)?
        .into_iter()
        .filter_map(|toast| toast.Tag().ok())
        .map(|tag| tag.to_string())
        .collect();
    Ok(Answer { allowed, shown })
}

/// Windows counts 100-nanosecond steps from 1601.
fn time(ms: i64) -> DateTime {
    DateTime {
        UniversalTime: (ms + 11_644_473_600_000) * 10_000,
    }
}

fn xml(id: &str, notice: &Notice) -> String {
    let (title, body) = (escape(&notice.title), escape(&notice.body));
    // Windows handles the reminder itself, so it works with the app closed; the time has to be a list.
    format!(
        r#"<toast activationType="protocol" launch="{id}://tareas"><visual><binding template="ToastGeneric"><text>{title}</text><text>{body}</text></binding></visual><actions><input id="t" type="selection" defaultInput="60"><selection id="60" content="1 hora"/></input><action activationType="protocol" arguments="{id}://tareas" content="Ver tareas"/><action activationType="system" arguments="snooze" hint-inputId="t" content="Recordar en 1 hora"/></actions></toast>"#
    )
}

fn escape(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            // XML 1.0 cannot hold the other control characters.
            c if c.is_control() || matches!(c, '\u{FFFE}' | '\u{FFFF}') => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn any_title_makes_a_valid_toast() {
        let title = "<b>\"Pagar\" & 'luz'</b>\u{0}\u{FFFF} ñ 🧾".to_string();
        let notice = Notice {
            tag: "hoy-2026-12-27".into(),
            at: 0,
            title,
            body: String::new(),
        };
        let toast = XmlDocument::new().unwrap();
        toast.LoadXml(&HSTRING::from(xml("com.example.app", &notice))).unwrap();
        let text = toast.SelectSingleNode(&HSTRING::from("//text")).unwrap().InnerText().unwrap();
        assert_eq!(text.to_string(), "<b>\"Pagar\" & 'luz'</b>   ñ 🧾");
        // 1970 in Windows time.
        assert_eq!(time(0).UniversalTime, 116_444_736_000_000_000);
    }
}
