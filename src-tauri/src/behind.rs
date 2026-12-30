//! Keeps the tasks window behind every other window, as part of the desktop. Windows has no such
//! level, so the window refuses any other place in the order. "Show desktop" (Win+D) raises the
//! desktop over the windows at the bottom; while that lasts this window goes above it. Nothing here
//! enters Explorer's own windows, so it also survives Explorer restarting.

use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU8, Ordering::Relaxed};

use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        UI::{
            Accessibility::{HWINEVENTHOOK, SetWinEventHook},
            Shell::{DefSubclassProc, SetWindowSubclass},
            WindowsAndMessaging::{
                CreateWindowExW, EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART, FindWindowExW, GW_HWNDPREV, GWL_EXSTYLE,
                GetForegroundWindow, GetWindow, GetWindowLongPtrW, HWND_BOTTOM, HWND_TOP, IsWindowVisible, KillTimer, STYLESTRUCT, SWP_NOACTIVATE, SWP_NOMOVE,
                SWP_NOSIZE, SetTimer, SetWindowLongPtrW, SetWindowPos, WINDOWPOS, WINEVENT_OUTOFCONTEXT, WM_STYLECHANGING, WM_TIMER,
                WM_WINDOWPOSCHANGING, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW, WS_POPUP,
            },
        },
    },
    core::{Result, w},
};

static TASKS: AtomicIsize = AtomicIsize::new(0);
/// A window that is never seen and stays at the bottom: the desktop is above it only while it is shown over everything.
static MARK: AtomicIsize = AtomicIsize::new(0);
/// Out of the bottom for now, over the shown desktop or because someone asked to see it.
static RAISED: AtomicBool = AtomicBool::new(false);
/// "Mostrar tareas" put it in front.
static BROUGHT: AtomicBool = AtomicBool::new(false);
/// Looks left to take after the last change.
static LOOKS: AtomicU8 = AtomicU8::new(0);

const TIMER: usize = 0x7A5;

fn window(of: &AtomicIsize) -> HWND {
    HWND(of.load(Relaxed) as _)
}

fn put(window: HWND, after: HWND) {
    let _ = unsafe { SetWindowPos(window, Some(after), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
}

/// On the thread that made the window.
pub fn keep(tasks: HWND) -> Result<()> {
    unsafe {
        let mark = CreateWindowExW(WS_EX_TOOLWINDOW, w!("STATIC"), None, WS_POPUP, 0, 0, 0, 0, None, None, None, None)?;
        put(mark, HWND_BOTTOM);
        MARK.store(mark.0 as _, Relaxed);
        TASKS.store(tasks.0 as _, Relaxed);
        SetWindowSubclass(tasks, Some(on_message), TIMER, 0).ok()?;
        // Out of Alt+Tab too; `on_message` adds what is missing.
        SetWindowLongPtrW(tasks, GWL_EXSTYLE, GetWindowLongPtrW(tasks, GWL_EXSTYLE));
        put(tasks, HWND_BOTTOM);
        for (from, to) in [(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND), (EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND)] {
            SetWinEventHook(from, to, None, Some(on_change), 0, 0, WINEVENT_OUTOFCONTEXT);
        }
    }
    Ok(())
}

/// In front until another window is used. The caller gives it the keyboard.
pub fn bring() {
    RAISED.store(true, Relaxed);
    BROUGHT.store(true, Relaxed);
    put(window(&TASKS), HWND_TOP);
}

/// The desktop, while Windows shows it over the other windows.
fn shown_desktop() -> Option<HWND> {
    unsafe {
        let mut above = GetWindow(window(&MARK), GW_HWNDPREV);
        while let Ok(w) = above {
            if IsWindowVisible(w).as_bool() && FindWindowExW(Some(w), None, w!("SHELLDLL_DefView"), None).is_ok() {
                return Some(w);
            }
            above = GetWindow(w, GW_HWNDPREV);
        }
        None
    }
}

fn arrange() {
    let tasks = window(&TASKS);
    let in_use = unsafe { GetForegroundWindow() } == tasks;
    if in_use && BROUGHT.load(Relaxed) {
        return;
    }
    BROUGHT.store(false, Relaxed);
    if let Some(desktop) = shown_desktop() {
        RAISED.store(true, Relaxed);
        // Just over the desktop. Windows ignores HWND_TOPMOST from an app that is not the one in use.
        let above = unsafe { GetWindow(desktop, GW_HWNDPREV) }.unwrap_or(HWND_TOP);
        if above != tasks {
            put(tasks, above);
        }
    } else if RAISED.swap(false, Relaxed) {
        put(tasks, HWND_BOTTOM);
    }
}

unsafe extern "system" fn on_change(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
    arrange();
    // Windows moves the desktop some time after it tells, more so with many windows open.
    LOOKS.store(10, Relaxed);
    unsafe { SetTimer(Some(window(&TASKS)), TIMER, 200, None) };
}

unsafe extern "system" fn on_message(tasks: HWND, message: u32, w: WPARAM, l: LPARAM, _: usize, _: usize) -> LRESULT {
    unsafe {
        match message {
            WM_WINDOWPOSCHANGING if !RAISED.load(Relaxed) => (*(l.0 as *mut WINDOWPOS)).hwndInsertAfter = HWND_BOTTOM,
            WM_STYLECHANGING if w.0 as i32 == GWL_EXSTYLE.0 => {
                let style = &mut (*(l.0 as *mut STYLESTRUCT)).styleNew;
                *style = *style & !WS_EX_APPWINDOW.0 | WS_EX_TOOLWINDOW.0;
            }
            WM_TIMER if w.0 == TIMER => {
                arrange();
                if LOOKS.fetch_sub(1, Relaxed) <= 1 {
                    let _ = KillTimer(Some(tasks), TIMER);
                }
                return LRESULT(0);
            }
            _ => {}
        }
        DefSubclassProc(tasks, message, w, l)
    }
}
