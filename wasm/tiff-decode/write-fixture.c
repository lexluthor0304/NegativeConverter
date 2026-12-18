// Optional native writer for scripts/check-tiff-decode.mjs. Write known
// values directly into the desired layout. No transcoding or source scan.
#include <assert.h>
#include <stdint.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <tiffio.h>

enum { W = 307, H = 217, TW = 128, TH = 64 };
static void fill(uint16_t *row, int x, int y, int count, int plane, int components) {
    for (int i = 0; i < count; ++i)
        for (int c = 0; c < components; ++c) {
            uint32_t index = ((y * W) + x + i) * 3 + plane + c;
            *row++ = (uint16_t)(index * 3371 + (index % 121) * 109);
        }
}
int main(int argc, char **argv) {
    assert(argc == 7);
    TIFF *out = TIFFOpen(argv[1], argv[2]);
    assert(out);
    int separate = atoi(argv[3]), tiled = atoi(argv[4]), codec = atoi(argv[5]);
    TIFFSetField(out, TIFFTAG_IMAGEWIDTH, W);
    TIFFSetField(out, TIFFTAG_IMAGELENGTH, H);
    TIFFSetField(out, TIFFTAG_SAMPLESPERPIXEL, 3);
    TIFFSetField(out, TIFFTAG_BITSPERSAMPLE, 16);
    TIFFSetField(out, TIFFTAG_PHOTOMETRIC, PHOTOMETRIC_RGB);
    TIFFSetField(out, TIFFTAG_PLANARCONFIG, separate ? PLANARCONFIG_SEPARATE : PLANARCONFIG_CONTIG);
    TIFFSetField(out, TIFFTAG_COMPRESSION, codec);
    if (codec == COMPRESSION_LZW || codec == COMPRESSION_ADOBE_DEFLATE)
        TIFFSetField(out, TIFFTAG_PREDICTOR, PREDICTOR_HORIZONTAL);
    FILE *icc = fopen(argv[6], "rb");
    assert(icc);
    uint8_t profile[1024];
    size_t length = fread(profile, 1, sizeof(profile), icc);
    fclose(icc);
    TIFFSetField(out, TIFFTAG_ICCPROFILE, (uint32_t)length, profile);
    if (tiled) {
        TIFFSetField(out, TIFFTAG_TILEWIDTH, TW);
        TIFFSetField(out, TIFFTAG_TILELENGTH, TH);
    } else TIFFSetField(out, TIFFTAG_ROWSPERSTRIP, 11);
    const int components = separate ? 1 : 3;
    uint16_t block[TW * TH * 3];
    for (int plane = 0; plane < (separate ? 3 : 1); ++plane) {
        if (tiled) {
            for (int y = 0; y < H; y += TH) for (int x = 0; x < W; x += TW) {
                for (int j = 0; j < TH; ++j)
                    fill(block + j * TW * components, x, y + j, TW, plane, components);
                if (TIFFWriteTile(out, block, x, y, 0, plane) < 0) return 1;
            }
        } else {
            for (int y = 0; y < H; ++y) {
                fill(block, 0, y, W, plane, components);
                if (TIFFWriteScanline(out, block, y, plane) != 1) return 1;
            }
        }
    }
    TIFFClose(out);
    return 0;
}
