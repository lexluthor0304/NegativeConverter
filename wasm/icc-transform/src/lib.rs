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

// A negative is still a set of dye measurements. Colour matching it as
// a positive can map a whole range of blue transmissions to zero. For
// matrix/TRC scans we can undo each transfer curve independently. Store
// those channels in the transfer function the density estimator expects,
// without applying a primary matrix to the orange negative. This is not
// a colourimetric conversion of a positive. Never apply it to LUT profiles.
fn channel_table(curve: &moxcms::ToneReprCurve) -> Option<Vec<u16>> {
    let evaluate = curve.make_linear_evaluator().ok()?;
    let mut table = Vec::with_capacity(65536);
    let mut previous = 0.0;
    for code in 0..=65535 {
        let light = evaluate.evaluate_value(code as f32 / 65535.0);
        if !light.is_finite() || light < previous - 0.00001 || light > 1.0001 {
            return None;
        }
        previous = light;
        let encoded = if light <= 0.0031308 {
            12.92 * light
        } else {
            1.055 * light.powf(1.0 / 2.4) - 0.055
        };
        table.push((encoded * 65535.0).round() as u16);
    }
    // Ignore profiles that would lose either end of a scale.
    (table[0] <= 32 && table[65535] >= 65503).then_some(table)
}

// 4 requests the normal colour-managed path. Decide before the first
// write so the original plane is always intact if the profile is unsuitable.
#[no_mangle]
pub extern "C" fn negative_channels(pixels: usize, from: usize) -> u32 {
    let Some(source) = parse(0, from) else {
        return 1;
    };
    if source.color_space != DataColorSpace::Rgb
        || source.pcs != DataColorSpace::Xyz
        || source.lut_a_to_b_perceptual.is_some()
        || source.lut_a_to_b_colorimetric.is_some()
        || source.lut_a_to_b_saturation.is_some()
    {
        return 4;
    }
    let mut tables = Vec::with_capacity(3);
    for curve in [source.red_trc, source.green_trc, source.blue_trc] {
        let Some(table) = curve.as_ref().and_then(channel_table) else {
            return 4;
        };
        tables.push(table);
    }
    let mut data = vec![0u16; BLOCK * 4];
    for offset in (0..pixels).step_by(BLOCK) {
        let len = (pixels - offset).min(BLOCK);
        // SAFETY: The same bounded RGBA16 block contract as transform().
        unsafe { read(offset, data.as_mut_ptr(), len, 4) };
        for rgba in data[..len * 4].chunks_exact_mut(4) {
            for c in 0..3 {
                rgba[c] = tables[c][rgba[c] as usize];
            }
        }
        unsafe { write(offset, data.as_ptr(), len) };
    }
    0
}
