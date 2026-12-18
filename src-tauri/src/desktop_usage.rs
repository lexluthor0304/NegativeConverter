//! Deliberately small, opt-in desktop counters. A WebView can signal two
//! milestones but cannot choose the URL, headers, payload fields or version.
//! Closing the app discards all in-flight work. No event queue or identifier.
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{async_runtime::JoinHandle, Manager, State};

const URL: &str = "https://negative-converter.tokugai.com/api/desktop-usage";
// A change in the scope of collection requires fresh consent.
const OPT_IN: &[u8] = b"desktop-usage-v1\n";

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Milestone {
    Develop,
    Export,
}

#[derive(Serialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Event {
    Start,
    Develop,
    Export,
}

#[derive(Serialize)]
struct Counter {
    v: u8,
    event: Event,
    os: &'static str,
    channel: &'static str,
    version: &'static str,
}

fn counter(event: Event) -> Counter {
    Counter {
        v: 1,
        event,
        os: std::env::consts::OS,
        channel: if cfg!(all(target_os = "macos", feature = "mac-app-store")) {
            "mac-store"
        } else {
            "standalone"
        },
        // Do not include pre-release labels, paths, build tags or commit IDs.
        version: concat!(
            env!("CARGO_PKG_VERSION_MAJOR"),
            ".",
            env!("CARGO_PKG_VERSION_MINOR"),
            ".",
            env!("CARGO_PKG_VERSION_PATCH")
        ),
    }
}

fn request(event: Event) -> Option<(reqwest::Client, reqwest::Request)> {
    // Keep a single TLS provider across the updater and this client. Ring
    // lacks hybrid PQ exchange. Switch the pair together when the updater
    // migrates. We don't disable certificate or hostname validation.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        #[allow(deprecated, reason = "match tauri-plugin-updater's ring provider")]
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .referer(false)
        .retry(reqwest::retry::never())
        .timeout(Duration::from_secs(4))
        .build()
        .ok()?;
    let req = client
        .post(URL)
        .header("Content-Type", "application/json")
        .body(serde_json::to_vec(&counter(event)).ok()?)
        .build()
        .ok()?;
    Some((client, req))
}

fn send(event: Event) -> JoinHandle<()> {
    tauri::async_runtime::spawn(async move {
        if let Some((client, req)) = request(event) {
            // Never let connectivity, status or a response affect the editor.
            let _ = client.execute(req).await;
        }
    })
}

enum Storage {
    // Dev and debug builds have an independent, in-memory toggle. They never
    // read release consent or call the production endpoint.
    Preview,
    File(PathBuf),
}

fn opted_in(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() == OPT_IN.len() as u64)
        && fs::read(path).is_ok_and(|data| data == OPT_IN)
}

fn revoke(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn persist(path: &Path, enabled: bool) -> io::Result<()> {
    if !enabled {
        return revoke(path);
    }
    if opted_in(path) {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    // Never follow or overwrite an unexpected target. A short write is not consent.
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    if let Err(err) = file.write_all(OPT_IN).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = revoke(path);
        return Err(err);
    }
    Ok(())
}

#[derive(Serialize, Clone, Copy)]
pub struct Status {
    enabled: bool,
    preview: bool,
}

struct Session {
    storage: Storage,
    enabled: bool,
    seen: [bool; 3],
    tasks: Vec<JoinHandle<()>>,
}

impl Session {
    fn new(storage: Storage) -> Self {
        let enabled = matches!(&storage, Storage::File(path) if opted_in(path));
        Self {
            storage,
            enabled,
            seen: [false; 3],
            tasks: Vec::new(),
        }
    }

    fn status(&self) -> Status {
        Status {
            enabled: self.enabled,
            preview: matches!(self.storage, Storage::Preview),
        }
    }

    fn stop(&mut self) {
        self.enabled = false;
        for task in self.tasks.drain(..) {
            task.abort();
        }
    }

    fn change(&mut self, enabled: bool) -> io::Result<()> {
        // Stop this process immediately, even if the disk can't be updated.
        if !enabled {
            self.stop();
        }
        if let Storage::File(ref path) = self.storage {
            persist(path, enabled)?;
        }
        self.enabled = enabled;
        Ok(())
    }

    fn count(&mut self, event: Event, dispatch: impl FnOnce(Event) -> JoinHandle<()>) {
        // WebContent can be recreated without restarting Tauri. Limit counts
        // in the process, even over a reload or a disable/re-enable cycle.
        if !self.enabled || self.seen[event as usize] {
            return;
        }
        if let Storage::File(ref path) = self.storage {
            if !opted_in(path) {
                self.stop();
                return;
            }
            self.tasks.push(dispatch(event));
        }
        self.seen[event as usize] = true;
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.stop();
    }
}

pub struct DesktopUsage(Option<Mutex<Session>>);

// Keep the shared App Store record free of usage collection until its
// disclosure covers Product Interaction. Do not read a standalone opt-in.
fn supports_usage() -> bool {
    !cfg!(any(
        feature = "mac-app-store",
        feature = "perf-harness",
        feature = "p0-fixtures"
    ))
}

impl DesktopUsage {
    pub fn new(app: &tauri::AppHandle) -> Self {
        let storage = if !supports_usage() {
            None
        } else if cfg!(debug_assertions) || tauri::is_dev() {
            Some(Storage::Preview)
        } else {
            app.path()
                .app_local_data_dir()
                .ok()
                .map(|dir| Storage::File(dir.join("desktop-usage-v1.opt-in")))
        };
        Self(storage.map(|s| Mutex::new(Session::new(s))))
    }
}

#[tauri::command]
pub fn desktop_usage_status(state: State<'_, DesktopUsage>) -> Option<Status> {
    let mut session = state.0.as_ref()?.lock().ok()?;
    session.count(Event::Start, send);
    Some(session.status())
}

#[tauri::command]
pub fn set_desktop_usage(state: State<'_, DesktopUsage>, enabled: bool) -> Result<Status, ()> {
    let mut session = state.0.as_ref().ok_or(())?.lock().map_err(|_| ())?;
    session.change(enabled).map_err(|_| ())?;
    if enabled {
        // Opting in starts a session now. No earlier actions are replayed.
        session.count(Event::Start, send);
    }
    Ok(session.status())
}

#[tauri::command]
pub fn desktop_usage_milestone(state: State<'_, DesktopUsage>, milestone: Milestone) {
    if let Some(mut session) = state.0.as_ref().and_then(|state| state.lock().ok()) {
        session.count(
            match milestone {
                Milestone::Develop => Event::Develop,
                Milestone::Export => Event::Export,
            },
            send,
        );
    }
}

#[cfg(test)]
mod tests;
