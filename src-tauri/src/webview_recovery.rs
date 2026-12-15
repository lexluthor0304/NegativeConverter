//! Recovery after WebKit stopped the page's WebContent process (macOS, iOS).
//!
//! Duplicate termination callbacks are coalesced and WebKit is left time to
//! release memory before another page is created (#298 P0: three iOS
//! terminations in 250 ms). The page is then loaded again as a new
//! navigation, never with `reload()`: after a termination WebKit's reload
//! goes back to the history item with the form state it saved when the
//! window was last hidden, and a file input that still held its files makes
//! the new process name paths it was never given. The network process stops
//! that process for it, the next reload does the same, and the window
//! flashes through some twenty reloads a second until the app is quit
//! (measured on macOS 27.2: 419 in 20 s after one memory-limit kill). A new
//! navigation restores nothing, and the backoff bounds any other page that
//! dies as soon as it loads.
use std::sync::Mutex;

const QUIET_RESET_MS: u64 = 60_000;
const DELAYS_MS: [u64; 6] = [500, 1_000, 2_000, 4_000, 10_000, 30_000];

#[derive(Default)]
struct RecoveryState {
    pending: bool,
    last_at: Option<u64>,
    attempts: usize,
}

#[derive(Default)]
pub struct ReloadBackoff(Mutex<RecoveryState>);

impl ReloadBackoff {
    /// None means the already scheduled reload owns recovery. The clock is
    /// supplied by the host so tests cover bursts without waiting in real time.
    pub fn schedule(&self, now_ms: u64) -> Option<u64> {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if state.pending {
            return None;
        }
        if state.last_at.is_none_or(|at| now_ms.saturating_sub(at) >= QUIET_RESET_MS) {
            state.attempts = 0;
        }
        let delay = DELAYS_MS[state.attempts.min(DELAYS_MS.len() - 1)];
        state.attempts = state.attempts.saturating_add(1);
        state.last_at = Some(now_ms);
        state.pending = true;
        Some(delay)
    }

    pub fn ready(&self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).pending = false;
    }
}

/// The address the webview last started to load: where recovery navigates.
#[derive(Default)]
pub struct LoadedPage(Mutex<Option<String>>);

impl LoadedPage {
    /// `about:` pages (the blank page of a webview without content) are not
    /// the app.
    pub fn started(&self, url: &str) {
        if url.is_empty() || url.starts_with("about:") {
            return;
        }
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(url.to_owned());
    }

    pub fn address(&self) -> Option<String> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

/// Loads the app's page into a webview whose WebContent process is gone.
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub fn load_again<R: tauri::Runtime>(webview: &tauri::Webview<R>) {
    let address = tauri::Manager::state::<LoadedPage>(webview)
        .address()
        .and_then(|address| address.parse::<tauri::Url>().ok());
    let result = match address {
        Some(url) => webview.navigate(url),
        // No page ever started to load: nothing was saved to restore either.
        None => webview.reload(),
    };
    if let Err(err) = result {
        eprintln!("[webview] loading the page again after termination failed: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::{LoadedPage, ReloadBackoff};

    #[test]
    fn recovery_navigates_to_the_last_app_page() {
        let page = LoadedPage::default();
        assert_eq!(page.address(), None);
        page.started("about:blank");
        assert_eq!(page.address(), None);
        page.started("tauri://localhost/");
        page.started("about:blank");
        page.started("");
        assert_eq!(page.address().as_deref(), Some("tauri://localhost/"));
        page.started("tauri://localhost/?workspace=classic");
        assert_eq!(page.address().as_deref(), Some("tauri://localhost/?workspace=classic"));
    }

    #[test]
    fn termination_burst_queues_one_reload() {
        let policy = ReloadBackoff::default();
        assert_eq!(policy.schedule(100), Some(500));
        assert_eq!(policy.schedule(150), None);
        assert_eq!(policy.schedule(250), None);
        policy.ready();
        assert_eq!(policy.schedule(700), Some(1_000));
    }

    #[test]
    fn repeated_terminations_back_off_with_a_bound() {
        let policy = ReloadBackoff::default();
        let mut now = 0;
        for expected in [500, 1_000, 2_000, 4_000, 10_000, 30_000, 30_000] {
            assert_eq!(policy.schedule(now), Some(expected));
            now += expected;
            policy.ready();
        }
    }

    #[test]
    fn healthy_interval_resets_backoff() {
        let policy = ReloadBackoff::default();
        assert_eq!(policy.schedule(0), Some(500));
        policy.ready();
        assert_eq!(policy.schedule(800), Some(1_000));
        policy.ready();
        assert_eq!(policy.schedule(60_800), Some(500));
    }
}
