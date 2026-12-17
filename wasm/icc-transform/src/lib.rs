// A fresh instance processes one scan. The host owns all image planes.
// The only borrowed buffers crossing the boundary are short synchronous
// calls. No pointer is retained in either direction.
use moxcms::{
    ColorProfile, DataColorSpace, Layout, ParsingOptions, RenderingIntent, TransformOptions,
};

const MAX_PROFILE: usize = 4 << 20;
const BLOCK: usize = 16384;

#[link(wasm_import_module = "icc")]
extern "C" {
    fn profile(index: u32, dst: *mut u8, count: usize);
    fn read(offset: usize, dst: *mut u16, pixels: usize, channels: usize);
    fn write(offset: usize, src: *const u16, pixels: usize);
}

fn parse(index: u32, size: usize) -> Option<ColorProfile> {
    if !(128..=MAX_PROFILE).contains(&size) {
        return None;
    }
    let mut data = vec![0; size];
    // SAFETY: the host writes exactly size bytes to this live allocation.
    unsafe { profile(index, data.as_mut_ptr(), size) };
    ColorProfile::new_from_slice_with_options(
        &data,
        ParsingOptions {
            max_profile_size: MAX_PROFILE,
            max_allowed_clut_size: MAX_PROFILE,
            ..Default::default()
        },
    )
    .ok()
}

// Status 1: invalid profile. 2: unsupported colour model or transform.
// 3: processing failed. The host discards an incomplete scan on error.
#[no_mangle]
pub extern "C" fn transform(pixels: usize, from: usize, to: usize) -> u32 {
    let (Some(source), Some(target)) = (parse(0, from), parse(1, to)) else {
        return 1;
    };
    if target.color_space != DataColorSpace::Rgb {
        return 2;
    }
    let (layout, channels) = match source.color_space {
        DataColorSpace::Rgb => (Layout::Rgba, 4),
        DataColorSpace::Gray => (Layout::GrayAlpha, 2),
        _ => return 2,
    };
    let options = TransformOptions {
        rendering_intent: RenderingIntent::RelativeColorimetric,
        ..Default::default()
    };
    let Ok(xform) = source.create_transform_16bit(layout, &target, Layout::Rgba, options) else {
        return 2;
    };
    let mut input = vec![0u16; BLOCK * channels];
    let mut output = vec![0u16; BLOCK * 4];
    for offset in (0..pixels).step_by(BLOCK) {
        let len = (pixels - offset).min(BLOCK);
        // SAFETY: each callback copies at most len pixels to/from this block.
        unsafe { read(offset, input.as_mut_ptr(), len, channels) };
        if xform
            .transform(&input[..len * channels], &mut output[..len * 4])
            .is_err()
        {
            return 3;
        }
        unsafe { write(offset, output.as_ptr(), len) };
    }
    0
}
