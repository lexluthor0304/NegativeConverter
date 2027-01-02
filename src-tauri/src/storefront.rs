//! Whether this copy comes from the China mainland App Store, where the app offers no generative
//! model (docs/mas-release.md, "China mainland"). The page then fills repairs without one
//! (`PlatformCapabilities::ai_repair`). Nothing of this leaves the device.
//!
//! StoreKit knows the store of the account on this device. Its first answer is empty and starts
//! the lookup; the country is there about a tenth of a second later. Reading it may take long, so
//! a thread of its own does. What is kept between starts is a yes or a no, for a start that gets
//! no answer (offline), and never the country.

use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, PoisonError};
use std::time::Duration;

/// Every iPhone and iPad build, and the Mac build made for the store (scripts/build-mas.sh).
/// A direct download has no store and offers everything.
const FROM_APP_STORE: bool = cfg!(any(target_os = "ios", all(target_os = "macos", feature = "mac-app-store")));

/// How long a start that knows nothing waits for StoreKit. The page waits 1.5 s for the whole
/// answer (platform.js) and offers no AI repair without it.
const FIRST_ANSWER_WAIT: Duration = Duration::from_secs(1);

/// And a start that was told "no" before: the account may have moved to the mainland since.
const LATER_ANSWER_WAIT: Duration = Duration::from_millis(300);

#[derive(Default)]
pub struct Storefront {
    /// StoreKit's answer in this run.
    china_mainland: Mutex<Option<bool>>,
    answered: Condvar,
}

/// ISO 3166-1: StoreKit names a country with three letters, the system's region with two. Hong
/// Kong, Macao and Taiwan have stores and codes of their own.
fn is_china_mainland(country: &str) -> bool {
    matches!(country, "CHN" | "CN")
}

/// The store's answer, else the one of an earlier start, else the region the device is set to.
fn offers(store: Option<bool>, kept: Option<bool>, region: Option<bool>) -> bool {
    !store.or(kept).or(region).unwrap_or(false)
}

/// A kept "yes" needs no waiting: an app without the model is right in every store.
fn patience(kept: Option<bool>) -> Duration {
    match kept {
        None => FIRST_ANSWER_WAIT,
        Some(false) => LATER_ANSWER_WAIT,
        Some(true) => Duration::ZERO,
    }
}

impl Storefront {
    fn answer(&self, china_mainland: bool) {
        *self.china_mainland.lock().unwrap_or_else(PoisonError::into_inner) = Some(china_mainland);
        self.answered.notify_all();
    }

    /// The answer, waited for when there is none yet.
    fn answer_within(&self, wait: Duration) -> Option<bool> {
        let none_yet = self.china_mainland.lock().unwrap_or_else(PoisonError::into_inner);
        *self
            .answered
            .wait_timeout_while(none_yet, wait, |answer| answer.is_none())
            .unwrap_or_else(PoisonError::into_inner)
            .0
    }

    fn offers_ai_repair(&self, kept: Option<bool>, region: Option<bool>) -> bool {
        offers(self.answer_within(patience(kept)), kept, region)
    }
}

fn kept_at(app: &tauri::AppHandle) -> Option<PathBuf> {
    Some(tauri::Manager::path(app).app_config_dir().ok()?.join("china-mainland-store"))
}

fn read_kept(path: &Path) -> Option<bool> {
    match std::fs::read_to_string(path).ok()?.as_str() {
        "yes" => Some(true),
        "no" => Some(false),
        _ => None,
    }
}

fn keep(path: &Path, china_mainland: bool) -> std::io::Result<()> {
    if read_kept(path) == Some(china_mainland) {
        return Ok(());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, if china_mainland { "yes" } else { "no" })
}

/// Asks StoreKit until it answers: ten times a second at the start, then every ten seconds for a
/// quarter of an hour (the network may come later).
pub fn look_up(app: &tauri::AppHandle) {
    if !FROM_APP_STORE {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        for attempt in 0..120 {
            if let Some(country) = system::store_country() {
                let china_mainland = is_china_mainland(&country);
                tauri::Manager::state::<Storefront>(&app).answer(china_mainland);
                if let Some(Err(err)) = kept_at(&app).map(|path| keep(&path, china_mainland)) {
                    eprintln!("[storefront] the answer could not be kept: {err}");
                }
                return;
            }
            std::thread::sleep(if attempt < 30 { Duration::from_millis(100) } else { Duration::from_secs(10) });
        }
    });
}

/// Whether the page may offer the generative repair model. Blocks for at most `FIRST_ANSWER_WAIT`.
pub fn offers_ai_repair(app: &tauri::AppHandle) -> bool {
    // Debug builds: `NC_STOREFRONT=CHN` is a copy from that store.
    #[cfg(debug_assertions)]
    if let Ok(country) = std::env::var("NC_STOREFRONT") {
        return !is_china_mainland(&country);
    }
    if !FROM_APP_STORE {
        return true;
    }
    let kept = kept_at(app).and_then(|path| read_kept(&path));
    let region = system::region().map(|country| is_china_mainland(&country));
    tauri::Manager::state::<Storefront>(app).offers_ai_repair(kept, region)
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod system {
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::{msg_send, sel};
    use std::ffi::{c_char, CStr};

    // The classes are looked up by name, so a direct download links no StoreKit. An iPhone build
    // is linked by Xcode (gen/apple/project.yml).
    #[cfg(any(target_os = "ios", all(target_os = "macos", feature = "mac-app-store")))]
    #[link(name = "StoreKit", kind = "framework")]
    extern "C" {}

    /// `SKPaymentQueue.defaultQueue.storefront.countryCode` (iOS 13, macOS 10.15). Its successor,
    /// StoreKit 2's `Storefront.current`, can be called from Swift alone.
    pub fn store_country() -> Option<String> {
        autoreleasepool(|_| {
            // SAFETY: documented properties without arguments; each returns an object or nil.
            unsafe {
                let queue: Option<Retained<AnyObject>> = msg_send![AnyClass::get(c"SKPaymentQueue")?, defaultQueue];
                let queue = queue?;
                let answers: bool = msg_send![&*queue, respondsToSelector: sel!(storefront)];
                if !answers {
                    return None;
                }
                let storefront: Option<Retained<AnyObject>> = msg_send![&*queue, storefront];
                country_code(&*storefront?)
            }
        })
    }

    /// The region in the system's settings.
    pub fn region() -> Option<String> {
        autoreleasepool(|_| {
            // SAFETY: as above.
            unsafe {
                let locale: Option<Retained<AnyObject>> = msg_send![AnyClass::get(c"NSLocale")?, currentLocale];
                country_code(&*locale?)
            }
        })
    }

    /// SAFETY: `object` has a `countryCode` property that holds an NSString or nil.
    unsafe fn country_code(object: &AnyObject) -> Option<String> {
        let code: Option<Retained<AnyObject>> = msg_send![object, countryCode];
        let utf8: *const c_char = msg_send![&*code?, UTF8String];
        (!utf8.is_null()).then(|| CStr::from_ptr(utf8).to_string_lossy().into_owned())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "ios")))]
mod system {
    pub fn store_country() -> Option<String> {
        None
    }

    pub fn region() -> Option<String> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_mainland_store_withholds_ai_repair() {
        for country in ["CHN", "CN"] {
            assert!(is_china_mainland(country));
        }
        for country in ["HKG", "HK", "MAC", "MO", "TWN", "TW", "JPN", "USA", "CHE", "CH", "", "chn"] {
            assert!(!is_china_mainland(country), "{country}");
        }
    }

    #[test]
    fn the_store_is_asked_before_what_was_kept_and_the_region_last() {
        // A Chinese account on a device set to Japan, and the other way round.
        assert!(!offers(Some(true), Some(false), Some(false)));
        assert!(offers(Some(false), Some(true), Some(true)));
        // Offline: what the store said before.
        assert!(!offers(None, Some(true), Some(false)));
        assert!(offers(None, Some(false), Some(true)));
        // The first start, offline.
        assert!(!offers(None, None, Some(true)));
        assert!(offers(None, None, Some(false)));
        assert!(offers(None, None, None));
    }

    #[test]
    fn an_answer_ends_the_wait_and_its_absence_does_not_hold_the_page() {
        let store = std::sync::Arc::new(Storefront::default());
        assert_eq!(store.answer_within(Duration::from_millis(20)), None);
        let answering = store.clone();
        let thread = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(30));
            answering.answer(true);
        });
        let started = std::time::Instant::now();
        assert_eq!(store.answer_within(Duration::from_secs(20)), Some(true));
        assert!(started.elapsed() < Duration::from_secs(10));
        thread.join().unwrap();
        assert_eq!(store.answer_within(Duration::ZERO), Some(true));
    }

    #[test]
    fn an_account_that_moved_to_the_mainland_is_noticed_at_the_next_start() {
        // The last start was told "no"; StoreKit says otherwise a moment after the page asked.
        let store = std::sync::Arc::new(Storefront::default());
        let answering = store.clone();
        let thread = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(30));
            answering.answer(true);
        });
        assert!(!store.offers_ai_repair(Some(false), Some(false)));
        thread.join().unwrap();

        // Without an answer the kept one holds, and the page (1.5 s) has it in time.
        let silent = Storefront::default();
        assert!(silent.offers_ai_repair(Some(false), Some(true)));
        assert!(!silent.offers_ai_repair(Some(true), Some(false)));
        assert_eq!(patience(Some(true)), Duration::ZERO);
        assert!(patience(Some(false)) < patience(None) && patience(None) < Duration::from_millis(1500));
    }

    #[test]
    fn a_yes_or_a_no_is_all_that_is_kept() {
        let dir = std::env::temp_dir().join(format!("nc-storefront-{}", std::process::id()));
        let path = dir.join("nested").join("china-mainland-store");
        assert_eq!(read_kept(&path), None);
        for china_mainland in [true, false, false] {
            keep(&path, china_mainland).unwrap();
            assert_eq!(read_kept(&path), Some(china_mainland));
        }
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "no");
        std::fs::write(&path, "CHN").unwrap();
        assert_eq!(read_kept(&path), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// The system calls behind it run on every Mac build: a region, and no store without StoreKit.
    #[cfg(target_os = "macos")]
    #[test]
    fn the_system_names_its_region() {
        if let Some(region) = system::region() {
            assert!(region.len() == 2 || region.len() == 3, "{region}");
        }
        if !FROM_APP_STORE {
            let _ = system::store_country();
        }
    }
}
