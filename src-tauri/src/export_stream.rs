use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

// Must equal EXPORT_CHUNK_BYTES in desktopExportWriter.js (its test reads this
// line): a larger JS chunk fails every export, a smaller one wastes IPC trips.
const CHUNK_LIMIT: usize = 8 * 1024 * 1024;
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

pub struct PendingExport {
    target: PathBuf,
    temporary: PathBuf,
    file: Option<File>,
    expected: u64,
    written: u64,
}

impl Drop for PendingExport {
    fn drop(&mut self) {
        self.file.take();
        let _ = std::fs::remove_file(&self.temporary);
    }
}

/// Asks the system to put an export on its disk. A network share (SMB was
/// measured: "Operation not supported", error 45, on macOS's full sync) or
/// another file system without the stronger call takes the plain one, and
/// one without either has nothing more to wait for: the bytes are written.
/// Any other failure is the export's failure.
pub fn sync_durably(file: &File) -> std::io::Result<()> {
    match file.sync_all() {
        Err(error) if sync_unsupported(&error) => plain_sync(file),
        result => result,
    }
}

fn sync_unsupported(error: &std::io::Error) -> bool {
    #[cfg(unix)]
    if matches!(error.raw_os_error(), Some(code) if code == libc::ENOTSUP || code == libc::EINVAL || code == libc::ENOTTY) {
        return true;
    }
    error.kind() == std::io::ErrorKind::Unsupported
}

#[cfg(unix)]
fn plain_sync(file: &File) -> std::io::Result<()> {
    use std::os::fd::AsRawFd;
    // SAFETY: the descriptor is open for as long as `file` is borrowed.
    if unsafe { libc::fsync(file.as_raw_fd()) } == 0 {
        return Ok(());
    }
    let error = std::io::Error::last_os_error();
    if sync_unsupported(&error) { Ok(()) } else { Err(error) }
}

#[cfg(not(unix))]
fn plain_sync(_file: &File) -> std::io::Result<()> {
    Ok(())
}

impl PendingExport {
    fn create(target: PathBuf, expected: u64, id: &str) -> Result<Self, String> {
        let parent = target.parent().ok_or("export path has no parent")?;
        // MASの保存パネルがファイルのみを許可する場合は、一時ディレクトリへ退避する。
        let candidates = [parent.to_path_buf(), std::env::temp_dir()];
        for directory in candidates {
            for attempt in 0..4 {
                let temporary = directory.join(format!(".nc-export-{}-{id}-{attempt}.part", std::process::id()));
                if let Ok(file) = OpenOptions::new().write(true).create_new(true).open(&temporary) {
                    return Ok(Self { target, temporary, file: Some(file), expected, written: 0 });
                }
            }
        }
        Err("could not create export staging file".into())
    }

    fn append(&mut self, bytes: &[u8]) -> Result<(), String> {
        if bytes.len() > CHUNK_LIMIT || bytes.len() as u64 > self.expected.saturating_sub(self.written) {
            return Err("export chunk exceeds declared size or chunk limit".into());
        }
        self.file.as_mut().ok_or("export is closed")?.write_all(bytes)
            .map_err(|err| format!("write export chunk failed: {err}"))?;
        self.written += bytes.len() as u64;
        Ok(())
    }

    fn finish(&mut self) -> Result<PathBuf, String> {
        if self.written != self.expected { return Err("export is incomplete".into()); }
        sync_durably(&self.file.take().ok_or("export is closed")?)
            .map_err(|err| format!("sync export failed: {err}"))?;
        if std::fs::rename(&self.temporary, &self.target).is_err() {
            // 別ファイルシステム/MASでも、全データをメモリへ戻さずコピーする。
            std::fs::copy(&self.temporary, &self.target)
                .map_err(|err| format!("copy staged export failed: {err}"))?;
            OpenOptions::new().write(true).open(&self.target)
                .and_then(|file| sync_durably(&file)).map_err(|err| format!("sync target failed: {err}"))?;
        }
        Ok(self.target.clone())
    }
}

/// Whether an export to `target` (a file) can be written: the same two
/// places `PendingExport` uses, tried with an empty file. Asked right after
/// the destination is picked, before anything is rendered: Windows' Controlled
/// folder access refuses an app it does not trust in Pictures, Documents and
/// the desktop, and the export used to fail only after the whole encode.
pub fn file_destination_writable(target: &Path) -> bool {
    if target.parent().is_some_and(directory_writable) { return true; }
    // A sandboxed save panel grants the file and not its folder.
    if target.exists() { return OpenOptions::new().write(true).open(target).is_ok(); }
    let created = OpenOptions::new().write(true).create_new(true).open(target).is_ok();
    if created { let _ = std::fs::remove_file(target); }
    created
}

/// Whether a file can be created in `directory`. The probe leaves nothing.
pub fn directory_writable(directory: &Path) -> bool {
    for attempt in 0..4 {
        let probe = directory.join(format!(".nc-export-probe-{}-{}-{attempt}", std::process::id(), NEXT_ID.fetch_add(1, Ordering::Relaxed)));
        if OpenOptions::new().write(true).create_new(true).open(&probe).is_ok() {
            let _ = std::fs::remove_file(&probe);
            return true;
        }
    }
    false
}

/// One stream taken out of `ExportStreams` (to finish or abort). Dropping it
/// without `finish` removes the staging file and keeps the target intact.
pub struct TakenExport(Arc<Mutex<PendingExport>>);

impl TakenExport {
    /// Waits for an append still writing to this stream, then syncs and
    /// renames the staging file over the target.
    pub fn finish(self) -> Result<PathBuf, String> {
        self.0.lock().map_err(|_| "export state unavailable")?.finish()
    }
}

/// Pending exports by id. The map lock is held only to find a stream; each
/// stream has its own lock, so one export's disk write never blocks another
/// export's begin, append, finish or abort.
#[derive(Default)]
pub struct ExportStreams(Mutex<HashMap<String, Entry>>);

// The target is kept beside the stream so `begin` can refuse a destination
// that is being written without waiting on that stream's lock.
struct Entry { target: PathBuf, stream: Arc<Mutex<PendingExport>> }

impl ExportStreams {
    pub fn begin(&self, target: &Path, expected: u64) -> Result<String, String> {
        let mut streams = self.0.lock().map_err(|_| "export state unavailable")?;
        if streams.len() >= 4 { return Err("too many pending exports".into()); }
        if streams.values().any(|stream| stream.target == target) {
            return Err("export destination is already being written".into());
        }
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed).to_string();
        let pending = PendingExport::create(target.to_path_buf(), expected, &id)?;
        streams.insert(id.clone(), Entry { target: target.to_path_buf(), stream: Arc::new(Mutex::new(pending)) });
        Ok(id)
    }

    fn stream(&self, id: &str) -> Result<Arc<Mutex<PendingExport>>, String> {
        self.0.lock().map_err(|_| "export state unavailable")?.get(id).map(|entry| entry.stream.clone()).ok_or("unknown export".into())
    }

    pub fn append(&self, id: &str, bytes: &[u8]) -> Result<(), String> {
        let stream = self.stream(id)?;
        let result = stream.lock().map_err(|_| "export state unavailable")?.append(bytes);
        if result.is_err() {
            // The staging file goes with the last reference to the stream.
            if let Ok(mut streams) = self.0.lock() { streams.remove(id); }
        }
        result
    }

    pub fn take(&self, id: &str) -> Result<TakenExport, String> {
        self.0.lock().map_err(|_| "export state unavailable")?.remove(id).map(|entry| TakenExport(entry.stream)).ok_or("unknown export".into())
    }

    /// Drops every pending export and its staging file. A page that reloads
    /// (a WebContent kill, a crash, a navigation) never finishes the streams
    /// the previous page began; left alone they would refuse a resumed write
    /// of the same frame and, four of them, every export (#241).
    pub fn clear(&self) -> usize {
        let drained: Vec<Entry> = {
            let mut streams = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            streams.drain().map(|(_, entry)| entry).collect()
        };
        // Staging files are deleted outside the lock (an append still writing
        // holds its stream until it returns, then the file goes).
        drained.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn directory() -> PathBuf {
        let path = std::env::temp_dir().join(format!("nc-stream-test-{}-{}", std::process::id(), NEXT_ID.fetch_add(1, Ordering::Relaxed)));
        std::fs::create_dir(&path).unwrap();
        path
    }
    #[test]
    fn a_file_system_without_a_durable_sync_does_not_fail_the_export() {
        // What an SMB share answered on macOS, and its relatives.
        #[cfg(unix)]
        for code in [libc::ENOTSUP, libc::EINVAL, libc::ENOTTY] {
            assert!(sync_unsupported(&std::io::Error::from_raw_os_error(code)), "{code}");
        }
        assert!(sync_unsupported(&std::io::Error::from(std::io::ErrorKind::Unsupported)));
        // A full disk, a lost share or a refusal still fails it.
        #[cfg(unix)]
        for code in [libc::ENOSPC, libc::EIO, libc::EACCES, libc::EPERM] {
            assert!(!sync_unsupported(&std::io::Error::from_raw_os_error(code)), "{code}");
        }
        let directory = directory();
        let path = directory.join("synced.bin");
        std::fs::write(&path, b"photo").unwrap();
        sync_durably(&File::open(&path).unwrap()).unwrap();
        #[cfg(unix)]
        plain_sync(&File::open(&path).unwrap()).unwrap();
        std::fs::remove_dir_all(directory).ok();
    }

    /// On a real share: `NC_EXPORT_TEST_DIR=/Volumes/<share>/<new folder> cargo test real_share`.
    #[test]
    fn an_export_lands_on_a_real_share_when_one_is_named() {
        let Some(directory) = std::env::var_os("NC_EXPORT_TEST_DIR").map(PathBuf::from) else { return };
        std::fs::create_dir_all(&directory).unwrap();
        let target = directory.join("nc-export-probe.bin");
        let mut export = PendingExport::create(target.clone(), 5, "probe").unwrap();
        export.append(b"photo").unwrap();
        assert_eq!(export.finish().unwrap(), target);
        assert_eq!(std::fs::read(&target).unwrap(), b"photo");
        drop(export);
        std::fs::remove_file(&target).unwrap();
        std::fs::remove_dir(&directory).unwrap();
    }

    #[test]
    fn chunks_commit_only_when_complete_and_keep_target_until_commit() {
        let dir = directory(); let path = dir.join("result.png");
        std::fs::write(&path, b"old").unwrap();
        let streams = ExportStreams::default();
        let id = streams.begin(&path, 6).unwrap();
        streams.append(&id, b"new").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"old");
        streams.append(&id, b"123").unwrap();
        streams.take(&id).unwrap().finish().unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"new123");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn abort_incomplete_and_oversized_chunks_preserve_existing_file() {
        let dir = directory(); let path = dir.join("result.tiff");
        std::fs::write(&path, b"old").unwrap();
        let streams = ExportStreams::default();
        let id = streams.begin(&path, 6).unwrap();
        streams.append(&id, b"new").unwrap();
        assert!(streams.take(&id).unwrap().finish().is_err());
        let id = streams.begin(&path, 2).unwrap();
        assert!(streams.append(&id, b"too long").is_err());
        assert!(streams.take(&id).is_err());
        let id = streams.begin(&path, 2).unwrap();
        drop(streams.take(&id).unwrap());
        assert_eq!(std::fs::read(&path).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        assert!(streams.append("missing", b"x").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn streams_enforce_chunk_limit_and_release_staging_files_on_drop() {
        let dir = directory();
        let streams = ExportStreams::default();
        let path = dir.join("large.tiff");
        let id = streams.begin(&path, (CHUNK_LIMIT * 2) as u64).unwrap();
        assert!(streams.append(&id, &vec![0; CHUNK_LIMIT + 1]).is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        for i in 0..4 { streams.begin(&dir.join(format!("{i}.png")), 0).unwrap(); }
        assert!(streams.begin(&dir.join("extra.png"), 0).is_err());
        assert!(streams.begin(&dir.join("0.png"), 0).is_err());
        drop(streams);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn destination_probe_reports_writable_places_and_leaves_nothing() {
        let dir = directory();
        assert!(directory_writable(&dir));
        assert!(file_destination_writable(&dir.join("new.png")));
        std::fs::write(dir.join("old.png"), b"old").unwrap();
        assert!(file_destination_writable(&dir.join("old.png")));
        assert_eq!(std::fs::read(dir.join("old.png")).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        assert!(!directory_writable(&dir.join("missing")));
        assert!(!file_destination_writable(&dir.join("missing").join("new.png")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn destination_probe_refuses_a_folder_that_cannot_be_written() {
        use std::os::unix::fs::PermissionsExt;
        let dir = directory();
        std::fs::write(dir.join("old.png"), b"old").unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        // Root writes anywhere; the refusal cannot be shown there.
        if File::create(dir.join("root")).is_err() {
            assert!(!directory_writable(&dir));
            assert!(!file_destination_writable(&dir.join("new.png")));
            // The file itself is still writable, as under a save-panel grant.
            assert!(file_destination_writable(&dir.join("old.png")));
            assert_eq!(std::fs::read(dir.join("old.png")).unwrap(), b"old");
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        }
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn clear_drops_orphaned_streams_and_their_staging_files() {
        let dir = directory();
        let streams = ExportStreams::default();
        for round in 0..5 {
            // A page that dies mid-write leaves four streams behind...
            for i in 0..4 { streams.begin(&dir.join(format!("{i}.tiff")), 8).unwrap(); }
            let ids: Vec<String> = streams.0.lock().unwrap().keys().cloned().collect();
            for id in ids { streams.append(&id, b"half").unwrap(); }
            assert!(streams.begin(&dir.join("extra.tiff"), 1).is_err(), "round {round}: four orphans refuse every export");
            assert!(std::fs::read_dir(&dir).unwrap().count() == 4);
            // ...and the reloaded page starts clean: no staging file, no refusal.
            assert_eq!(streams.clear(), 4);
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
            let id = streams.begin(&dir.join("0.tiff"), 3).unwrap();
            streams.append(&id, b"new").unwrap();
            streams.take(&id).unwrap().finish().unwrap();
            assert_eq!(std::fs::read(dir.join("0.tiff")).unwrap(), b"new");
            std::fs::remove_file(dir.join("0.tiff")).unwrap();
        }
        assert_eq!(streams.clear(), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn chunk_limit_is_eight_mib_and_full_chunks_round_trip() {
        assert_eq!(CHUNK_LIMIT, 8 * 1024 * 1024);
        let dir = directory();
        let streams = ExportStreams::default();
        let path = dir.join("full.tiff");
        std::fs::write(&path, b"previous").unwrap();
        let bytes: Vec<u8> = (0..CHUNK_LIMIT * 3 + 5).map(|i| (i % 253) as u8).collect();
        let id = streams.begin(&path, bytes.len() as u64).unwrap();
        // Exactly the limit is accepted; one byte more is not and ends the stream.
        for chunk in bytes.chunks(CHUNK_LIMIT).take(2) { streams.append(&id, chunk).unwrap(); }
        assert_eq!(std::fs::read(&path).unwrap(), b"previous", "the target is untouched until finish");
        let rest = &bytes[CHUNK_LIMIT * 2..];
        assert!(streams.append(&id, &rest[..CHUNK_LIMIT + 1]).is_err());
        assert!(streams.take(&id).is_err(), "an oversized chunk drops the stream");
        assert_eq!(std::fs::read(&path).unwrap(), b"previous");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no staging file is left behind");
        // A fresh stream at the limit: incomplete is refused, complete commits.
        let id = streams.begin(&path, bytes.len() as u64).unwrap();
        for chunk in bytes.chunks(CHUNK_LIMIT).take(3) { streams.append(&id, chunk).unwrap(); }
        assert!(streams.take(&id).unwrap().finish().is_err(), "5 bytes short");
        assert_eq!(std::fs::read(&path).unwrap(), b"previous");
        let id = streams.begin(&path, bytes.len() as u64).unwrap();
        for chunk in bytes.chunks(CHUNK_LIMIT) { streams.append(&id, chunk).unwrap(); }
        streams.take(&id).unwrap().finish().unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_write_in_progress_blocks_only_its_own_stream() {
        let dir = directory();
        let streams = Arc::new(ExportStreams::default());
        let path = dir.join("ordered.png");
        let id = streams.begin(&path, 6).unwrap();
        streams.append(&id, b"abc").unwrap();
        let stream = streams.stream(&id).unwrap();
        let mut writing = stream.lock().unwrap(); // an append holding its stream
        // The map is free meanwhile: another export can begin and abort.
        let other = streams.begin(&dir.join("other.png"), 1).unwrap();
        drop(streams.take(&other).unwrap());
        let finisher = { let streams = streams.clone(); let id = id.clone();
            std::thread::spawn(move || streams.take(&id).unwrap().finish()) };
        std::thread::sleep(std::time::Duration::from_millis(50));
        assert!(!finisher.is_finished(), "finish waits for the write in progress");
        writing.append(b"def").unwrap();
        drop(writing);
        drop(stream);
        finisher.join().unwrap().unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"abcdef");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn multiple_binary_chunks_and_empty_exports_round_trip() {
        let dir = directory();
        let streams = ExportStreams::default();
        let bytes: Vec<u8> = (0..CHUNK_LIMIT * 2 + 17).map(|i| (i % 251) as u8).collect();
        let path = dir.join("large.tiff");
        let id = streams.begin(&path, bytes.len() as u64).unwrap();
        for chunk in bytes.chunks(CHUNK_LIMIT) { streams.append(&id, chunk).unwrap(); }
        streams.take(&id).unwrap().finish().unwrap();
        assert_eq!(std::fs::read(path).unwrap(), bytes);
        let path = dir.join("empty");
        let id = streams.begin(&path, 0).unwrap();
        streams.take(&id).unwrap().finish().unwrap();
        assert_eq!(std::fs::metadata(path).unwrap().len(), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
