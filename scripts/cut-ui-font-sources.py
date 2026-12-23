"""Cuts the committed sources of the interface's fonts: one weight, common characters.

usage: cut-ui-font-sources.py <folder of originals> <output folder>

The folder holds NationalPark.ttf, ResourceHanRoundedCN-Regular.ttf and
ResourceHanRoundedJP-Regular.ttf; negative2positive/public/fonts/studio/README.md says where
they come from. The output belongs in negative2positive/src/assets/fonts/studio/.
Needs fontTools with brotli.
"""
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer


def characters(codec, rows):
    """The characters of a two-byte code, by the first byte."""
    found = set()
    for first, last in rows:
        for high in range(first, last + 1):
            for low in range(0xA1, 0xFF):
                try:
                    found.add(ord(bytes([high, low]).decode(codec)))
                except (UnicodeDecodeError, TypeError):
                    pass
    return found


LATIN = (set(range(0x20, 0x7F)) | set(range(0xA0, 0x250)) | set(range(0x2000, 0x2070)) | {0x20AC, 0x2122}
         | set(range(0x2190, 0x2200)) | {0x2212, 0x2248, 0x2260, 0x2264, 0x2265})
FULL_WIDTH = set(range(0xFF01, 0xFF5F)) | set(range(0x3000, 0x3040)) | {0x25B6, 0x25BC, 0x25CF, 0x2318, 0x21E7}
GB_2312 = characters('gb2312', [(0xA1, 0xA3), (0xB0, 0xF7)])
JIS_X_0208 = characters('euc_jp', [(0xA1, 0xA8), (0xB0, 0xF4)])


def cut(font, path, wanted):
    options = subset.Options()
    options.flavor = 'woff2'
    options.layout_features = ['*']
    options.hinting = False
    options.notdef_outline = True
    options.name_IDs = ['*']
    options.name_languages = ['*']
    there = set(font.getBestCmap()) & wanted
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=there)
    subsetter.subset(font)
    subset.save_font(font, path, options)
    print(path, len(there), 'characters', os.path.getsize(path) >> 10, 'KB')


if __name__ == '__main__':
    originals, out = sys.argv[1:3]
    os.makedirs(out, exist_ok=True)
    park = instancer.instantiateVariableFont(TTFont(os.path.join(originals, 'NationalPark.ttf')), {'wght': 400})
    cut(park, os.path.join(out, 'national-park-latin.woff2'), LATIN)
    for region, name, wanted in (('CN', 'sc', GB_2312), ('JP', 'jp', JIS_X_0208)):
        font = TTFont(os.path.join(originals, f'ResourceHanRounded{region}-Regular.ttf'))
        cut(font, os.path.join(out, f'han-rounded-{name}.woff2'), wanted | FULL_WIDTH | LATIN)
