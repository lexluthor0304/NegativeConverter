// One WASM instance per image. The host owns the compressed input and final
// planes. No frame-sized allocation crosses the WASM heap.
use std::io::{self, BufReader, Read, Seek, SeekFrom};

#[link(wasm_import_module = "scan")]
extern "C" {
    fn copy_input(offset: u32, dst: *mut u8, len: usize);
    fn profile(src: *const u8, len: usize);
    fn begin(width: u32, height: u32, channels: usize, depth: u32);
    fn row(src: *const u8, len: usize, y: u32, x: u32, step: u32);
}

struct Input {
    pos: u32,
    len: u32,
}

impl Read for Input {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = buf.len().min((self.len - self.pos) as usize);
        // SAFETY: synchronous JS copies exactly n bytes into this live slice.
        unsafe { copy_input(self.pos, buf.as_mut_ptr(), n) };
        self.pos += n as u32;
        Ok(n)
    }
}

impl Seek for Input {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        let pos = match from {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::Current(n) => (self.pos as u64).checked_add_signed(n),
            SeekFrom::End(n) => (self.len as u64).checked_add_signed(n),
        };
        self.pos = pos
            .filter(|&n| n <= self.len as u64)
            .ok_or(io::ErrorKind::InvalidInput)? as u32;
        Ok(self.pos as u64)
    }
}

// Adam7 transmits seven sparse rectangles, omitting empty ones. Pass the
// stride to the host to interleave into the final planes as each row arrives.
const ADAM7: [(u32, u32, u32, u32); 7] = [
    (0, 0, 8, 8),
    (4, 0, 8, 8),
    (0, 4, 4, 8),
    (2, 0, 4, 4),
    (0, 2, 2, 4),
    (1, 0, 2, 2),
    (0, 1, 1, 2),
];

fn decode(len: u32) -> Result<bool, png::DecodingError> {
    let mut decoder = png::Decoder::new(BufReader::with_capacity(65536, Input { pos: 0, len }));
    decoder.set_ignore_text_chunk(true);
    decoder.set_transformations(png::Transformations::EXPAND);
    let mut reader = decoder.read_info()?;
    if let Some(icc) = reader.info().icc_profile.as_deref() {
        if icc.len() > 4 << 20 {
            return Err(png::DecodingError::LimitsExceeded);
        }
        // SAFETY: JS copies this borrowed slice synchronously.
        unsafe { profile(icc.as_ptr(), icc.len()) };
    }
    let (color, depth) = reader.output_color_type();
    let (width, height) = reader.info().size();
    let passes: &[_] = if reader.info().interlaced {
        &ADAM7
    } else {
        &[(0, 0, 1, 1)]
    };
    // SAFETY: the host allocates the final planes and only reads the borrowed
    // row synchronously during each callback. It never retains a pointer.
    unsafe { begin(width, height, color.samples(), depth as u32) };
    for &(x, top, dx, dy) in passes {
        if x >= width {
            continue;
        }
        let expected = (width - x).div_ceil(dx) as usize * color.samples() * (depth as usize / 8);
        for y in (top..height).step_by(dy as usize) {
            let Some(line) = reader.next_row()? else {
                return Ok(false);
            };
            let bytes = line.data();
            if bytes.len() != expected {
                return Ok(false);
            }
            unsafe { row(bytes.as_ptr(), bytes.len(), y, x, dx) };
        }
    }
    if reader.next_row()?.is_some() {
        return Ok(false);
    }
    reader.finish()?;
    Ok(true)
}

#[no_mangle]
pub extern "C" fn decode_png(len: u32) -> bool {
    decode(len).unwrap_or(false)
}
