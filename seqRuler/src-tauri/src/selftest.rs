// Test hooks, compiled only with the "selftest" feature (tests/tauri/run.sh).
// The test script runs in the real web view; only the answers to native dialogs are supplied here.
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Manager};

#[derive(Default)]
struct Dialogs {
    yes: bool,
    cancel_save: bool,
    asked: Vec<String>,
}

static DIALOGS: Mutex<Dialogs> = Mutex::new(Dialogs { yes: true, cancel_save: false, asked: Vec::new() });

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set; use tests/tauri/run.sh"))
}

pub fn script() -> String {
    std::fs::read_to_string(env("SEQRULER_TEST_SCRIPT")).expect("test script")
}

pub fn save_path(name: &str) -> Option<Option<PathBuf>> {
    let d = DIALOGS.lock().unwrap();
    Some((!d.cancel_save).then(|| PathBuf::from(env("SEQRULER_TEST_OUT")).join(name)))
}

pub fn confirm(message: &str) -> Option<bool> {
    let mut d = DIALOGS.lock().unwrap();
    d.asked.push(message.to_string());
    Some(d.yes)
}

#[tauri::command]
pub fn selftest_dialogs(yes: bool, cancel_save: bool) {
    let mut d = DIALOGS.lock().unwrap();
    d.yes = yes;
    d.cancel_save = cancel_save;
}

/// Questions asked since the last call.
#[tauri::command]
pub fn selftest_asked() -> Vec<String> {
    std::mem::take(&mut DIALOGS.lock().unwrap().asked)
}

/// Bytes of a sample ("sample/…") or a saved file ("out/…").
#[tauri::command]
pub fn selftest_read(path: String) -> Result<Vec<u8>, String> {
    std::fs::read(resolve(&path)).map_err(|e| e.to_string())
}

fn resolve(path: &str) -> PathBuf {
    match path.split_once('/') {
        Some(("out", rest)) => PathBuf::from(env("SEQRULER_TEST_OUT")).join(rest),
        Some(("sample", rest)) => PathBuf::from(env("SEQRULER_TEST_SAMPLES")).join(rest),
        _ => panic!("unknown path {path}"),
    }
}

// async: see "new-window" in main.rs.
#[tauri::command(async)]
pub fn selftest_open(app: AppHandle, paths: Vec<String>) {
    crate::open_files(&app, paths.iter().map(|p| resolve(p)).collect());
}

#[tauri::command]
pub fn selftest_menu(app: AppHandle, id: String) {
    crate::menu_command(&app, &id);
}

#[tauri::command]
pub fn selftest_windows(app: AppHandle) -> Vec<String> {
    let mut labels: Vec<String> = app.webview_windows().into_keys().collect();
    labels.sort();
    labels
}

#[tauri::command(async)]
pub fn selftest_wait(ms: u64) {
    std::thread::sleep(std::time::Duration::from_millis(ms));
}

/// Makes the first window the active one again.
#[tauri::command]
pub fn selftest_focus(app: AppHandle) {
    *app.state::<crate::Shell>().active.lock().unwrap() = "seq-1".into();
}

/// Writes the result lines; `done` ends the app.
#[tauri::command]
pub fn selftest_report(app: AppHandle, name: String, lines: Vec<String>, done: bool) {
    std::fs::write(PathBuf::from(env("SEQRULER_TEST_OUT")).join(name), lines.join("\n") + "\n").expect("report");
    if done {
        app.exit(0);
    }
}
