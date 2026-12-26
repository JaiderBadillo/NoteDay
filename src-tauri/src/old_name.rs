//! The app was called NoteDay, with another identifier, so Windows gives it a new data folder.

use std::{fs, io, path::Path};

const OLD: &str = "com.noteday.app";
/// Where the web view keeps the session.
const SESSION: &str = "EBWebView/Default/Local Storage";

/// Copies the data of the old name the first time. The original stays as it is.
// shortcut: with the old app open the copy can fail and is not tried again; the data is still in the old folder.
pub fn bring_data(roaming: &Path, local: &Path, id: &str) -> io::Result<()> {
    let (old, new) = (roaming.join(OLD), roaming.join(id));
    if !old.join("noteday.db").exists() || new.join("noteday.db").exists() {
        return Ok(());
    }
    let (old_session, new_session) = (local.join(OLD).join(SESSION), local.join(id).join(SESSION));
    if old_session.exists() && !new_session.exists() {
        copy(&old_session, &new_session)?;
    }
    // Renamed at the end, so that half a copy is never taken for the data.
    let half = roaming.join(format!("{id}.copy"));
    if half.exists() {
        fs::remove_dir_all(&half)?;
    }
    copy(&old, &half)?;
    if new.exists() {
        fs::remove_dir(&new)?; // Only works if it is empty.
    }
    fs::rename(half, new)
}

fn copy(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_once_and_keeps_the_original() {
        let root = std::env::temp_dir().join(format!("ornoteday-test-{}", std::process::id()));
        let (roaming, local) = (root.join("r"), root.join("l"));
        let (db, session) = ("noteday.db", format!("{SESSION}/leveldb/1.log"));
        let read = |base: &Path, id: &str, file: &str| fs::read_to_string(base.join(id).join(file)).ok();
        let id = "new.id";

        fs::create_dir_all(&roaming).unwrap();
        bring_data(&roaming, &local, id).unwrap();
        assert!(!roaming.join(id).exists(), "nothing to copy");

        fs::create_dir_all(roaming.join(OLD)).unwrap();
        fs::create_dir_all(local.join(OLD).join(SESSION).join("leveldb")).unwrap();
        fs::write(roaming.join(OLD).join(db), "old").unwrap();
        fs::write(local.join(OLD).join(&session), "session").unwrap();
        fs::create_dir_all(roaming.join(format!("{id}.copy"))).unwrap(); // Left by a stopped copy.
        bring_data(&roaming, &local, id).unwrap();
        assert_eq!(read(&roaming, id, db).as_deref(), Some("old"));
        assert_eq!(read(&local, id, &session).as_deref(), Some("session"));
        assert_eq!(read(&roaming, OLD, db).as_deref(), Some("old"));

        fs::write(roaming.join(id).join(db), "new").unwrap();
        bring_data(&roaming, &local, id).unwrap();
        assert_eq!(read(&roaming, id, db).as_deref(), Some("new"), "never over newer data");
        fs::remove_dir_all(root).unwrap();
    }
}
