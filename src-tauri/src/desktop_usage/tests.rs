use super::*;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    mpsc,
};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "nc-usage-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
    fn path(&self) -> PathBuf {
        self.0.join("v1.opt-in")
    }
    fn open(&self) -> Session {
        Session::new(Storage::File(self.path()))
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn forbidden(_: Event) -> JoinHandle<()> {
    panic!("must not send")
}

fn pending(_: Event) -> JoinHandle<()> {
    tauri::async_runtime::spawn(std::future::pending())
}

#[test]
fn no_consent_means_no_disk_writes_or_reports() {
    let fixture = Fixture::new();
    let mut s = fixture.open();
    assert!(!s.status().enabled && !s.status().preview);
    for event in [Event::Start, Event::Develop, Event::Export] {
        s.count(event, forbidden);
    }
    assert_eq!(fs::read_dir(&fixture.0).unwrap().count(), 0);
    assert_eq!(s.seen, [false; 3]);
    for value in ["", "true", "desktop-usage-v2\n", "desktop-usage-v1"] {
        fs::write(fixture.path(), value).unwrap();
        let mut s = fixture.open();
        assert!(!s.status().enabled);
        s.count(Event::Start, forbidden);
    }
}

#[test]
fn consent_survives_restart_but_counters_do_not() {
    let fixture = Fixture::new();
    let mut s = fixture.open();
    s.count(Event::Develop, forbidden);
    s.change(true).unwrap();
    assert_eq!(fs::read(fixture.path()).unwrap(), OPT_IN);
    assert!(s.status().enabled);
    s.count(Event::Start, pending);
    assert_eq!(s.tasks.len(), 1); // no replay
    for event in [Event::Develop, Event::Export] {
        s.count(event, pending);
    }
    assert_eq!(s.tasks.len(), 3);
    for event in [Event::Start, Event::Develop, Event::Export] {
        s.count(event, forbidden);
    }
    s.change(false).unwrap();
    assert!(!s.status().enabled);
    assert!(!fixture.path().exists());
    assert!(s.tasks.is_empty());
    s.change(true).unwrap();
    for event in [Event::Start, Event::Develop, Event::Export] {
        s.count(event, forbidden);
    }
    drop(s);
    let mut second = fixture.open();
    assert!(second.status().enabled);
    second.count(Event::Start, pending);
    assert_eq!(second.tasks.len(), 1);
    second.change(false).unwrap();
    assert!(!fixture.open().status().enabled);
}

#[test]
fn revocation_aborts_ongoing_tasks_and_another_process_fails_closed() {
    let fixture = Fixture::new();
    let mut first = fixture.open();
    first.change(true).unwrap();
    let mut second = fixture.open();
    let (tx, rx) = mpsc::channel::<()>();
    first.count(Event::Start, move |_| {
        tauri::async_runtime::spawn(async move {
            std::future::pending::<()>().await;
            drop(tx);
        })
    });
    assert_eq!(rx.try_recv(), Err(mpsc::TryRecvError::Empty));
    first.change(false).unwrap();
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(3)),
        Err(mpsc::RecvTimeoutError::Disconnected)
    );
    first.count(Event::Develop, forbidden);
    second.count(Event::Export, forbidden);
    assert!(!second.status().enabled);
}

#[test]
fn failed_write_does_not_enable_and_failed_revocation_stops_current_session() {
    let fixture = Fixture::new();
    let mut s = fixture.open();
    fs::create_dir(fixture.path()).unwrap();
    assert!(s.change(true).is_err());
    s.count(Event::Start, forbidden);
    fs::remove_dir(fixture.path()).unwrap();
    s.change(true).unwrap();
    s.count(Event::Start, pending);
    fs::remove_file(fixture.path()).unwrap();
    fs::create_dir(fixture.path()).unwrap();
    assert!(s.change(false).is_err());
    assert!(!s.status().enabled);
    assert!(s.tasks.is_empty());
    s.count(Event::Develop, forbidden);
}

#[test]
fn preview_has_an_independent_ephemeral_switch() {
    let mut s = Session::new(Storage::Preview);
    assert!(s.status().preview);
    assert!(!s.status().enabled);
    s.change(true).unwrap();
    for event in [Event::Start, Event::Develop, Event::Export] {
        s.count(event, forbidden);
    }
    assert_eq!(s.seen, [true; 3]);
    assert!(s.tasks.is_empty());
    assert!(!Session::new(Storage::Preview).status().enabled);
}

#[test]
fn native_request_is_an_allowlisted_counter_without_webview_metadata() {
    for (event, name) in [
        (Event::Start, "start"),
        (Event::Develop, "develop"),
        (Event::Export, "export"),
    ] {
        let (_, req) = tauri::async_runtime::block_on(async { request(event).unwrap() });
        assert_eq!(req.method(), "POST");
        assert_eq!(
            req.url().as_str(),
            "https://negative-converter.tokugai.com/api/desktop-usage"
        );
        assert_eq!(req.headers().len(), 1);
        assert_eq!(req.headers()["content-type"], "application/json");
        let data = req.body().unwrap().as_bytes().unwrap();
        assert!(data.len() <= 128);
        let expected = serde_json::json!({
            "v": 1,
            "event": name,
            "os": std::env::consts::OS,
            "channel": if cfg!(all(target_os="macos", feature="mac-app-store")) {"mac-store"} else {"standalone"},
            "version": format!("{}.{}.{}", env!("CARGO_PKG_VERSION_MAJOR"), env!("CARGO_PKG_VERSION_MINOR"), env!("CARGO_PKG_VERSION_PATCH"))
        });
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(data).unwrap(),
            expected
        );
    }
    for name in ["start", "photo.jpg", "contact", "unknown"] {
        assert!(serde_json::from_str::<Milestone>(&format!("\"{name}\"")).is_err());
    }
}

#[test]
fn only_standalone_builds_offer_usage_reporting() {
    #[cfg(any(
        feature = "mac-app-store",
        feature = "perf-harness",
        feature = "p0-fixtures"
    ))]
    assert!(!supports_usage());
    #[cfg(not(any(
        feature = "mac-app-store",
        feature = "perf-harness",
        feature = "p0-fixtures"
    )))]
    assert!(supports_usage());
}
