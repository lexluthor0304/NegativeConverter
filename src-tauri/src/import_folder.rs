//! Session-scoped, non-recursive import grants. The native picker is the only
//! way to create a grant; every chunk is checked against that active grant.
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::{collections::HashMap, fs, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}, sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}}, time::{Duration, Instant, UNIX_EPOCH}};
use tauri::{Emitter, Manager, State};

// Must equal IMPORT_CHUNK_BYTES in desktopImportReader.js (its test reads this
// line): a 90 MB DNG takes 12 reads instead of about 90.
const IMPORT_CHUNK_LIMIT: u64 = 8 * 1024 * 1024;

#[derive(Default)]
pub struct ImportWatch { active: Mutex<Option<Active>> }
impl ImportWatch {
    /// Ends the active watch, if any. A reloaded page no longer listens for
    /// its arrivals (#241).
    pub fn stop(&self) {
        *self.active.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
    }
    /// The folder the user granted in the picker, while its watch is active:
    /// where a tethered camera's photos are written (tether/mod.rs).
    /// The arrival of a file the app itself just wrote into the granted folder.
    pub fn tethered_arrival(&self, path: &Path) -> Option<Arrival> {
        let grant = self.active.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let active = grant.as_ref()?;
        if !scoped(&active.directory, path) { return None; }
        let (size, modified) = fingerprint(path)?;
        Some(Arrival { name: path.file_name()?.to_string_lossy().into(), path: path.to_string_lossy().into(), size, modified, session: active.session.clone(), tethered: true })
    }
    pub fn directory(&self) -> Option<PathBuf> {
        self.active.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).as_ref().map(|active| active.directory.clone())
    }
}
struct Active { directory: PathBuf, stop: Arc<AtomicBool>, session: String }
impl Drop for Active { fn drop(&mut self) { self.stop.store(true, Ordering::Relaxed); } }
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Arrival { path: String, name: String, size: u64, modified: String, session: String,
    /// Written by the tethered camera (tether/mod.rs): whole already, so the page queues it at once.
    tethered: bool }
#[derive(Serialize)]
pub struct WatchResult { path: String, session: String,
    /// Photos that were in the folder already and are left where they are.
    existing: usize }

pub fn supported(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|x| x.to_str()) else { return false; };
    if name.starts_with('.') || name.starts_with('~') { return false; }
    // The camera RAW list is CAMERA_RAW_EXTENSIONS in importFormats.js (its
    // test reads these lines), so a watched folder takes what an import does.
    matches!(path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str(),
        "jpg" | "jpeg" | "png" | "tif" | "tiff" | "heic" | "heif" | "hif" | "webp" | "bmp"
        | "3fr" | "arw" | "cr2" | "cr3" | "crw" | "dcr" | "dng" | "erf" | "fff" | "iiq" | "kdc" | "mef" | "mos" | "mrw"
        | "nef" | "nefx" | "nrw" | "orf" | "pef" | "raf" | "raw" | "rw2" | "rwl" | "sr2" | "srf" | "srw" | "x3f")
}
fn fingerprint(path: &Path) -> Option<(u64, String)> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() == 0 { return None; }
    Some((meta.len(), meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_nanos().to_string()))
}
pub(crate) fn scoped(directory: &Path, path: &Path) -> bool {
    supported(path) && fs::symlink_metadata(path).map(|m| m.is_file() && !m.file_type().is_symlink()).unwrap_or(false)
        && path.canonicalize().ok().and_then(|p| p.parent().map(Path::to_path_buf)).as_deref() == Some(directory)
}
fn stable(previous: &(u64, String), current: &(u64, String), quiet: Duration) -> bool {
    previous == current && quiet >= Duration::from_secs(1)
}

// The folder of the last grant, so the next launch can watch it again without
// the picker. Only the picker writes it and only this module reads it: the
// page never names a path. (Inside the App Store sandbox a path alone gives no
// access after a relaunch; there the remembered folder fails to open and the
// page falls back to the picker.)
fn remembered_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|directory| directory.join("watch-folder.txt"))
}
fn remember(app: &tauri::AppHandle, directory: &Path) {
    let Some(file) = remembered_file(app) else { return; };
    if let Some(parent) = file.parent() { let _ = fs::create_dir_all(parent); }
    if let Err(error) = fs::write(&file, directory.to_string_lossy().as_bytes()) { eprintln!("[watch] could not remember the folder: {error}"); }
}
/// The remembered folder when it still exists and can be listed.
fn remembered(app: &tauri::AppHandle) -> Option<PathBuf> {
    let text = fs::read_to_string(remembered_file(app)?).ok()?;
    let directory = PathBuf::from(text.trim()).canonicalize().ok()?;
    (directory.is_dir() && fs::read_dir(&directory).is_ok()).then_some(directory)
}
/// What lies in a folder before it is watched, and how many of it are photos.
fn already_in(directory: &Path) -> std::io::Result<(HashMap<PathBuf, (u64, String)>, usize)> {
    let mut found = HashMap::new();
    for entry in fs::read_dir(directory)?.flatten() {
        if let Some(fp) = fingerprint(&entry.path()) { found.insert(entry.path(), fp); }
    }
    let photos = found.keys().filter(|path| supported(path)).count();
    Ok((found, photos))
}
/// Its path, for the button that offers to watch it again.
#[tauri::command]
pub fn remembered_import_folder(app: tauri::AppHandle) -> Option<String> {
    remembered(&app).map(|directory| directory.to_string_lossy().into())
}
/// Watches the remembered folder again; None when there is none to open.
#[tauri::command]
pub fn watch_remembered_import_folder(app: tauri::AppHandle, state: State<'_, ImportWatch>, import_existing: bool) -> Result<Option<WatchResult>, String> {
    let Some(directory) = remembered(&app) else { return Ok(None); };
    start_watch(app, state, directory, import_existing).map(Some)
}
/// A camera scan's folder when none was ever chosen: "Negative Converter" in
/// the user's Pictures, made on first use, so the scan starts without a
/// picker. (A bare picker led Windows users into the camera's own card, which
/// is no folder of the file system and cannot be chosen.) None in the App
/// Store build, whose sandbox has no Pictures folder the user would find: the
/// page asks there.
#[tauri::command]
pub fn watch_default_import_folder(app: tauri::AppHandle, state: State<'_, ImportWatch>) -> Result<Option<WatchResult>, String> {
    if !cfg!(feature = "updater") { return Ok(None); }
    let Ok(pictures) = app.path().picture_dir() else { return Ok(None); };
    let directory = pictures.join("Negative Converter");
    if fs::create_dir_all(&directory).is_err() { return Ok(None); }
    let Ok(directory) = directory.canonicalize() else { return Ok(None); };
    start_watch(app, state, directory, false).map(Some)
}
/// `title` is the picker's caption (the page's language).
#[tauri::command]
pub fn watch_import_folder(app: tauri::AppHandle, state: State<'_, ImportWatch>, import_existing: bool, title: Option<String>) -> Result<Option<WatchResult>, String> {
    let mut dialog = rfd::FileDialog::new();
    if let Some(title) = title { dialog = dialog.set_title(title); }
    let Some(picked) = dialog.pick_folder() else { return Ok(None); };
    let directory = picked.canonicalize().map_err(|e| e.to_string())?;
    remember(&app, &directory);
    start_watch(app, state, directory, import_existing).map(Some)
}
fn start_watch(app: tauri::AppHandle, state: State<'_, ImportWatch>, directory: PathBuf, import_existing: bool) -> Result<WatchResult, String> {
    let session = format!("{}", std::time::SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos());
    let stop = Arc::new(AtomicBool::new(false));
    // Keep the OS watcher alive on its worker thread. Notifications wake the
    // sampler; the timed rescan also catches a writer that renames atomically.
    let (send, recv) = std::sync::mpsc::channel();
    let mut watcher: RecommendedWatcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| { let _ = send.send(event); }).map_err(|e| e.to_string())?;
    watcher.watch(&directory, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
    let (mut emitted, existing) = if import_existing { (HashMap::new(), 0) } else { already_in(&directory).map_err(|e| e.to_string())? };
    *state.active.lock().map_err(|e| e.to_string())? = Some(Active { directory: directory.clone(), stop: stop.clone(), session: session.clone() });
    let result = WatchResult { path: directory.to_string_lossy().into(), session: session.clone(), existing };
    std::thread::spawn(move || {
        let _watcher = watcher;
        let mut pending: HashMap<PathBuf, ((u64, String), Instant)> = HashMap::new();
        while !stop.load(Ordering::Relaxed) {
            let _ = recv.recv_timeout(Duration::from_millis(250));
            while recv.try_recv().is_ok() {}
            let Ok(entries) = fs::read_dir(&directory) else { break; };
            for entry in entries.flatten() {
                let path = entry.path();
                if !scoped(&directory, &path) { continue; }
                let Some(fp) = fingerprint(&path) else { continue; };
                if emitted.get(&path) == Some(&fp) { continue; }
                let previous = pending.entry(path.clone()).or_insert_with(|| (fp.clone(), Instant::now()));
                if previous.0 != fp { *previous = (fp.clone(), Instant::now()); continue; }
                if stable(&previous.0, &fp, previous.1.elapsed()) && !stop.load(Ordering::Relaxed) {
                    let _ = app.emit("import-folder-file", Arrival { name: path.file_name().unwrap().to_string_lossy().into(), path: path.to_string_lossy().into(), size: fp.0, modified: fp.1.clone(), session: session.clone(), tethered: false });
                    emitted.insert(path.clone(), fp); pending.remove(&path);
                }
            }
            pending.retain(|path, _| path.exists());
        }
    });
    Ok(result)
}
#[tauri::command]
pub fn stop_watch_import_folder(state: State<'_, ImportWatch>) -> Result<(), String> {
    state.stop(); Ok(())
}
// Async, and the read runs on the blocking pool: a synchronous command would
// run on the native main thread and stall the window for every chunk.
#[tauri::command]
pub async fn read_import_file(state: State<'_, ImportWatch>, path: String, session: String, offset: u64, expected_size: u64, modified: String) -> Result<tauri::ipc::Response, String> {
    let directory = {
        let grant = state.active.lock().map_err(|e| e.to_string())?;
        let active = grant.as_ref().ok_or("No active import folder")?;
        if session != active.session { return Err("Import path is outside the active grant".into()); }
        active.directory.clone()
    };
    let path = PathBuf::from(path);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        if !scoped(&directory, &path) { return Err("Import path is outside the active grant".to_string()); }
        read_scoped_chunk(&directory, &path, offset, expected_size, &modified)
    }).await.map_err(|e| format!("import read task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}
// Check the opened file as well as the pathname, so replacing a file with a
// symlink between the scope check and open cannot return an outside file.
fn read_scoped_chunk(directory: &Path, path: &Path, offset: u64, expected_size: u64, modified: &str) -> Result<Vec<u8>, String> {
    let expected = (expected_size, modified.to_owned());
    if !scoped(directory, path) || fingerprint(path) != Some(expected.clone()) || offset > expected_size { return Err("Import file changed while reading".into()); }
    let before = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let opened = file.metadata().map_err(|e| e.to_string())?;
    #[cfg(unix)] {
        use std::os::unix::fs::MetadataExt;
        if before.dev() != opened.dev() || before.ino() != opened.ino() { return Err("Import file replaced while opening".into()); }
    }
    if !opened.is_file() || opened.len() != expected_size || opened.modified().ok() != before.modified().ok()
        || !scoped(directory, path) || fingerprint(path) != Some(expected.clone()) { return Err("Import file changed while opening".into()); }
    file.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    let length = (expected_size - offset).min(IMPORT_CHUNK_LIMIT) as usize;
    let mut bytes = vec![0; length]; file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    if fingerprint(path) != Some(expected) || file.metadata().map_err(|e| e.to_string())?.modified().ok() != opened.modified().ok() { return Err("Import file changed while reading".into()); }
    Ok(bytes)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn ignores_partial_and_hidden() { for p in [".scan.jpg", "scan.jpg.part", "scan.tmp", "~scan.png"] { assert!(!supported(Path::new(p))); } assert!(supported(Path::new("SCAN.HEIC"))); }
    #[test] fn takes_every_camera_raw() { for p in ["Z8_0001.NEFX", "P1000123.RW2", "_A010001.ORF", "DSCF0001.RAF", "IMG_0001.CR3", "B0000001.FFF", "EPSN0001.ERF", "SCAN.SRF"] { assert!(supported(Path::new(p)), "{p}"); } }
    #[test] fn waits_for_stable_size_and_mtime() { let a = (4, "1".into()); assert!(!stable(&a, &a, Duration::from_millis(999))); assert!(stable(&a, &a, Duration::from_secs(1))); assert!(!stable(&a, &(5, "1".into()), Duration::from_secs(2))); assert!(!stable(&a, &(4, "2".into()), Duration::from_secs(2))); }
    #[test] fn stop_ends_the_active_watch() {
        let watch = ImportWatch::default(); let stop = Arc::new(AtomicBool::new(false));
        *watch.active.lock().unwrap() = Some(Active { directory: PathBuf::new(), session: "a".into(), stop: stop.clone() });
        watch.stop(); assert!(stop.load(Ordering::Relaxed)); assert!(watch.active.lock().unwrap().is_none());
        watch.stop();
    }
    #[test] fn dropped_grant_stops_watch() { let stop = Arc::new(AtomicBool::new(false)); { let _active = Active { directory: PathBuf::new(), session: "a".into(), stop: stop.clone() }; } assert!(stop.load(Ordering::Relaxed)); }
    #[test] fn chunks_reject_changed_files_and_symlinks() {
        let dir = std::env::temp_dir().join(format!("nc-import-chunks-{}", std::process::id())); fs::create_dir_all(&dir).unwrap();
        let root = dir.canonicalize().unwrap(); let path = root.join("scan.jpg");
        let limit = IMPORT_CHUNK_LIMIT as usize; assert_eq!(limit, 8 * 1024 * 1024);
        fs::write(&path, vec![7; limit + 17]).unwrap(); let fp = fingerprint(&path).unwrap();
        assert_eq!(read_scoped_chunk(&root, &path, 0, fp.0, &fp.1).unwrap().len(), limit);
        assert_eq!(read_scoped_chunk(&root, &path, limit as u64, fp.0, &fp.1).unwrap(), vec![7; 17]);
        assert!(read_scoped_chunk(&root, &path, fp.0 + 1, fp.0, &fp.1).is_err());
        fs::write(&path, [2]).unwrap(); assert!(read_scoped_chunk(&root, &path, 0, fp.0, &fp.1).is_err());
        #[cfg(unix)] { let link = root.join("link.jpg"); std::os::unix::fs::symlink(&path, &link).unwrap(); let fp = fingerprint(&path).unwrap(); assert!(read_scoped_chunk(&root, &link, 0, fp.0, &fp.1).is_err()); }
        fs::remove_dir_all(root).unwrap();
    }
    #[test] fn counts_the_photos_a_folder_holds_before_it_is_watched() {
        let directory = std::env::temp_dir().join(format!("nc-watch-count-{}", std::process::id()));
        fs::create_dir_all(directory.join("inner.jpg")).unwrap();
        for (name, bytes) in [("a.dng", "1"), ("b.JPG", "1"), ("notes.txt", "1"), (".hidden.jpg", "1"), ("empty.jpg", "")] { fs::write(directory.join(name), bytes).unwrap(); }
        let (found, photos) = already_in(&directory).unwrap();
        fs::remove_dir_all(&directory).unwrap();
        assert_eq!(photos, 2);
        assert_eq!(found.len(), 4);
    }
    #[test] fn scope_is_direct_child_only() {
        let dir = std::env::temp_dir().join(format!("nc-import-test-{}", std::process::id())); fs::create_dir_all(dir.join("nested")).unwrap();
        fs::write(dir.join("scan.jpg"), [1]).unwrap(); fs::write(dir.join("nested/scan.jpg"), [1]).unwrap();
        let root = dir.canonicalize().unwrap(); assert!(scoped(&root, &dir.join("scan.jpg"))); assert!(!scoped(&root, &dir.join("nested/scan.jpg")));
        #[cfg(unix)] { std::os::unix::fs::symlink(dir.join("scan.jpg"), dir.join("link.jpg")).unwrap(); assert!(!scoped(&root, &dir.join("link.jpg"))); }
        fs::remove_dir_all(dir).unwrap();
    }
}
