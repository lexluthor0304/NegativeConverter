"""Makes the three frames of the light table on the first screen, each as a negative and as
the print the app makes of it, into negative2positive/src/assets/light-table/.

usage: light_table.py <folder with the photographs>

The photographs are NeoAnalogLab's own, taken on film in Japan and finished; they are not in
the repository. Each is exposed again on a drawn film (film_scan.py), so that the three look
like neighbours on one strip.

frame 1  stall     L1009971.jpg    a street kitchen, on SantaColor 800
frame 2  taxi      L1000010.jpg    a yellow taxi, on Optik Color 200
frame 3  road      DSC09854.jpg    a road under a blue sky, on Ektachrome E100 in 120
"""
import io
import json
import os
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image, ImageCms, ImageDraw, ImageFilter

import film_scan as fs

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, '..', '..', 'negative2positive')
OUT = os.path.join(APP, 'src', 'assets', 'light-table')
BASE = np.array([214, 145, 96])  # the strip's film base on the light table, sRGB
SIZE = (1200, 800)
SHOULDER = 1.6
# The part of each file that is shown; the film's seed, its exposure in stops, and the contrast
# the photograph was finished with. A number plate that could be read is painted over.
FRAMES = {
    'stall': (dict(file='L1009971.jpg', box=(60, 40, 9460, 6307)), 21, -.4, 1.25),
    'taxi': (dict(file='L1000010.jpg', box=(1000, 40, 9460, 5680), plate=(
        (1636, 3036), (1700, 3062), (1766, 3112), (1804, 3216), (1812, 3398), (1735, 3352), (1664, 3302), (1652, 3180))), 8, -.3, 1.25),
    'road': (dict(file='DSC09854.jpg', box=(400, 640, 6000, 4373)), 8, -.3, 1.5),
}
PLATE = (70, 82, 82)


def photograph(path, box=None, size=SIZE, plate=None):
    """The middle of a photograph, or of the part of it in `box`, at 3:2."""
    image = Image.open(path)
    profile = image.info.get('icc_profile')
    image = image.convert('RGB')
    if profile:
        image = ImageCms.profileToProfile(image, ImageCms.ImageCmsProfile(io.BytesIO(profile)), ImageCms.createProfile('sRGB'), outputMode='RGB')
    if plate:
        cover = Image.new('L', image.size)
        ImageDraw.Draw(cover).polygon(plate, fill=255)
        image.paste(PLATE, mask=cover.filter(ImageFilter.GaussianBlur(6)))
    if box:
        image = image.crop(box)
    width, height = image.size
    if width * 2 > height * 3:
        margin = (width - height * 1.5) / 2
        image = image.crop((int(margin), 0, int(width - margin), height))
    else:
        margin = (height - width / 1.5) / 2
        image = image.crop((0, int(margin), width, int(height - margin)))
    return np.asarray(image.resize(size, Image.LANCZOS), float) / 255


def scene_light(picture, contrast):
    """The light of the scene in a finished photograph, whose shoulder and contrast are undone."""
    light = np.clip(.0008 + .9992 * fs.srgb_decode(picture), 0, .985)
    return .184 * 2.0 ** (np.log2(light / (1 - light ** SHOULDER) ** (1 / SHOULDER) / .184) / contrast)


def developed(light, film, rng, exposure):
    """That light on a drawn film, with grain, as a camera sees it over a light table; and the
    film's base."""
    density = film.develop(light.reshape(-1, 3) @ film.exposure_matrix(5500) * 2 ** exposure).reshape(light.shape)
    grain = np.stack([np.asarray(Image.fromarray((rng.normal(0, 1, light.shape[:2]) * 40 + 128).clip(0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(.6)), float) for _ in range(3)], -1)
    density = np.maximum(density + (grain - grain.mean()) / grain.std() * .012 * np.sqrt(np.maximum(density, 0) + .05), 0)
    return fs.scan(film, density, 'LED-B4', fs.CAMERAS[3], flare=.002)


def exposed(picture, seed, exposure, contrast):
    """A photograph taken again on a film of its own, over that film's base."""
    rng = np.random.default_rng(seed)
    light = scene_light(picture, contrast)
    linear, base = developed(light, fs.Film(rng), rng, exposure)
    return linear / base


def main():
    os.makedirs(OUT, exist_ok=True)
    frames = {}
    for name, (picture, *film) in FRAMES.items():
        path = os.path.join(sys.argv[1], picture.pop('file'))
        frames[name] = exposed(photograph(path, **picture), *film)
    with tempfile.TemporaryDirectory() as folder:
        for name, over in frames.items():
            negative = fs.srgb_encode(np.clip(over * fs.srgb_decode(BASE / 255), 0, 1))
            scan, printed = os.path.join(folder, 'scan'), os.path.join(folder, 'print')
            np.round(negative * 65535).astype('<u2').tofile(scan)
            base = dict(zip('rgb', BASE.tolist()))
            subprocess.run(['node', os.path.join(HERE, 'print_scan.mjs'), scan, printed, *map(str, SIZE), json.dumps({'filmBase': base})], check=True)
            positive = np.fromfile(printed, '<u2').reshape(SIZE[1], SIZE[0], 3) / 65535
            for kind, picture, quality in (('negative', negative, 74), ('print', positive, 76)):
                path = os.path.join(OUT, f'{name}-{kind}.webp')
                Image.fromarray(np.round(picture * 255).astype(np.uint8)).save(path, quality=quality, method=6)
                print(path, os.path.getsize(path) >> 10, 'KB')


if __name__ == '__main__':
    main()
