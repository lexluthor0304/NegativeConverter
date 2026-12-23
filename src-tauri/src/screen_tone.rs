//! The frame around the page in the tone of the page (negative2positive/src/app/screenTone.js):
//! the light table is light and the workbench dark, whatever the system is set to.

/// The title bar, the menus and the file dialogs.
#[cfg(desktop)]
#[tauri::command]
pub fn set_screen_tone(window: tauri::WebviewWindow, dark: bool) -> Result<(), String> {
    let theme = if dark { tauri::Theme::Dark } else { tauri::Theme::Light };
    window.set_theme(Some(theme)).map_err(|err| err.to_string())
}

/// The clock and the battery, which stand on the page itself, and every sheet and picker over
/// it: they belong to the UIWindow. tao has no call for this.
#[cfg(target_os = "ios")]
#[tauri::command]
pub fn set_screen_tone(window: tauri::WebviewWindow, dark: bool) -> Result<(), String> {
    use objc2::{msg_send, runtime::AnyObject};
    let style: isize = if dark { 2 } else { 1 }; // UIUserInterfaceStyle
    window
        .with_webview(move |webview| unsafe {
            // SAFETY: with_webview runs on the main thread, and the controller outlives the call.
            let Some(controller) = webview.view_controller().cast::<AnyObject>().as_ref() else { return };
            let view: Option<&AnyObject> = msg_send![controller, view];
            let Some(view) = view else { return };
            let screen: Option<&AnyObject> = msg_send![view, window];
            if let Some(screen) = screen {
                let _: () = msg_send![screen, setOverrideUserInterfaceStyle: style];
            }
        })
        .map_err(|err| err.to_string())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn set_screen_tone(_dark: bool) {}
