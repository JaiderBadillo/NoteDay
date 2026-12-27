//! Windows notices about tasks that are due. Windows keeps the schedule itself, so they
//! appear with the app closed. It needs the Start menu shortcut that the installer creates.

use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use windows::{
    Data::Xml::Dom::XmlDocument,
    Foundation::DateTime,
    UI::Notifications::{NotificationSetting, ScheduledToastNotification, ToastNotification, ToastNotificationManager, ToastNotifier},
    core::{HSTRING, Result},
};

const GROUP: &str = "tareas";
const REMINDERS: &str = "recordar";

#[derive(Deserialize)]
pub struct Notice {
    /// "hoy" or "man" and the day: at most 14 characters, Windows allows 16 on old versions.
    tag: String,
    /// Milliseconds since 1970. A reminder has none: Windows chose its time.
    #[serde(default)]
    at: i64,
    title: String,
    body: String,
    /// Where pressing it goes, inside the links of the app.
    open: String,
    buttons: Vec<Button>,
}

#[derive(Deserialize)]
struct Button {
    link: String,
    label: String,
}

#[derive(Serialize)]
pub struct Answer {
    allowed: bool,
    /// Tags of the notices that Windows has shown and still keeps.
    shown: Vec<String>,
}

/// Replaces every scheduled notice with these. "Recordar en 1 hora" keeps its time, with the words
/// that `reminders` has for it, or goes away if there are none.
#[tauri::command]
pub fn schedule_notices(app: AppHandle, notices: Vec<Notice>, reminders: Vec<Notice>) -> Answer {
    let none = Answer {
        allowed: false,
        shown: vec![],
    };
    if !installed(&app) {
        return none;
    }
    replace(&app.config().identifier, &notices, &reminders).unwrap_or(none)
}

/// Windows shows nothing for an app without the shortcut that the installer creates.
fn installed(app: &AppHandle) -> bool {
    let (Some(roaming), Some(name)) = (std::env::var_os("APPDATA"), &app.config().product_name) else {
        return false;
    };
    let menu = Path::new(&roaming).join("Microsoft/Windows/Start Menu/Programs");
    menu.join(format!("{name}.lnk")).exists()
}

fn replace(id: &str, notices: &[Notice], reminders: &[Notice]) -> Result<Answer> {
    let app = HSTRING::from(id);
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&app)?;
    if notifier.Setting().is_err() {
        introduce(&app, &notifier)?;
    }
    let allowed = notifier.Setting()? == NotificationSetting::Enabled;
    let mut all: Vec<_> = notices.iter().map(|n| (n, time(n.at), GROUP)).collect();
    for old in notifier.GetScheduledToastNotifications()? {
        // The copy that Windows makes for a reminder has no group; its tag is still in the text.
        if old.Group()? != GROUP {
            let tag = old.Content()?.SelectSingleNode(&HSTRING::from("//input/@id")).and_then(|n| n.InnerText());
            let reminder = reminders.iter().find(|n| tag.as_ref().is_ok_and(|t| *t == n.tag.as_str()));
            all.extend(reminder.map(|n| (n, old.DeliveryTime().unwrap_or_default(), REMINDERS)));
        }
        notifier.RemoveFromSchedule(&old)?;
    }
    for (notice, at, group) in all {
        let toast = XmlDocument::new()?;
        toast.LoadXml(&HSTRING::from(xml(id, notice)))?;
        let toast = ScheduledToastNotification::CreateScheduledToastNotification(&toast, at)?;
        toast.SetTag(&HSTRING::from(&notice.tag))?;
        toast.SetGroup(&HSTRING::from(group))?;
        notifier.AddToSchedule(&toast)?;
    }
    let shown = ToastNotificationManager::History()?
        .GetHistoryWithId(&app)
        .into_iter()
        .flatten()
        .filter_map(|toast| toast.Tag().ok())
        .map(|tag| tag.to_string())
        .collect();
    Ok(Answer { allowed, shown })
}

/// Windows drops the scheduled notices of an app that never showed one, so the first goes unseen.
fn introduce(app: &HSTRING, notifier: &ToastNotifier) -> Result<()> {
    let empty = XmlDocument::new()?;
    empty.LoadXml(&HSTRING::from(
        r#"<toast><visual><binding template="ToastGeneric"><text/></binding></visual><audio silent="true"/></toast>"#,
    ))?;
    let (toast, tag, group) = (ToastNotification::CreateToastNotification(&empty)?, HSTRING::from("hola"), HSTRING::from(GROUP));
    toast.SetTag(&tag)?;
    toast.SetGroup(&group)?;
    toast.SetSuppressPopup(true)?;
    notifier.Show(&toast)?;
    ToastNotificationManager::History()?.RemoveGroupedTagWithId(&tag, &group, app)
}

/// Windows counts 100-nanosecond steps from 1601.
fn time(ms: i64) -> DateTime {
    DateTime {
        UniversalTime: (ms + 11_644_473_600_000) * 10_000,
    }
}

fn xml(id: &str, notice: &Notice) -> String {
    let (tag, title, body, open) = (escape(&notice.tag), escape(&notice.title), escape(&notice.body), escape(&notice.open));
    let buttons: String = notice
        .buttons
        .iter()
        .map(|b| format!(r#"<action activationType="protocol" arguments="{id}://{}" content="{}"/>"#, escape(&b.link), escape(&b.label)))
        .collect();
    // Windows handles the reminder itself, so it works with the app closed; the time has to be a list.
    format!(
        r#"<toast activationType="protocol" launch="{id}://{open}"><visual><binding template="ToastGeneric"><text>{title}</text><text>{body}</text></binding></visual><actions><input id="{tag}" type="selection" defaultInput="60"><selection id="60" content="1 hora"/></input>{buttons}<action activationType="system" arguments="snooze" hint-inputId="{tag}" content="Recordar en 1 hora"/></actions></toast>"#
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
    fn schedules_before_the_first_notice() {
        let id = &format!("com.example.never-shown-{}", std::process::id());
        let app = HSTRING::from(id);
        let notice = |tag: &str| Notice {
            tag: tag.into(),
            at: 4_102_444_800_000, // 2100
            title: "t".into(),
            body: "b".into(),
            open: "tareas".into(),
            buttons: vec![],
        };
        let scheduled = || {
            let notifier = ToastNotificationManager::CreateToastNotifierWithId(&app).unwrap();
            notifier.GetScheduledToastNotifications().unwrap().Size().unwrap()
        };
        let first = replace(id, &[notice("hoy"), notice("man")], &[]);
        let left = scheduled();
        std::thread::sleep(std::time::Duration::from_secs(1));
        // Windows copies the text when it postpones a notice, without tag or group.
        let copy = XmlDocument::new().unwrap();
        copy.LoadXml(&HSTRING::from(xml(id, &notice("hoy")))).unwrap();
        let copy = ScheduledToastNotification::CreateScheduledToastNotification(&copy, time(4_102_444_801_000)).unwrap();
        ToastNotificationManager::CreateToastNotifierWithId(&app).unwrap().AddToSchedule(&copy).unwrap();
        // Twice, because the second time it is no longer the copy of Windows.
        let kept = [(); 2].map(|_| replace(id, &[], &[notice("hoy")]).map(|_| scheduled()));
        let last = replace(id, &[], &[notice("man")]);
        let _ = std::process::Command::new("reg")
            .args(["delete", &format!(r"HKCU\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\{id}"), "/f"])
            .output();
        assert!(first.unwrap().allowed);
        assert_eq!(left, 2);
        assert_eq!(kept.map(|k| k.unwrap()), [1, 1], "the reminder survives");
        assert!(last.unwrap().shown.is_empty(), "the introduction stays in the action centre");
        assert_eq!(scheduled(), 0);
    }

    #[test]
    fn any_title_makes_a_valid_toast() {
        let title = "<b>\"Pagar\" & 'luz'</b>\u{0}\u{FFFF} ñ 🧾".to_string();
        let notice = Notice {
            tag: "hoy-2026-12-27".into(),
            at: 0,
            title,
            body: String::new(),
            open: "dinero".into(),
            buttons: vec![Button {
                link: "pago/x/2026-12-27".into(),
                label: "Ya lo \"pagué\"".into(),
            }],
        };
        let toast = XmlDocument::new().unwrap();
        toast.LoadXml(&HSTRING::from(xml("com.example.app", &notice))).unwrap();
        let text = toast.SelectSingleNode(&HSTRING::from("//text")).unwrap().InnerText().unwrap();
        assert_eq!(text.to_string(), "<b>\"Pagar\" & 'luz'</b>   ñ 🧾");
        let read = |path: &str| toast.SelectSingleNode(&HSTRING::from(path)).unwrap().InnerText().unwrap().to_string();
        // Pressing the notice itself never records anything.
        assert_eq!(read("/toast/@launch"), "com.example.app://dinero");
        assert_eq!(read("//action/@arguments"), "com.example.app://pago/x/2026-12-27");
        assert_eq!(read("//action/@content"), "Ya lo \"pagué\"");
        // 1970 in Windows time.
        assert_eq!(time(0).UniversalTime, 116_444_736_000_000_000);
    }
}
