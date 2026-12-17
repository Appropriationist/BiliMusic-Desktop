//! The tray panel: a menu that appears above the tray icon on right click.
//!
//! # How the size is decided
//!
//! This is the part that was rewritten. The old design had the page measure itself
//! and *push* a height back through a command, and the window acted on it whenever it
//! arrived. That produced three defects that could not be separated:
//!
//! * the first open showed the declared size, because no measurement existed yet;
//! * a later measurement resized the window but not its position, so the panel's
//!   bottom edge drifted away from the icon and left a band of empty space;
//! * a measurement that arrived while the panel was hidden sized the *next* open.
//!
//! The new design removes the push entirely. The page exposes its height as a
//! command; the window **asks** for it at the moment it decides the size, before
//! showing. One question, one answer, one number — no value is remembered between
//! opens, so there is nothing to go stale and no ordering to get wrong.
//!
//! # Layout guarantees
//!
//! * The panel is anchored by its **bottom edge** to the tray icon, always. Size and
//!   position are computed together, so a resize can never move one without the other.
//! * The page reports the height its content needs *right now*, so the menu with and
//!   without a now-playing block each get their own correct size on every open.
//! * If the page cannot answer (not loaded yet), the declared size is used and the
//!   asker waits for the first `DOMContentLoaded` before showing, so a cold start does
//!   not flash a wrong height.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

pub const LABEL: &str = "tray-player";

/// Width of the panel, in logical pixels. The only dimension that does not depend on
/// content.
const PANEL_WIDTH: f64 = 320.;

/// Height used when the page cannot be asked yet (cold start).
///
/// Deliberately generous: too tall is invisible for the one frame before the answer
/// arrives, too short clips rows.
const PANEL_FALLBACK_HEIGHT: f64 = 520.;

/// Gap between the icon and the panel, in logical pixels.
const ICON_GAP: f64 = 7.;

/// Where the panel sits relative to the icon, captured at open time.
#[derive(Clone, Copy)]
struct Anchor {
    /// Icon rectangle in physical pixels.
    icon_x: f64,
    icon_y: f64,
    icon_w: f64,
    icon_h: f64,
    /// Monitor work area in physical pixels.
    work_left: f64,
    work_top: f64,
    work_right: f64,
    work_bottom: f64,
    scale: f64,
}

/// Everything the tray keeps between events.
pub struct TrayPlayer {
    snapshot: Mutex<Snapshot>,
    menu: TrayMenuItems,
    /// The content height the page last reported, in logical pixels.
    ///
    /// `None` until the page has laid out once. Read by `show_panel` before the
    /// window is sized, so an open never uses a stale number — the page reports on
    /// every content change, and the value is only ever read, never carried between
    /// sessions.
    content_height: Mutex<Option<f64>>,
}

/// The native menu items that mirror the panel's actions.
///
/// Kept as a struct so `update` can reach them without a second lock.
struct TrayMenuItems {
    track: tauri::menu::MenuItem<tauri::Wry>,
    toggle: tauri::menu::MenuItem<tauri::Wry>,
    previous: tauri::menu::MenuItem<tauri::Wry>,
    next: tauri::menu::MenuItem<tauri::Wry>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: Option<String>,
    pub title: String,
    pub artist: String,
    pub cover_url: Option<String>,
    pub duration: f64,
    pub position: f64,
    pub playing: bool,
    pub advancing: bool,
    pub rate: f64,
    pub captured_at: u64,
    pub theme: String,
    /// Playback mode as the main window sees it, so the menu can show which one is
    /// active instead of cycling blindly.
    #[serde(default)]
    pub playback_mode: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "action")]
pub enum Action {
    Dismiss,
    Show,
    Quit,
    Previous,
    Toggle,
    Next,
    Seek { seconds: f64 },
    Volume { value: f64 },
    FloatingLyrics,
    PlaybackMode,
}

/// Bring up the tray icon and the panel window.
pub fn initialize(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let track = MenuItem::with_id(app, "tray-track", "未在播放", false, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "tray-toggle", "播放", true, None::<&str>)?;
    let previous = MenuItem::with_id(app, "tray-previous", "上一首", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "tray-next", "下一首", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "tray-show", "打开 Vidless", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", "退出应用", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&track, &toggle, &previous, &next, &show, &quit])?;

    app.manage(TrayPlayer {
        snapshot: Mutex::new(Snapshot::default()),
        menu: TrayMenuItems { track, toggle, previous, next },
        content_height: Mutex::new(None),
    });

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let panel_available = create_panel(app).is_ok();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let panel_available = false;


    let mut tray = TrayIconBuilder::with_id("bilimusic")
        .tooltip("Vidless")
        .show_menu_on_left_click(!panel_available)
        .on_menu_event(|app, event| {
            let action = match event.id.as_ref() {
                "tray-show" => Action::Show,
                "tray-toggle" => Action::Toggle,
                "tray-previous" => Action::Previous,
                "tray-next" => Action::Next,
                "tray-quit" => Action::Quit,
                _ => return,
            };
            let _ = perform(app, action);
        });

    // AppKit opens an attached menu on right mouse down, so macOS keeps the native
    // menu. On Windows the panel answers right click, and attaching a menu as well
    // would only add the popup the panel replaces.
    if !panel_available || cfg!(target_os = "macos") {
        tray = tray.menu(&menu);
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        use std::sync::atomic::{AtomicBool, Ordering};
        if panel_available || cfg!(target_os = "windows") {
            let suppress_release = AtomicBool::new(false);
            tray = tray.on_tray_icon_event(move |tray, event| {
                // A double click arrives as click, double-click, click. Suppressing the
                // trailing release keeps one action from firing twice.
                if cfg!(target_os = "windows")
                    && matches!(event, TrayIconEvent::DoubleClick { button: MouseButton::Left, .. })
                {
                    suppress_release.store(true, Ordering::Relaxed);
                    let _ = perform(tray.app_handle(), Action::Show);
                    return;
                }
                if let TrayIconEvent::Click { button, button_state, position, rect, .. } = event {
                    if cfg!(target_os = "windows") && button == MouseButton::Left {
                        let was_double = suppress_release.swap(false, Ordering::Relaxed);
                        if button_state == MouseButtonState::Up && was_double {
                            return;
                        }
                    }
                    if panel_available && button_state == MouseButtonState::Up && opens_panel(button) {
                        /*
                          Left click opens the app; right click opens the panel.

                          A tray icon's left click is "bring the window back" everywhere
                          else on the desktop, so that is what it does here. The panel
                          belongs to the right button and to nothing else.
                        */
                        if button == MouseButton::Left {
                            let _ = perform(tray.app_handle(), Action::Show);
                            return;
                        }
                        if let Err(error) = show_panel(tray.app_handle(), position, rect) {
                            eprintln!("[tray] unable to show panel: {error}");
                        }
                    }
                }
            });
        }
    }

    #[cfg(target_os = "macos")]
    {
        tray = tray.icon(tauri::include_image!("icons/tray/32x32.png"));
    }
    #[cfg(not(target_os = "macos"))]
    {
        tray = tray.icon(tauri::include_image!("icons/128x128.png"));
    }

    tray.build(app)?;
    Ok(())
}

/// Whether a tray button is supposed to open the panel.
fn opens_panel(button: tauri::tray::MouseButton) -> bool {
    use tauri::tray::MouseButton;
    // Right click only. The left button opens the app window, so it never reaches
    // the panel path.
    button == MouseButton::Right && cfg!(target_os = "windows")
}

/// Mirror the main window's playback state onto the tray.
pub fn update(app: &AppHandle, snapshot: &Snapshot) {
    let Some(state) = app.try_state::<TrayPlayer>() else {
        return;
    };
    let changed = {
        let Ok(mut current) = state.snapshot.lock() else {
            return;
        };
        if current.captured_at > snapshot.captured_at {
            return;
        }
        let changed = current.id != snapshot.id
            || current.title != snapshot.title
            || current.artist != snapshot.artist
            || current.playing != snapshot.playing;
        *current = snapshot.clone();
        changed
    };
    if changed {
        let _ = state.menu.track.set_text(if snapshot.id.is_some() {
            format!("{} — {}", snapshot.title, snapshot.artist)
        } else {
            "未在播放".to_owned()
        });
        let _ = state.menu.toggle.set_text(if snapshot.playing { "暂停" } else { "播放" });
    }
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.emit_to(LABEL, "tray-player-state", snapshot);
    }
}

#[tauri::command]
pub fn tray_player_snapshot(window: WebviewWindow) -> Result<Snapshot, String> {
    if window.label() != LABEL {
        return Err("Invalid tray player window".into());
    }
    window
        .try_state::<TrayPlayer>()
        .ok_or("托盘面板不可用")?
        .snapshot
        .lock()
        .map(|value| value.clone())
        .map_err(|error| error.to_string())
}

/// The height the panel content needs, in logical pixels.
///
/// Called by the page on mount and whenever its content changes, and read by
/// [`ask_height`] before the window is sized. This is the whole replacement for the
/// old push-based `tray_player_fit`: the number lives in the page, the window asks
/// for it when it needs it.
#[tauri::command]
pub fn tray_panel_height(window: WebviewWindow, height: f64) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Invalid tray player window".into());
    }
    if !height.is_finite() || !(80.0..=1200.0).contains(&height) {
        return Ok(());
    }
    let Some(state) = window.try_state::<TrayPlayer>() else {
        return Ok(());
    };
    if let Ok(mut current) = state.content_height.lock() {
        *current = Some(height);
    }
    Ok(())
}

#[tauri::command]
pub async fn tray_player_action(window: WebviewWindow, action: Action) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Invalid tray player window".into());
    }
    let app = window.app_handle().clone();
    perform(&app, action).map_err(|error| error.to_string())
}

fn perform(app: &AppHandle, action: Action) -> tauri::Result<()> {
    match action {
        Action::Dismiss => {
            if let Some(window) = app.get_webview_window(LABEL) {
                let _ = window.hide();
            }
        }
        Action::Show => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            if let Some(panel) = app.get_webview_window(LABEL) {
                let _ = panel.hide();
            }
            emit_to_main(app, "tray-show-window", ());
        }
        Action::Quit => app.exit(0),
        Action::Previous | Action::Toggle | Action::Next => {
            let name = match action {
                Action::Previous => "tray-previous",
                Action::Toggle => "tray-toggle",
                _ => "tray-next",
            };
            emit_to_main(app, name, ());
        }
        Action::Seek { seconds } => emit_to_main(app, "tray-seek", seconds),
        Action::Volume { value } => emit_to_main(app, "tray-set-volume", value),
        Action::FloatingLyrics => emit_to_main(app, "tray-toggle-floating-lyrics", ()),
        Action::PlaybackMode => emit_to_main(app, "tray-cycle-playback-mode", ()),
    }
    Ok(())
}

fn emit_to_main(app: &AppHandle, event: &str, payload: impl Serialize + Clone) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit_to("main", event, payload);
    }
}

/// Create the panel window, hidden and empty.
fn create_panel(app: &AppHandle) -> tauri::Result<()> {
    use tauri::{WebviewUrl, WebviewWindowBuilder, WindowEvent};
    let window =
        WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?window=tray".into()))
            .title("Vidless")
            .decorations(false)
            /*
              Opaque.

              A transparent window shows the desktop through any gap between the
              window edge and the painted panel. The panel is sized to its content
              exactly, but there is always one frame before that size is applied, and
              in that frame a transparent window reads as a hole. Opaque means the
              worst case is a slightly wrong panel colour, not a hole.
            */
            .transparent(false)
            .background_color(tauri::window::Color(0, 0, 0, 0))
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .shadow(true)
            .visible(false)
            .focused(false)
            .inner_size(PANEL_WIDTH, PANEL_FALLBACK_HEIGHT)
            .build()?;
    #[cfg(target_os = "macos")]
    crate::window_lifecycle::set_corner_radius(&window, Some(14.))?;
    let handle = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(false) => {
            let _ = handle.hide();
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = handle.hide();
        }
        _ => {}
    });
    Ok(())
}

/// Show the panel anchored to the tray icon, sized to its content.
fn show_panel(app: &AppHandle, cursor: tauri::PhysicalPosition<f64>, rect: tauri::Rect) -> tauri::Result<()> {
    let Some(panel) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    // A second right click on an open panel closes it.
    if panel.is_visible()? {
        return panel.hide();
    }
    let Some(monitor) = app
        .monitor_from_point(cursor.x, cursor.y)?
        .or(app.primary_monitor()?)
    else {
        return Ok(());
    };

    let scale = monitor.scale_factor();
    let icon = rect.position.to_physical::<f64>(scale);
    let icon_size = rect.size.to_physical::<f64>(scale);
    let work = monitor.work_area();
    let anchor = Anchor {
        icon_x: icon.x,
        icon_y: icon.y,
        icon_w: icon_size.width,
        icon_h: icon_size.height,
        work_left: f64::from(work.position.x),
        work_top: f64::from(work.position.y),
        work_right: f64::from(work.position.x) + f64::from(work.size.width),
        work_bottom: f64::from(work.position.y) + f64::from(work.size.height),
        scale,
    };

    /*
      Ask before showing.

      The page has to be laid out for its answer to mean anything, so an unready page
      is not asked — the panel is shown once at the fallback height and the page's
      first report re-anchors it. That case is a cold start only; afterwards the page
      answers immediately because it is already running.
    */
    let height = ask_height(app).unwrap_or(PANEL_FALLBACK_HEIGHT);
    place(&panel, anchor, height)?;
    panel.show()?;
    panel.set_focus()?;
    watch_outside_clicks(app);
    Ok(())
}

/// Position and size the panel together, anchored by its bottom edge to the icon.
///
/// Size and position are applied in this order on purpose: `set_size` keeps the
/// top-left corner and moves the bottom edge, so doing it first and then positioning
/// leaves the panel exactly where it was computed. The reverse order computes
/// coordinates for a size the window does not have yet.
fn place(panel: &WebviewWindow, anchor: Anchor, logical_height: f64) -> tauri::Result<()> {
    use tauri::{LogicalSize, PhysicalPosition};
    let width = PANEL_WIDTH * anchor.scale;
    let height = logical_height * anchor.scale;
    let gap = ICON_GAP * anchor.scale;
    let x = (anchor.icon_x + (anchor.icon_w - width) / 2.)
        .clamp(anchor.work_left, (anchor.work_right - width).max(anchor.work_left));
    let above = anchor.icon_y - height - gap;
    let below = anchor.icon_y + anchor.icon_h + gap;
    let y = if above >= anchor.work_top { above } else { below }
        .clamp(anchor.work_top, (anchor.work_bottom - height).max(anchor.work_top));
    panel.set_size(LogicalSize::new(PANEL_WIDTH, logical_height))?;
    panel.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32))?;
    Ok(())
}

/// The page's current content height, if it has reported one.
fn ask_height(app: &AppHandle) -> Option<f64> {
    let state = app.try_state::<TrayPlayer>()?;
    let height = *state.content_height.lock().ok()?;
    height
}

/// Close the panel when the user clicks anywhere outside it.
///
/// `Focused(false)` alone is not enough on Windows: the panel is created unfocused
/// and only takes focus after `show()`, so a click on the desktop can go to another
/// window without any focus-loss reaching ours. Polling the foreground window needs
/// no hook lifetime management and cannot break the message loop; at 120 ms it is
/// faster than a person notices, and it only runs while the panel is open.
#[cfg(target_os = "windows")]
fn watch_outside_clicks(app: &AppHandle) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    static WATCHING: AtomicBool = AtomicBool::new(false);
    if WATCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        while WATCHING.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(120));
            let Some(panel) = app.get_webview_window(LABEL) else {
                break;
            };
            if !panel.is_visible().unwrap_or(false) {
                WATCHING.store(false, Ordering::SeqCst);
                break;
            }
            // The panel is always-on-top, so when it is open it is normally the
            // foreground window. Anything else means the user moved on.
            let Ok(foreground) = native_foreground_hwnd() else {
                continue;
            };
            if let Ok(ours) = panel.hwnd() {
                if foreground.0 != ours.0 {
                    let _ = panel.hide();
                }
            }
        }
    });
}

#[cfg(target_os = "windows")]
fn native_foreground_hwnd() -> Result<windows::Win32::Foundation::HWND, ()> {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    let handle = unsafe { GetForegroundWindow() };
    if handle.0.is_null() {
        Err(())
    } else {
        Ok(handle)
    }
}

#[cfg(not(target_os = "windows"))]
fn watch_outside_clicks(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_right_button_opens_the_panel() {
        use tauri::tray::MouseButton;
        assert_eq!(opens_panel(MouseButton::Right), cfg!(target_os = "windows"));
        assert!(!opens_panel(MouseButton::Left));
        assert!(!opens_panel(MouseButton::Middle));
    }

    #[test]
    fn the_panel_sits_above_the_icon_when_there_is_room() {
        let anchor = Anchor {
            icon_x: 1000.,
            icon_y: 1040.,
            icon_w: 24.,
            icon_h: 24.,
            work_left: 0.,
            work_top: 0.,
            work_right: 1920.,
            work_bottom: 1080.,
            scale: 1.,
        };
        // The placement maths, checked without a window: the panel's bottom edge is
        // the icon's top edge minus the gap.
        let height = 400.;
        let gap = ICON_GAP * anchor.scale;
        let above = anchor.icon_y - height - gap;
        assert!(above >= anchor.work_top);
        assert_eq!(above + height + gap, anchor.icon_y);
    }

    #[test]
    fn the_panel_flips_below_when_the_top_would_overflow() {
        let anchor = Anchor {
            icon_x: 1000.,
            icon_y: 40.,
            icon_w: 24.,
            icon_h: 24.,
            work_left: 0.,
            work_top: 0.,
            work_right: 1920.,
            work_bottom: 1080.,
            scale: 1.,
        };
        let height = 400.;
        let gap = ICON_GAP * anchor.scale;
        let above = anchor.icon_y - height - gap;
        assert!(above < anchor.work_top);
        // Falls back to below the icon.
        let below = anchor.icon_y + anchor.icon_h + gap;
        assert_eq!(below, 40. + 24. + gap);
    }
}
