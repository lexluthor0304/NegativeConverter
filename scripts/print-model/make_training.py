"""Simulated scans of public photographs, for features.mjs and fit_balance.py.

usage: make_training.py <part 0-4> <out prefix> [--augment N] [--camera]

Every photograph becomes a scene of its own contrast, exposure and light, taken on a
film of its own (film_scan.py) and scanned with one of fourteen cameras over one of nine
lights. Writes <prefix>.u16 (96 x 72 sRGB-coded scans), .t64 (the codes of the scene's
four greys) and .i64 (the film base's codes). --camera keeps the camera's own colour.
Parts are cross-validation folds: no photograph is in two.
"""
import argparse
import os
import warnings

import numpy as np
from PIL import Image

import film_scan as fs

warnings.filterwarnings('ignore')
np.seterr(all='ignore')
WIDTH, HEIGHT, PARTS = 96, 72, 5
SCENES = os.path.join(fs.DATA, 'scenes')  # fetch_scenes.py
SHOULDER = 1.6  # the paper of printCurve.js, whose greys the model answers for


def paper(stops):
    light = .184 * 2.0 ** np.asarray(stops, float)
    return light / (1 + light ** SHOULDER) ** (1 / SHOULDER)


GREYS = np.repeat(paper([-3.2, -1.6, 0, 1.6])[:, None], 3, 1)


def photograph(name, rng, augment):
    image = Image.open(os.path.join(SCENES, name)).convert('RGB')
    if image.height > image.width:
        image = image.rotate(90, expand=True)
    if augment:
        share = float(rng.uniform(.55, 1))
        width, height = image.width * share, image.height * share
        left, top = rng.uniform(0, image.width - width), rng.uniform(0, image.height - height)
        image = image.crop((int(left), int(top), int(left + width), int(top + height)))
        if rng.random() < .5:
            image = image.transpose(Image.FLIP_LEFT_RIGHT)
    pixels = np.asarray(image.resize((WIDTH, HEIGHT), Image.BOX), float)
    blank = pixels.std() < 8 or np.percentile(pixels, 98) < 110 or np.percentile(pixels, 3) > 150
    monochrome = np.abs(pixels - pixels.mean(-1, keepdims=True)).mean() < 1.2
    return None if blank or monochrome else pixels


def base_balance(film, light, camera, rng):
    """White balance taken off the film border, more or less exactly."""
    weights = fs.illuminant(light)[:, None] * fs.camera(camera)
    base = (film.transmittance(np.zeros((1, 3))) @ weights / weights.sum(0))[0]
    return (base[1] / base) ** float(np.clip(rng.normal(.95, .08), .7, 1.05))


def layer_errors(rng):
    """Development and age: most rolls within a twentieth per layer, a few far off."""
    kind = rng.random()
    if kind < .82:
        return np.clip(rng.normal(1, .055, 3), .8, 1.2)
    return np.clip(np.exp(rng.normal(0, .2 if kind < .95 else .42, 3)), .35, 2.3)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('part', type=int)
    parser.add_argument('out')
    parser.add_argument('--augment', type=int, default=0)
    parser.add_argument('--camera', action='store_true')
    args = parser.parse_args()
    names = sorted(name for name in os.listdir(SCENES) if name.endswith('.jpg'))[:8000][args.part::PARTS]
    rng = np.random.default_rng((5000 if args.camera else 1000) + args.part + 100 * args.augment)
    scans, greys, bases = [], [], []
    for name in names:
        pixels = photograph(name, rng, args.augment)
        if pixels is None:
            continue
        contrast = float(np.clip(np.exp(rng.normal(np.log(1.25), .22)), .75, 2.0))
        haze = 10 ** float(rng.uniform(-3.4, -1.9))

        def scene(light):  # the photograph's print, read back to the light that made it
            light = np.clip(haze + (1 - haze) * light, 0, .985)
            return .184 * 2.0 ** (np.log2(light / (1 - light ** SHOULDER) ** (1 / SHOULDER) / .184) / contrast)

        camera = fs.CAMERAS[rng.integers(14)]
        light = fs.LIGHTS[rng.choice(len(fs.LIGHTS), p=fs.LIGHT_SHARES)]
        daylight = rng.random() < .85
        kelvins = float(np.clip(rng.normal(5500, 600), 4300, 7500)) if daylight else float(rng.uniform(3000, 4300))
        exposure = float(np.clip(rng.normal(0, 1.1), -2.6, 2.8))
        film = fs.Film(rng, masked=args.camera or rng.random() > .12)
        reflectances = np.concatenate([scene(fs.srgb_decode(pixels / 255)).reshape(-1, 3), scene(GREYS)])
        density = film.develop(reflectances @ film.exposure_matrix(kelvins) * 2 ** exposure)
        density = density * (layer_errors(rng) * np.clip(rng.normal(1, .07), .82, 1.2))
        density = np.maximum(density + rng.normal(0, .006, density.shape), 0)
        pick = rng.random()
        balance = 'light' if pick < (.75 if args.camera else .55) else 'auto' if pick < .75 or args.camera else base_balance(film, light, camera, rng)
        linear, base = fs.scan(film, density, light, camera, balance=balance, matrix=not args.camera,
                               level=float(rng.uniform(.45, .97)), flare=float(rng.choice([0, rng.uniform(0, .03)])))
        codes = np.maximum(np.round(np.clip(fs.srgb_encode(np.clip(linear, 0, 1)), 0, 1) * 65535), 24)
        base = np.maximum(fs.srgb_encode(np.clip(base, 0, 1)) * 65535, 24) * rng.normal(1, .01)
        scans.append(codes[:-4].reshape(HEIGHT, WIDTH, 3).astype(np.uint16))
        greys.append(codes[-4:])
        bases.append(base)
    np.array(scans).tofile(args.out + '.u16')
    np.array(greys, np.float64).tofile(args.out + '.t64')
    np.array(bases, np.float64).tofile(args.out + '.i64')
    print(args.out, len(scans), 'scans')


main()
