// SeqRuler for Windows, macOS and Linux: each window hosts the interface in web/.
// This file adds native Save and confirm dialogs, files opened from the Finder, Explorer or a
// file manager, New Window, and Close File. The page side of it is web/native.js.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

#[cfg(feature = "selftest")]
mod selftest;

#[derive(Default)]
struct Shell {
    /// Files waiting for each window's page, by window label.
    waiting: Mutex<HashMap<String, Vec<PathBuf>>>,
    /// Label of the window used last; menu commands and opened files go to it.
    active: Mutex<String>,
    created: Mutex<u32>,
}

/// A file handed to the page, or the reason it could not be read.
#[derive(Serialize)]
struct OpenedFile {
    name: String,
    content: String,
    error: Option<String>,
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// UTF-8 text with any byte-order mark kept, so that the file check can report it.
/// A file that is not UTF-8 is read as Latin-1.
fn decode(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes).unwrap_or_else(|e| e.as_bytes().iter().map(|&b| b as char).collect())
}

/// Writes next to the target first, then swaps it in, so a failed save never damages the old file.
fn write_text(path: &Path, content: &str) -> std::io::Result<()> {
    // Follow a symbolic link, so the link stays and its target is replaced.
    let target = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let temp = target.with_file_name(format!(".{}.{}.tmp", file_name(&target), std::process::id()));
    let swapped = std::fs::write(&temp, content).and_then(|_| {
        if let Ok(old) = std::fs::metadata(&target) {
            std::fs::set_permissions(&temp, old.permissions())?;
        }
        std::fs::rename(&temp, &target)
    });
    if swapped.is_err() {
        // For example a folder where new files are not allowed: write the file itself.
        let _ = std::fs::remove_file(&temp);
        return std::fs::write(&target, content);
    }
    Ok(())
}

/* ---------- commands the page calls ---------- */

/// Files opened from outside that this window has not shown yet.
#[tauri::command(async)]
fn take_files(window: WebviewWindow, shell: tauri::State<Shell>) -> Vec<OpenedFile> {
    let paths = shell.waiting.lock().unwrap().remove(window.label()).unwrap_or_default();
    paths
        .iter()
        .map(|path| match std::fs::read(path) {
            Ok(bytes) => OpenedFile { name: file_name(path), content: decode(bytes), error: None },
            Err(e) => OpenedFile { name: file_name(path), content: String::new(), error: Some(e.to_string()) },
        })
        .collect()
}

/// Asks where to save and writes the file. None when the dialog was cancelled.
#[tauri::command(async)]
fn save_file(window: WebviewWindow, name: String, content: String) -> Result<Option<String>, String> {
    let Some(path) = choose_save_path(&window, &name)? else { return Ok(None) };
    write_text(&path, &content).map_err(|e| e.to_string())?;
    Ok(Some(file_name(&path)))
}

fn choose_save_path(window: &WebviewWindow, name: &str) -> Result<Option<PathBuf>, String> {
    #[cfg(feature = "selftest")]
    if let Some(answer) = selftest::save_path(name) {
        return Ok(answer);
    }
    match window.dialog().file().set_parent(window).set_file_name(name).blocking_save_file() {
        Some(chosen) => chosen.into_path().map(Some).map_err(|e| e.to_string()),
        None => Ok(None),
    }
}

/// Asks an OK / Cancel question.
#[tauri::command(async)]
fn confirm(window: WebviewWindow, message: String) -> bool {
    #[cfg(feature = "selftest")]
    if let Some(answer) = selftest::confirm(&message) {
        return answer;
    }
    window
        .dialog()
        .message(message)
        .title("SeqRuler")
        .parent(&window)
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show()
}

#[tauri::command]
fn close_window(window: WebviewWindow) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

/* ---------- windows ---------- */

fn new_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let shell = app.state::<Shell>();
    let label = {
        let mut created = shell.created.lock().unwrap();
        *created += 1;
        format!("seq-{}", *created)
    };
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("SeqRuler")
        .inner_size(1200.0, 800.0)
        .min_inner_size(820.0, 520.0)
        // Let the page receive dropped files itself.
        .disable_drag_drop_handler();
    // Each further window sits a little below and to the right of the active one.
    let place = active_window(app).and_then(|w| {
        let at = w.outer_position().ok()?.to_logical::<f64>(w.scale_factor().ok()?);
        Some((at.x + 24.0, at.y + 24.0))
    });
    builder = match place {
        Some((x, y)) => builder.position(x, y),
        None => builder.center(),
    };
    #[cfg(feature = "selftest")]
    {
        builder = builder.initialization_script(selftest::script());
    }
    let window = builder.build()?;
    *shell.active.lock().unwrap() = label;
    Ok(window)
}

fn active_window(app: &AppHandle) -> Option<WebviewWindow> {
    let label = app.state::<Shell>().active.lock().unwrap().clone();
    app.get_webview_window(&label).or_else(|| app.webview_windows().into_values().next())
}

/// The first file goes to the active window. Each further file gets a window of its own.
fn open_files(app: &AppHandle, paths: Vec<PathBuf>) {
    for (i, path) in paths.into_iter().enumerate() {
        let target = if i == 0 { active_window(app) } else { None };
        let Some(window) = target.or_else(|| new_window(app).ok()) else { continue };
        app.state::<Shell>().waiting.lock().unwrap().entry(window.label().to_string()).or_default().push(path);
        let _ = window.emit_to(window.label(), "files-waiting", ());
        let _ = window.set_focus();
    }
}

/* ---------- menu ---------- */

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let new = MenuItemBuilder::with_id("new-window", "New Window").accelerator("CmdOrCtrl+N").build(app)?;
    let close_file = MenuItemBuilder::with_id("close-file", "Close File").accelerator("CmdOrCtrl+W").build(app)?;
    let close_window = MenuItemBuilder::with_id("close-window", "Close Window").accelerator("CmdOrCtrl+Shift+W").build(app)?;
    let file = SubmenuBuilder::new(app, "File").items(&[&new, &close_file, &close_window]);

    #[cfg(target_os = "macos")]
    {
        let about = tauri::menu::AboutMetadata::default();
        let seqruler = SubmenuBuilder::new(app, "SeqRuler").about(Some(about)).separator().hide().separator().quit().build()?;
        // Undo and Redo are left out on purpose: the page handles Cmd+Z itself.
        let edit = SubmenuBuilder::new(app, "Edit").cut().copy().paste().build()?;
        let window = SubmenuBuilder::new(app, "Window").minimize().build()?;
        MenuBuilder::new(app).items(&[&seqruler, &file.build()?, &edit, &window]).build()
    }
    // Windows and Linux web views handle Ctrl+X, C and V themselves.
    #[cfg(not(target_os = "macos"))]
    {
        MenuBuilder::new(app).item(&file.separator().quit().build()?).build()
    }
}

fn menu_command(app: &AppHandle, id: &str) {
    match id {
        // On Windows, making a window inside an event handler freezes the app, so another thread does it.
        "new-window" => {
            let app = app.clone();
            std::thread::spawn(move || new_window(&app).map(|_| ()));
        }
        // The page decides: it closes the file, or asks for the window to be closed when none is open.
        "close-file" => {
            if let Some(w) = active_window(app) {
                let _ = w.emit_to(w.label(), "close-file", ());
            }
        }
        "close-window" => {
            if let Some(w) = active_window(app) {
                let _ = w.close();
            }
        }
        _ => {}
    }
}

fn main() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Shell::default())
        .menu(build_menu)
        .on_menu_event(|app, event| menu_command(app, event.id().as_ref()))
        .on_window_event(|window, event| match event {
            WindowEvent::Focused(true) => *window.state::<Shell>().active.lock().unwrap() = window.label().to_string(),
            WindowEvent::Destroyed => {
                window.state::<Shell>().waiting.lock().unwrap().remove(window.label());
            }
            _ => {}
        })
        .setup(|app| {
            // When macOS starts the app to open a file, RunEvent::Opened can come first and has
            // already made the window.
            if app.webview_windows().is_empty() {
                new_window(app.handle())?;
            }
            // Windows and Linux pass opened files as arguments; macOS sends RunEvent::Opened.
            let files: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).filter(|p| p.is_file()).collect();
            open_files(app.handle(), files);
            Ok(())
        });

    #[cfg(not(feature = "selftest"))]
    let builder = builder.invoke_handler(tauri::generate_handler![take_files, save_file, confirm, close_window]);
    #[cfg(feature = "selftest")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        take_files, save_file, confirm, close_window,
        selftest::selftest_dialogs, selftest::selftest_asked, selftest::selftest_read, selftest::selftest_open,
        selftest::selftest_menu, selftest::selftest_windows, selftest::selftest_focus, selftest::selftest_wait, selftest::selftest_report
    ]);

    builder.build(tauri::generate_context!()).expect("SeqRuler could not start").run(|_app, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            open_files(_app, urls.iter().filter_map(|u| u.to_file_path().ok()).collect());
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_keeps_bom_and_falls_back_to_latin1() {
        assert_eq!(decode(b"\xEF\xBB\xBF>a\r\n".to_vec()), "\u{FEFF}>a\r\n");
        assert_eq!(decode(b"caf\xE9".to_vec()), "café");
    }

    #[test]
    fn write_text_replaces_whole_file_and_leaves_no_temp() {
        let dir = std::env::temp_dir().join(format!("seqruler-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a b é.fasta");
        write_text(&file, "a much longer first version\n").unwrap();
        write_text(&file, ">x\nAC\n").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b">x\nAC\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        assert!(write_text(&dir.join("missing/x.txt"), "x").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
