use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, Manager, WebviewWindow,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};

pub const LABEL: &str = "tray-player";
/// The panel's window size.
///
/// One surface now: the menu, opened by a right click. It carries a now-playing
/// row at the top (what is playing, with transport under it) and the command rows
/// below, so the two things the old separate panels each showed are visible at
/// once. The height is measured against that layout rather than guessed: a shorter
/// box clipped the last row, a taller one left a block of empty space.
/// The panel's starting size, used until the page reports its real content height.
///
/// This is a fallback, not a layout constant: the menu measures itself and calls
/// `tray_player_fit`, and the measured value is remembered for the next open. The
/// number matters only for the first open of a session, where no measurement exists
/// yet — so it is set to what the menu actually needs (now-playing block, volume,
/// three rows, separator, two footer rows) rather than a round number. 430 was too
/// short and left the last rows clipped until the measurement landed.
#[cfg(any(target_os = "macos", target_os = "windows"))]
const PANEL_SIZE_MENU: (f64, f64) = (320., 500.);

/// Which face of the tray the user asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TrayMode {
    /// Left click: the now-playing card.
    #[default]
    Card,
    /// Right click: the full menu.
    Menu,
}

impl TrayMode {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    fn size(self) -> (f64, f64) {
        /*
          Starting sizes for the two faces, used only until each face has measured
          itself once in this session.

          They differ because the content differs: the card is a now-playing block
          with a transport row, the menu adds volume and five more rows. Sharing one
          number was the root of the "two different heights" report — whichever face
          opened first set the size the other one inherited.
        */
        match self {
            Self::Card => (320., 400.),
            Self::Menu => PANEL_SIZE_MENU,
        }
    }
}

/// Whether a click should open our own panel instead of the native menu.
///
/// On Windows both buttons open the panel now. The tray used to hand right
/// clicks to a native menu, which draws with the system's own spacing, font and
/// checkboxes and looks nothing like the app; the panel already carries every
/// command that menu offered, so there is nothing left for it to do. macOS keeps
/// its status-item menu because AppKit expects one there.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn opens_panel(button: tauri::tray::MouseButton) -> bool {
    use tauri::tray::MouseButton;
    button == MouseButton::Left || (cfg!(target_os = "windows") && button == MouseButton::Right)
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
    /// Playback mode as the main window sees it, so the menu can show which one
    /// is active. Without it the row cycled silently and looked broken.
    #[serde(default)]
    pub playback_mode: String,
}

/// The measured content height of each tray face, in logical pixels.
///
/// Separate slots rather than one: the card and the menu are different content in the
/// same window, so a single remembered number is always wrong for the face that was
/// not measured last. `None` means "not measured yet in this session" and the declared
/// size is used.
#[derive(Default)]
struct FitHeights {
    card: Option<f64>,
    menu: Option<f64>,
}

impl FitHeights {
    fn get(&self, mode: TrayMode) -> Option<f64> {
        match mode {
            TrayMode::Card => self.card,
            TrayMode::Menu => self.menu,
        }
    }

    fn set(&mut self, mode: TrayMode, height: f64) {
        match mode {
            TrayMode::Card => self.card = Some(height),
            TrayMode::Menu => self.menu = Some(height),
        }
    }
}

struct TrayPlayer {
    snapshot: Mutex<Snapshot>,
    track: MenuItem<tauri::Wry>,
    toggle: MenuItem<tauri::Wry>,
    previous: MenuItem<tauri::Wry>,
    next: MenuItem<tauri::Wry>,
    /**
     * The content height each face last measured, in logical pixels.
     *
     * The window is created at a starting size and shown before the page has measured
     * itself, so the first open was always the wrong height — the resize landed while
     * the panel was hidden. Remembering the measurement lets the next open position
     * and size the window correctly before showing it.
     *
     * Keyed by mode, because the two faces are different content rendered into the
     * same window: a now-playing card, and a full menu below it. One shared number was
     * always wrong for whichever face had not been measured last — opening the card
     * then the menu sized the menu to the card's height and clipped it, and opening the
     * menu first left the card with a band of empty space under it. Two numbers, one
     * per face, is what merging the two panels should have carried over.
     */
    fit_height: Mutex<FitHeights>,
    /// The tray icon's screen rectangle when the panel was last opened, so a resize
    /// can re-anchor the panel to the icon instead of to its old top-left corner.
    /// Stored as (x, y, w, h, work_left, work_top, work_right, work_bottom, scale).
    anchor: Mutex<Option<(f64, f64, f64, f64, f64, f64, f64, f64, f64)>>,
}

impl TrayPlayer {
    fn update_menu(&self, snapshot: &Snapshot) -> tauri::Result<()> {
        let track = snapshot.id.is_some();
        let title = if track {
            format!("{} · {}", snapshot.title, snapshot.artist)
                .chars()
                .take(90)
                .collect::<String>()
                .replace(['\r', '\n'], " ")
                .replace('&', "&&")
        } else {
            "未在播放".into()
        };
        self.track.set_text(title)?;
        self.toggle
            .set_text(if snapshot.playing { "暂停" } else { "播放" })?;
        self.toggle.set_enabled(track)?;
        self.previous.set_enabled(track)?;
        self.next.set_enabled(track)
    }
}

pub fn initialize(app: &AppHandle) -> tauri::Result<()> {
    let track = MenuItem::with_id(app, "tray-track", "未在播放", false, None::<&str>)?;
    let show = MenuItem::with_id(app, "tray-show", "打开 BiliMusic", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "tray-toggle", "播放", false, None::<&str>)?;
    let previous = MenuItem::with_id(app, "tray-previous", "上一首", false, None::<&str>)?;
    let next = MenuItem::with_id(app, "tray-next", "下一首", false, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", "退出", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[&track, &separator, &previous, &toggle, &next, &show, &quit],
    )?;
    app.manage(TrayPlayer {
        snapshot: Mutex::new(Snapshot::default()),
        track,
        toggle,
        previous,
        next,
        fit_height: Mutex::new(FitHeights::default()),
        anchor: Mutex::new(None),
    });
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    app.manage(TrayModeState(Mutex::new(TrayMode::default())));
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let panel_available = create_panel(app)
        .inspect_err(|error| {
            eprintln!("Unable to create tray player: {error}");
        })
        .is_ok();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let panel_available = false;
    let mut tray = TrayIconBuilder::with_id("bilimusic")
        .tooltip("BiliMusic")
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
    // AppKit opens an attached menu on right mouse down, so macOS keeps the
    // menu. On Windows the panel now answers both buttons, so attaching a menu
    // would only produce the native popup the panel replaces.
    if !panel_available || cfg!(target_os = "macos") {
        tray = tray.menu(&menu);
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        use std::sync::atomic::{AtomicBool, Ordering};
        use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
        if panel_available || cfg!(target_os = "windows") {
            let suppress_release = AtomicBool::new(false);
            tray = tray.on_tray_icon_event(move |tray, event| {
                if cfg!(target_os = "windows")
                    && matches!(
                        event,
                        TrayIconEvent::DoubleClick {
                            button: MouseButton::Left,
                            ..
                        }
                    )
                {
                    suppress_release.store(true, Ordering::Relaxed);
                    let _ = perform(tray.app_handle(), Action::Show);
                    return;
                }
                if let TrayIconEvent::Click {
                    button,
                    button_state,
                    position,
                    rect,
                    ..
                } = event
                {
                    if cfg!(target_os = "windows") && button == MouseButton::Left {
                        let was_double = suppress_release.swap(false, Ordering::Relaxed);
                        if button_state == MouseButtonState::Up && was_double {
                            return;
                        }
                    }
                    if panel_available && button_state == MouseButtonState::Up && opens_panel(button) {
                        /*
                          Left click opens the app, right click opens the menu.

                          The two surfaces used to be two different panels behind the
                          same icon — a now-playing card on the left and a settings
                          menu on the right — which meant neither behaved like a tray
                          icon. Left is what people press to get the window back, so
                          that is what it does now; the menu keeps the panel.
                        */
                        if button == MouseButton::Left {
                            let _ = perform(tray.app_handle(), Action::Show);
                            return;
                        }
                        if let Err(error) = toggle_panel(tray.app_handle(), position, rect, TrayMode::Menu) {
                            eprintln!("Unable to display tray player: {error}");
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
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg(all(test, any(target_os = "macos", target_os = "windows")))]
mod tests {
    use super::opens_panel;
    use tauri::tray::MouseButton;

    #[test]
    fn windows_opens_the_panel_for_both_buttons_and_macos_only_for_the_left() {
        assert!(opens_panel(MouseButton::Left));
        // The middle button is never ours to take.
        assert!(!opens_panel(MouseButton::Middle));
        // Right click opens the panel on Windows and stays out of the way on
        // macOS, where AppKit draws its own status-item menu.
        assert_eq!(opens_panel(MouseButton::Right), cfg!(target_os = "windows"));
    }
}

pub fn update(app: &AppHandle, snapshot: &Snapshot) {
    let state = app.state::<TrayPlayer>();
    let menu_changed = {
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
    if menu_changed {
        let _ = state.update_menu(snapshot);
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
    let state = window.state::<TrayPlayer>();
    state
        .snapshot
        .lock()
        .map(|value| value.clone())
        .map_err(|e| e.to_string())
}

/// Which face the panel should show.
///
/// Read on mount so the first paint is already correct; the `tray-player-mode`
/// event carries later switches while the panel stays open.
#[tauri::command]
pub fn tray_player_mode(window: WebviewWindow) -> Result<TrayMode, String> {
    if window.label() != LABEL {
        return Err("Invalid tray player window".into());
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        Ok(current_mode(&window.app_handle()))
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Ok(TrayMode::default())
    }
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
    /** Change the player volume; `value` is 0..=1. */
    Volume { value: f64 },
    /** Cycle the playback mode the way the main window's control does. */
    PlaybackMode,
    /** Show or hide the floating lyrics window. */
    FloatingLyrics,
    /** Open the settings page in the main window. */
    Settings,
    /** Jump to a position in seconds. */
    Seek { seconds: f64 },
}

/// Forward an action the tray cannot perform itself to the main window.
///
/// The tray panel is a separate webview: it has no player store, so volume and
/// mode changes have to run where that store lives. Emitting rather than
/// duplicating keeps one owner for playback state.
fn emit_to_main(app: &AppHandle, event: &str, payload: impl Serialize + Clone) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.emit(event, payload);
    }
}

#[tauri::command]
pub async fn tray_player_action(window: WebviewWindow, action: Action) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Invalid tray player window".into());
    }
    let app = window.app_handle().clone();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = perform(&handle, action);
    })
    .map_err(|e| e.to_string())
}

fn perform(app: &AppHandle, action: Action) -> tauri::Result<()> {
    match action {
        Action::Dismiss | Action::Show => {
            if let Some(window) = app.get_webview_window(LABEL) {
                window.hide()?;
            }
            if matches!(action, Action::Show) {
                crate::show_main_window(app);
            }
            Ok(())
        }
        Action::Quit => {
            app.exit(0);
            Ok(())
        }
        // Routed to the player store directly rather than through
        // `desktop_media`: that path needs `connectMediaSession`, which the main
        // window installs, so it silently did nothing while the main window was
        // backgrounded behind the panel.
        Action::Previous => {
            emit_to_main(app, "tray-transport", "previous");
            Ok(())
        }
        Action::Toggle => {
            emit_to_main(app, "tray-transport", "toggle");
            Ok(())
        }
        Action::Next => {
            emit_to_main(app, "tray-transport", "next");
            Ok(())
        }
        Action::Volume { value } => {
            emit_to_main(app, "tray-set-volume", value.clamp(0., 1.));
            Ok(())
        }
        Action::PlaybackMode => {
            emit_to_main(app, "tray-cycle-playback-mode", ());
            Ok(())
        }
        Action::FloatingLyrics => {
            emit_to_main(app, "tray-toggle-floating-lyrics", ());
            Ok(())
        }
        Action::Settings => {
            emit_to_main(app, "tray-open-settings", ());
            crate::show_main_window(app);
            Ok(())
        }
        Action::Seek { seconds } => {
            if seconds.is_finite() && seconds >= 0.0 {
                emit_to_main(app, "tray-seek", seconds);
            }
            Ok(())
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn create_panel(app: &AppHandle) -> tauri::Result<()> {
    use tauri::{WebviewUrl, WebviewWindowBuilder, WindowEvent};
    let window =
        WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?window=tray".into()))
            .title("BiliMusic")
            .decorations(false)
            /*
              Opaque, not transparent.

              The panel's height is content-driven, and between "the window is shown"
              and "the resize lands" there is one frame where the window is taller
              than its content. With a transparent window that frame shows the
              desktop through the gap — which is what made the panel look like it had
              a strip of emptiness under the last row. An opaque window with the
              panel colour behind it makes that frame invisible, and the shadow still
              separates the panel from what is behind it.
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
            .inner_size(PANEL_SIZE_MENU.0, PANEL_SIZE_MENU.1)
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

/// Close the panel when the user clicks anywhere outside it.
///
/// The `Focused(false)` handler alone is not enough on Windows. The panel is
/// created with `focused(false)` and only takes focus after `show()`, so a click
/// on the desktop or another app can leave it visible: that click goes to the
/// other window and no focus-loss reaches ours.
///
/// This polls the foreground window instead of installing a low-level mouse
/// hook. A poll is less precise but needs no hook lifetime management, cannot
/// break the message loop, and at 120 ms it is faster than a person notices. The
/// check only runs while the panel is open.
#[cfg(target_os = "windows")]
fn watch_outside_clicks(app: &AppHandle) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    static WATCHING: AtomicBool = AtomicBool::new(false);
    // One watcher per process; a second show() while it runs just continues.
    if WATCHING.swap(true, Ordering::Relaxed) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        // Grace period: right after `show` the foreground window is still
        // whatever had focus a moment ago, and the check would close the panel
        // before it ever appeared to open.
        std::thread::sleep(Duration::from_millis(400));
        loop {
            std::thread::sleep(Duration::from_millis(120));
            let Some(panel) = app.get_webview_window(LABEL) else {
                WATCHING.store(false, Ordering::Relaxed);
                return;
            };
            if !panel.is_visible().unwrap_or(false) {
                WATCHING.store(false, Ordering::Relaxed);
                return;
            }
            // The panel is always_on_top, so when it is open it is usually the
            // foreground window. Anything else means the user moved on.
            let Ok(foreground) = native_foreground_hwnd() else {
                continue;
            };
            let Ok(own) = panel.hwnd() else {
                continue;
            };
            if foreground == windows::Win32::Foundation::HWND(own.0) {
                continue;
            }
            let _ = app.run_on_main_thread({
                let app = app.clone();
                move || {
                    if let Some(panel) = app.get_webview_window(LABEL) {
                        let _ = panel.hide();
                    }
                }
            });
            WATCHING.store(false, Ordering::Relaxed);
            return;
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

/// Resize the panel to the height its content actually needs.
///
/// A fixed panel height is a guess: the menu is shorter when nothing is playing
/// (no now-playing block) and taller when it is, and a guess that is too generous
/// leaves a block of empty space under the last row — which reads as a layout bug,
/// not as breathing room. The page measures its own content and reports it, so the
/// window ends where the content ends.
///
/// The width stays as declared: it is the one dimension that does not depend on
/// content.
#[cfg(any(target_os = "macos", target_os = "windows"))]
#[tauri::command]
pub async fn tray_player_fit(app: AppHandle, height: f64) -> Result<(), String> {
    use tauri::LogicalSize;
    // A menu taller than this would be off the screen; a shorter one is a rendering
    // race, not a real measurement.
    if !height.is_finite() || !(80.0..=900.0).contains(&height) {
        return Ok(());
    }
    // Remember it against the mode that is showing, so the next open of *this* face
    // can size the window before showing it. The other face keeps its own number.
    let mode = current_mode(&app);
    if let Some(state) = app.try_state::<TrayPlayer>() {
        if let Ok(mut remembered) = state.fit_height.lock() {
            remembered.set(mode, height);
        }
    }
    let Some(panel) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    /*
      Re-anchor after resizing.

      `set_size` keeps the top-left corner fixed, so shrinking the window leaves the
      panel floating with empty space below it — the menu's bottom edge no longer
      sits against the tray icon. The panel is anchored bottom-up (`above` the icon
      when there is room, else below it), so the position has to be recomputed against
      the new height, not the old one.

      The anchor is the icon rectangle captured when the panel was opened; without it
      this function would have to guess where the tray is, and the panel would jump to
      a corner.
    */
    let (width, _) = TrayMode::Menu.size();
    /*
      Size first, then position.

      `set_size` keeps the top-left corner and moves the bottom edge. Positioning
      before it would compute the right coordinates and then have the resize undo
      them — which is the gap that has been showing under the panel all along: the
      menu was sized correctly and left floating at its old anchor.
    */
    panel
        .set_size(LogicalSize::new(width, height))
        .map_err(|error| error.to_string())?;
    let anchor = app
        .try_state::<TrayPlayer>()
        .and_then(|state| state.anchor.lock().ok().and_then(|value| *value));
    if let Some((icon_x, icon_y, icon_w, icon_h, work_left, work_top, work_right, work_bottom, scale)) = anchor {
        let width = TrayMode::Menu.size().0 * scale;
        let height = height * scale;
        let gap = 7. * scale;
        let x = (icon_x + (icon_w - width) / 2.).clamp(work_left, (work_right - width).max(work_left));
        let above = icon_y - height - gap;
        let below = icon_y + icon_h + gap;
        let y = if above >= work_top { above } else { below }.clamp(work_top, (work_bottom - height).max(work_top));
        let _ = panel.set_position(tauri::PhysicalPosition::new(x.round() as i32, y.round() as i32));
    }
    Ok(())
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn toggle_panel(
    app: &AppHandle,
    cursor: tauri::PhysicalPosition<f64>,
    rect: tauri::Rect,
    mode: TrayMode,
) -> tauri::Result<()> {
    use tauri::{LogicalSize, PhysicalPosition};
    let Some(panel) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    // Clicking the same button again closes; clicking the other button switches
    // face in place rather than closing and reopening, which would flicker.
    if panel.is_visible()? && current_mode(app) == mode {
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
    let gap = 7. * scale;
    let left = f64::from(work.position.x);
    let top = f64::from(work.position.y);
    let right = left + f64::from(work.size.width);
    let bottom = top + f64::from(work.size.height);
    let (logical_width, declared_height) = mode.size();
    /*
      Use the height the page last measured, when there is one.

      The declared size is a guess that has to serve both states — with and without
      a now-playing block — so it is always a little wrong, and the panel showed at
      the guess and shrank a frame later. The remembered measurement is what the
      content actually needed, so position and size are right before the window is
      shown.
    */
    let logical_height = app
        .try_state::<TrayPlayer>()
        .and_then(|state| state.fit_height.lock().ok().and_then(|heights| heights.get(mode)))
        .unwrap_or(declared_height);
    let width = logical_width * scale;
    let height = logical_height * scale;
    let above = icon.y - height - gap;
    let below = icon.y + icon_size.height + gap;
    let x = (icon.x + (icon_size.width - width) / 2.).clamp(left, (right - width).max(left));
    let y = if above >= top { above } else { below }.clamp(top, (bottom - height).max(top));
    panel.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32))?;
    /*
      Remember where the icon is, so `tray_player_fit` can re-anchor the panel after
      it resizes. `set_size` keeps the top-left corner and moves the bottom edge, and
      the panel is anchored by its bottom edge — without this the menu shrinks away
      from the tray icon and leaves the gap under it.
    */
    if let Some(state) = app.try_state::<TrayPlayer>() {
        if let Ok(mut anchor) = state.anchor.lock() {
            *anchor = Some((icon.x, icon.y, icon_size.width, icon_size.height, left, top, right, bottom, scale));
        }
    }
    panel.set_size(LogicalSize::new(logical_width, logical_height))?;
    set_mode(app, mode);
    panel.show()?;
    panel.set_focus()?;
    // Start watching for a click that lands anywhere else. Done after focus so
    // the panel is already the foreground window when the first tick runs.
    watch_outside_clicks(app);
    Ok(())
}

/// Record the mode and tell the panel which face to render.
///
/// Written to shared state *and* emitted, because the panel reads the command on
/// mount: when the panel is already hidden and about to be shown again, an event
/// alone would race the React render.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn set_mode(app: &AppHandle, mode: TrayMode) {
    if let Some(state) = app.try_state::<TrayModeState>() {
        *state.0.lock().unwrap_or_else(|error| error.into_inner()) = mode;
    }
    let _ = app.emit_to(LABEL, "tray-player-mode", mode);
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn current_mode(app: &AppHandle) -> TrayMode {
    app.try_state::<TrayModeState>()
        .map(|state| *state.0.lock().unwrap_or_else(|error| error.into_inner()))
        .unwrap_or_default()
}

/// The mode the panel was last opened in, so a second click on the same button
/// can toggle it shut.
#[cfg(any(target_os = "macos", target_os = "windows"))]
struct TrayModeState(Mutex<TrayMode>);
