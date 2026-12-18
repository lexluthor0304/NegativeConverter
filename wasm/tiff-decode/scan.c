// Read-only LibTIFF adapter. All callbacks finish before the next library
// call. The input file and output image never live in the WASM heap.
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <tiffio.h>

#define HOST(name) __attribute__((import_module("tiff"), import_name(#name)))
HOST(copy) void copy_input(uint32_t offset, void *out, uint32_t count);
HOST(begin) void begin(uint32_t w, uint32_t h, uint32_t depth, uint32_t channels,
                      uint32_t photo, uint32_t alpha, uint32_t orientation);
HOST(row) void row(const void *data, uint32_t x, uint32_t y, uint32_t pixels, int plane);
HOST(profile) void profile(const void *data, uint32_t size);

struct input { uint32_t size, pos; };
static tmsize_t read_bytes(thandle_t handle, void *dst, tmsize_t length) {
    struct input *in = (struct input *)handle;
    if (length < 0) return -1;
    uint32_t n = (uint32_t)length;
    if (n > in->size - in->pos) n = in->size - in->pos;
    if (n) copy_input(in->pos, dst, n);
    in->pos += n;
    return n;
}
static toff_t seek_bytes(thandle_t handle, toff_t offset, int whence) {
    struct input *in = (struct input *)handle;
    if (whence == SEEK_CUR) offset += in->pos;
    else if (whence == SEEK_END) offset += in->size;
    else if (whence != SEEK_SET) return (toff_t)-1;
    if (offset > in->size) return (toff_t)-1;
    return in->pos = (uint32_t)offset;
}
static toff_t file_size(thandle_t h) { return ((struct input *)h)->size; }
static tmsize_t no_write(thandle_t h, void *p, tmsize_t n) { return -1; }
static int no_close(thandle_t h) { return 0; }
static int quiet(TIFF *t, void *ctx, const char *module, const char *fmt, va_list ap) { return 1; }

enum { OK, INVALID, UNSUPPORTED, MEMORY, PROFILE, DATA };
#define MAX_CHUNK (128u << 20)
static uint32_t smaller(uint32_t a, uint32_t b) { return a < b ? a : b; }

// One row (ordinary TIFF), one padded tile (tiled TIFF) or one RGBA
// strip/tile (packed, palette, CMYK and YCbCr). Keep all 16 bits in
// native grey and RGB. Planar files are read one channel at a time.
static int pixels(TIFF *t, uint32_t w, uint32_t h, int planes, int rgba,
                  uint32_t pixel_bytes) {
    uint32_t tw = w, th = 1;
    const int tiled = TIFFIsTiled(t);
    if (tiled) {
        if (!TIFFGetField(t, TIFFTAG_TILEWIDTH, &tw) ||
            !TIFFGetField(t, TIFFTAG_TILELENGTH, &th)) return INVALID;
    } else if (rgba) {
        if (!TIFFGetFieldDefaulted(t, TIFFTAG_ROWSPERSTRIP, &th)) return INVALID;
        th = smaller(h, th);
    }
    if (!tw || !th || tw > MAX_CHUNK / pixel_bytes ||
        th > MAX_CHUNK / (tw * pixel_bytes)) return MEMORY;
    uint32_t stride = tw * pixel_bytes, len = stride * th;
    if (!rgba && (tiled ? TIFFTileSize64(t) : TIFFScanlineSize64(t)) != len)
        return UNSUPPORTED;
    uint8_t *block = malloc(len);
    if (!block) return MEMORY;
    int status = OK;
    for (int plane = 0; plane < planes; ++plane) {
        for (uint32_t y = 0; y < h; y += th) {
            for (uint32_t x = 0; x < w; x += tw) {
                const uint32_t rows = smaller(th, h - y), cols = smaller(tw, w - x);
                int good;
                if (rgba) {
                    good = tiled ? TIFFReadRGBATileExt(t, x, y, (uint32_t *)block, 1)
                                 : TIFFReadRGBAStripExt(t, y, (uint32_t *)block, 1);
                } else if (tiled) {
                    good = TIFFReadTile(t, block, x, y, 0, plane) == (tmsize_t)len;
                } else {
                    good = TIFFReadScanline(t, block, y, plane) == 1;
                }
                if (!good) { status = DATA; goto done; }
                for (uint32_t i = 0; i < rows; ++i) {
                    // LibTIFF's RGBA API writes bottom-up, including tile padding.
                    uint32_t r = rgba ? (tiled ? th : rows) - 1 - i : i;
                    row(block + r * stride, x, y + i, cols, planes == 1 ? -1 : plane);
                }
            }
        }
    }
done:
    free(block);
    return status;
}

static int scan(TIFF *t) {
    uint32_t w, h;
    uint16_t bits, channels, photo, layout, format, orientation, extras = 0, *extra = NULL;
    if (!TIFFGetField(t, TIFFTAG_IMAGEWIDTH, &w) ||
        !TIFFGetField(t, TIFFTAG_IMAGELENGTH, &h) ||
        !TIFFGetField(t, TIFFTAG_PHOTOMETRIC, &photo) || !w || !h) return INVALID;
    TIFFGetFieldDefaulted(t, TIFFTAG_BITSPERSAMPLE, &bits);
    TIFFGetFieldDefaulted(t, TIFFTAG_SAMPLESPERPIXEL, &channels);
    TIFFGetFieldDefaulted(t, TIFFTAG_SAMPLEFORMAT, &format);
    TIFFGetFieldDefaulted(t, TIFFTAG_PLANARCONFIG, &layout);
    TIFFGetFieldDefaulted(t, TIFFTAG_ORIENTATION, &orientation);
    TIFFGetField(t, TIFFTAG_EXTRASAMPLES, &extras, &extra);
    if (format != SAMPLEFORMAT_UINT && format != SAMPLEFORMAT_VOID) return UNSUPPORTED;
    const int gray = photo == PHOTOMETRIC_MINISBLACK || photo == PHOTOMETRIC_MINISWHITE;
    const int rgb = photo == PHOTOMETRIC_RGB;
    if (!gray && !rgb && photo != PHOTOMETRIC_PALETTE &&
        photo != PHOTOMETRIC_SEPARATED && photo != PHOTOMETRIC_YCBCR) return UNSUPPORTED;
    if (bits != 1 && bits != 2 && bits != 4 && bits != 8 && bits != 16) return UNSUPPORTED;
    if ((gray && (channels < 1 || channels > 2)) ||
        (rgb && (channels < 3 || channels > 4))) return UNSUPPORTED;
    if (gray || rgb) {
        uint32_t count = 0;
        void *icc = NULL;
        if (TIFFGetField(t, TIFFTAG_ICCPROFILE, &count, &icc) && count) {
            if (!icc || count > (4u << 20)) return PROFILE;
            profile(icc, count);
        }
    }
    if ((!gray && !rgb) || bits < 8) {
        // Only the host applies orientation, on all paths.
        TIFFSetField(t, TIFFTAG_ORIENTATION, ORIENTATION_TOPLEFT);
        begin(w, h, 8, 4, PHOTOMETRIC_RGB, EXTRASAMPLE_ASSOCALPHA, orientation);
        return pixels(t, w, h, 1, 1, 4);
    }
    const int separate = layout == PLANARCONFIG_SEPARATE;
    begin(w, h, bits, channels, photo, extras && extra ? extra[0] : 0, orientation);
    return pixels(t, w, h, separate ? channels : 1, 0, (bits / 8) * (separate ? 1 : channels));
}

int decode(uint32_t length) {
    struct input in = { length, 0 };
    TIFFOpenOptions *opts = TIFFOpenOptionsAlloc();
    if (!opts) return MEMORY;
    TIFFOpenOptionsSetMaxSingleMemAlloc(opts, 384u << 20);
    TIFFOpenOptionsSetMaxCumulatedMemAlloc(opts, 448u << 20);
    TIFFOpenOptionsSetWarningHandlerExtR(opts, quiet, NULL);
    TIFFOpenOptionsSetErrorHandlerExtR(opts, quiet, NULL);
    TIFF *t = TIFFClientOpenExt("scan", "rm", (thandle_t)&in, read_bytes,
        no_write, seek_bytes, no_close, file_size, NULL, NULL, opts);
    TIFFOpenOptionsFree(opts);
    if (!t) return INVALID;
    int code = scan(t);
    TIFFClose(t);
    return code;
}
