"""Pictures of the four kinds of film the app has to tell apart, for
fit_film_type.py.

usage: make_film_types.py <part 0-4> <out prefix> [--augment N]

Every public photograph becomes one picture of each kind: a colour negative, a colour
positive (a photo, a slide, a print, a scan someone already converted), a black and white
negative and a black and white positive, each as cameras, scanners and labs hand them over:
over different lights, white balances and renderings, with film, holes, a mount or paper
around it or cropped to the picture. Writes <prefix>.u8 (160 x 120, display coded) and
<prefix>.kind (0-3 in the order above). Parts are cross-validation folds: no photograph is
in two.
"""
import argparse
import os
import warnings

import numpy as np
from PIL import Image

import film_scan as fs

warnings.filterwarnings('ignore')
np.seterr(all='ignore')
WIDTH, HEIGHT, PARTS = 160, 120, 5
STRIPS = .34  # how many scans of film show a length of it, not one frame
SCENES = os.path.join(fs.DATA, 'scenes')
LUMA = np.array(fs.LUMA)


def photograph(name, rng):
    image = Image.open(os.path.join(SCENES, name)).convert('RGB')
    share = float(rng.uniform(.6, 1))
    width, height = image.width * share, image.height * share
    left, top = rng.uniform(0, image.width - width), rng.uniform(0, image.height - height)
    image = image.crop((int(left), int(top), int(left + width), int(top + height)))
    # Upright pictures lie on their side in a scan as often as they stand.
    if image.height > image.width or rng.random() < .12:
        image = image.rotate(90 if rng.random() < .5 else -90, expand=True)
    if rng.random() < .1:
        image = image.rotate(180)
    if rng.random() < .5:
        image = image.transpose(Image.FLIP_LEFT_RIGHT)
    pixels = np.asarray(image.resize((WIDTH, HEIGHT), Image.BOX), float) / 255
    blank = pixels.std() < .03 or np.percentile(pixels, 98) < .3
    colour = np.abs(pixels - pixels.mean(-1, keepdims=True)).mean() * 255
    return (None if blank else pixels), colour


def frame_around(rng):
    """How far the picture is from each side, as shares of the frame, and how far the film is."""
    pick = rng.random()
    if pick < .45:
        return np.zeros(4), np.zeros(4)
    picture = rng.uniform(.01, .1, 4) if pick < .85 else np.array([rng.uniform(.12, .2), rng.uniform(.12, .2), *rng.uniform(.0, .06, 2)])
    film = picture * rng.uniform(0, 1, 4) * (rng.random(4) < .5)
    if rng.random() < .3:
        sides = rng.random(4) < .5
        picture, film = np.where(sides, picture, 0), np.where(sides, film, 0)
    return picture, film


def placed(picture_pixels, picture, film, base, beyond, rng, holes=None):
    """The picture laid into film of colour `base`, that into `beyond`."""
    out = np.empty((HEIGHT, WIDTH, 3))
    out[:] = beyond
    t, b, l, r = [int(round(v)) for v in (film[0] * HEIGHT, film[1] * HEIGHT, film[2] * WIDTH, film[3] * WIDTH)]
    out[t:HEIGHT - b, l:WIDTH - r] = base
    t, b, l, r = [int(round(v)) for v in (picture[0] * HEIGHT, picture[1] * HEIGHT, picture[2] * WIDTH, picture[3] * WIDTH)]
    if holes is not None and t >= .1 * HEIGHT:
        pitch, half = WIDTH / 9.5, round(.028 * HEIGHT)
        phase = rng.uniform(0, .9) * pitch
        for row in (slice(max(0, t // 2 - half), t // 2 + half), slice(HEIGHT - b // 2 - half, HEIGHT - max(0, b // 2 - half))):
            for n in range(11):
                x = int(phase + n * pitch)
                out[row, max(0, x):max(0, x + int(.5 * pitch))] = holes
    inner = np.asarray([np.asarray(Image.fromarray(np.float32(picture_pixels[..., c])).resize((WIDTH - l - r, HEIGHT - t - b), Image.BOX)) for c in range(3)])
    out[t:HEIGHT - b, l:WIDTH - r] = np.moveaxis(inner, 0, -1)
    return out


def strip(picture_pixels, base, light, rng, ink=(1, .8, .35)):
    """A length of film: the picture between its neighbours, the edges with their holes and
    their print, and what is around the film: a light table, its cover, clips that hold the ends
    down, or the window of a holder. It lies across the scan or upright, and never quite straight."""
    upright = rng.random() < .2
    height, width = (WIDTH, HEIGHT) if upright else (HEIGHT, WIDTH)
    pad = 10  # what the tilt brings in from outside
    out = np.empty((height + 2 * pad, width + 2 * pad, 3))
    dark = np.full(3, rng.uniform(0, .012))
    out[:] = light if rng.random() < .75 else dark
    perforated = rng.random() < .75
    shape = (1.5 if rng.random() < .92 else .71) if perforated else rng.choice([.77, 1, 1.22, 1.5])
    high = int(min(height * rng.uniform(.32, .8), .97 * width / shape))
    wide = int(high * shape)
    gap = max(1, int(round(wide / 18 if perforated else wide * rng.uniform(.03, .1))))
    edge = int(round(high * (.229 if perforated else .055)))
    top = pad + (height - high) // 2 - edge + int(rng.normal(0, .05) * height)
    left = pad + (width - wide) // 2 + int(rng.normal(0, .05) * width)
    far = 2 * (width + wide)
    ends = [-far if rng.random() < .65 else left - gap - int(rng.uniform(0, 1.2) * wide), far if rng.random() < .65 else left + wide + gap + int(rng.uniform(0, 1.2) * wide)]

    def fill(rows, columns, value):
        rows, columns = slice(max(0, rows[0]), max(0, rows[1])), slice(max(0, columns[0], ends[0]), max(0, min(columns[1], ends[1])))
        if out[rows, columns].size:
            out[rows, columns] = value
        return rows, columns

    fill((top, top + high + 2 * edge), (-far, far), base)
    turned = np.rot90(picture_pixels) if wide < high else picture_pixels
    small = np.moveaxis(np.asarray([np.asarray(Image.fromarray(np.float32(turned[..., c])).resize((wide, high), Image.BOX)) for c in range(3)]), 0, -1)
    around = int(np.ceil((width + 2 * pad) / (wide + gap)))
    for n in sorted(range(-around, around + 1), key=abs, reverse=True):
        x = left + n * (wide + gap)
        rows, columns = fill((top + edge, top + edge + high), (x, x + wide), base)
        if not out[rows, columns].size:
            continue
        tile = small
        if n:  # another picture of the same film
            tile = np.roll(small[:, ::-1] if n % 2 else small[::-1], int(rng.integers(wide)), 1)
            tile = np.minimum(base * (np.maximum(tile, 1e-6) / base) ** rng.uniform(.6, 1.3), light)
        part = tile[rows.start - top - edge:rows.stop - top - edge, columns.start - x:columns.stop - x]
        out[rows, columns] = part[:out[rows, columns].shape[0], :out[rows, columns].shape[1]]
    if rng.random() < .7:  # numbers and names along the edges, dark on a negative and light on a slide
        ink = base * rng.uniform(.15, .6) if base.max() > .1 * light.max() else light * rng.uniform(.1, .7) * ink
        size = max(1, int(round(high * .05)))
        for row in (top + max(0, int(edge * .1)), top + high + 2 * edge - size - max(0, int(edge * .1))):
            for _ in range(rng.integers(2, 9)):
                x = int(rng.uniform(0, width + 2 * pad))
                for letter in range(rng.integers(1, 9)):
                    fill((row, row + size), (x + letter * (size + 1), x + letter * (size + 1) + size), ink)
    if perforated:
        pitch, tall = (wide + gap) / (8 if shape > 1 else 4), max(2, int(round(high * .117)))
        for row in (top + int(round(edge * .36)), top + edge + high + edge - int(round(edge * .36)) - tall):
            for n in range(-int(far / pitch), int(far / pitch)):
                x = left + int(round(n * pitch))
                fill((row, row + tall), (x, x + max(1, int(round(pitch * .42)))), light)
    y, x = np.mgrid[:out.shape[0], :out.shape[1]]
    held = rng.random()
    if held < .35:  # round weights or clips on the ends
        for side in (0, 1):
            if rng.random() < .8:
                radius, reach = height * rng.uniform(.4, 1), rng.uniform(.15, .95) * max(2, (left if side == 0 else out.shape[1] - left - wide))
                centre = reach - radius if side == 0 else out.shape[1] - reach + radius
                out[(x - centre) ** 2 + (y - out.shape[0] * rng.uniform(.3, .7)) ** 2 < radius ** 2] = dark
    elif held < .7:  # the window of a holder, often longer than one frame
        beside = [wide * (rng.uniform(0, .06) if rng.random() < .5 else rng.uniform(.06, .7)) for _ in range(2)]
        above = [edge * rng.uniform(-.25, .97) for _ in range(2)]
        out[(x < left - beside[0]) | (x >= left + wide + beside[1]) | (y < top + above[0]) | (y >= top + high + 2 * edge - above[1])] = dark
    tilt = float(rng.normal(0, 1.1))
    out = np.stack([np.asarray(Image.fromarray(np.float32(out[..., c])).rotate(tilt, Image.BILINEAR)) for c in range(3)], -1)
    out = out[pad:pad + height, pad:pad + width].astype(float)
    return np.rot90(out, 1 if rng.random() < .5 else 3) if upright else out


def tone(linear, strength):
    """A camera's or a lab's curve: steeper in the middle, rolled off at the ends."""
    codes = np.clip(fs.srgb_encode(np.clip(linear, 0, None)), 0, 1.2)
    curve = codes + strength * .5 * (codes - .46) * np.maximum(1 - ((codes - .46) / .56) ** 2, 0)
    return np.clip(curve, 0, 1)


def saturated(codes, amount):
    grey = codes @ LUMA
    return np.clip(grey[..., None] + (codes - grey[..., None]) * amount, 0, 1)


def rendered(linear, rng):
    """Linear light -> the codes of a file: a RAW decode, a camera's JPEG, or a scanner's levels."""
    pick = rng.random()
    if pick < .5:
        codes = fs.srgb_encode(np.clip(linear, 0, 1))
    elif pick < .82:
        codes = saturated(tone(linear, rng.uniform(0, .9)), rng.uniform(.85, 1.5))
    else:
        codes = fs.srgb_encode(np.clip(linear, 0, 1))
        flat = codes.reshape(-1, 3)
        low, high = np.percentile(flat, rng.uniform(0, 1.5), 0), np.percentile(flat, 100 - rng.uniform(0, 1), 0)
        share = rng.uniform(.3, 1)
        if rng.random() < .5:
            low, high = np.full(3, low.min()), np.full(3, high.max())
        codes = codes * (1 - share) + np.clip((codes - low) / np.maximum(high - low, .05), 0, 1) * share
    if rng.random() < .3:
        codes = np.round(codes * 255) / 255
    return np.clip(codes, 0, 1)


def scene_light(pixels, rng):
    """The light in front of the camera: what a photograph's print shows, read back."""
    contrast = float(np.clip(np.exp(rng.normal(np.log(1.2), .22)), .75, 2.0))
    haze = 10 ** float(rng.uniform(-3.4, -1.9))
    light = np.clip(haze + (1 - haze) * fs.srgb_decode(pixels), 0, .985)
    return .184 * 2.0 ** (np.log2(light / (1 - light ** 1.6) ** (1 / 1.6) / .184) / contrast)


def colour_negative(pixels, rng):
    masked = rng.random() > .24
    film = fs.Film(rng, masked=masked)
    camera, light = fs.CAMERAS[rng.integers(14)], fs.LIGHTS[rng.choice(len(fs.LIGHTS), p=fs.LIGHT_SHARES)]
    kelvins = float(np.clip(rng.normal(5500, 600), 4300, 7500)) if rng.random() < .82 else float(rng.uniform(2700, 4300))
    exposure = float(np.clip(rng.normal(0, 1.2), -3, 3))
    density = film.develop(scene_light(pixels, rng).reshape(-1, 3) @ film.exposure_matrix(kelvins) * 2 ** exposure)
    # Films without a mask are often made for aerial cameras or by newcomers: steeper, with more
    # of a colour of their own. Any film may have been pushed.
    steeper = rng.normal(.2, .25) if not masked else rng.normal(.2, .12) if rng.random() < .12 else rng.normal(0, .07)
    density = density * (np.exp(rng.normal(0, .06 if rng.random() < .85 else .25, 3)) * np.clip(np.exp(steeper), .75, 2))
    density = np.maximum(density + rng.normal(0, .006, density.shape), 0)
    pick = rng.random()
    balance = 'light' if pick < .45 else 'auto' if pick < .65 else np.exp(rng.normal(0, .22, 3)) if pick < .8 else 'light'
    linear, base = fs.scan(film, density, light, camera, balance=balance, matrix=rng.random() < .85, level=1, flare=float(rng.uniform(0, .03)))
    if pick >= .8:  # balanced on the film itself, more or less
        gains = (base[1] / base) ** float(rng.uniform(.4, 1.05))
        linear, base = linear * gains, base * gains
        linear, base = linear / base.max(), base / base.max()
    picture, around = frame_around(rng)
    bare = 10 ** film.base[fs.STATUS_M]  # about how much brighter the light is than the base
    beyond = np.full(3, rng.uniform(0, .012)) if rng.random() < .7 else np.minimum(base * bare, 4)
    level = rng.uniform(.3, 1.1) if rng.random() < .75 else rng.uniform(.06, .3)
    if rng.random() < STRIPS:
        whole = strip(linear.reshape(HEIGHT, WIDTH, 3), base, np.minimum(base * bare, 4), rng)
    else:
        whole = placed(linear.reshape(HEIGHT, WIDTH, 3), picture, around, base, beyond, rng, holes=np.minimum(base * bare, 4) if rng.random() < .6 else None)
    return rendered(whole * level, rng)


def colour_positive(pixels, rng):
    linear = fs.srgb_decode(pixels)
    pick = rng.random()
    picture, around = frame_around(rng)
    if pick < .4:  # a photo as it is, or under another light
        if rng.random() < .5:
            gains = fs.illuminant(float(rng.uniform(2300, 11000)))[[int(np.argmin(abs(fs.WAVES - w))) for w in (610, 545, 460)]]
            linear = linear * (gains / gains[1]) ** rng.uniform(.2, 1)
        linear = linear * 2 ** rng.uniform(-1.6, .6)
        if rng.random() < .75:
            picture = around = np.zeros(4)
        base, beyond = np.full(3, rng.choice([0, 1])), np.full(3, rng.choice([0, 1]))
    elif pick < .72:  # a slide: steep, deep, often faded, in a mount or in its own black film
        gamma = rng.uniform(1.1, 1.9)
        linear = .18 * (np.maximum(linear, 1e-4) / .18) ** gamma
        fade = 10 ** -np.abs(rng.normal(0, .06 if rng.random() < .6 else .3, 3))
        linear = np.clip(linear, 0, 1) ** rng.uniform(.75, 1, 3) * np.exp(rng.normal(0, .12, 3)) * fade
        linear = np.maximum(linear, 10 ** rng.uniform(-3, -1.5)) * 2 ** rng.uniform(-1.5, .4)
        base = np.full(3, 10 ** rng.uniform(-3.2, -2)) * np.exp(rng.normal(0, .25, 3))
        beyond = np.zeros(3) if rng.random() < .75 else np.ones(3)
    elif pick < .86:  # a print on white or yellowed paper
        paper = np.array([1, 1, 1]) * rng.uniform(.7, 1) * np.exp(-np.abs(rng.normal(0, .12, 3)) * [0, .5, 1.4])
        linear = (rng.uniform(.005, .09) + linear * .92) * paper * np.exp(rng.normal(0, .08, 3))
        base, beyond = paper, np.full(3, rng.uniform(0, 1)) * np.exp(rng.normal(0, .1, 3))
    else:  # converted before it came here: its film border is black
        linear = np.clip(linear * 2 ** rng.uniform(-.7, .5) * np.exp(rng.normal(0, .15, 3)), 0, 1)
        base, beyond = np.full(3, rng.uniform(0, .01)), np.full(3, rng.choice([0, 1]))
    if .4 <= pick < .72 and rng.random() < STRIPS:
        whole = strip(linear, base, np.ones(3) * np.exp(rng.normal(0, .06, 3)) * rng.uniform(.8, 2), rng)
    else:
        whole = placed(linear, picture, around, base, beyond, rng, holes=np.ones(3) if pick > .4 and rng.random() < .3 else None)
    codes = rendered(whole, rng)
    return saturated(codes, rng.uniform(.5, 1.6)) if rng.random() < .4 else codes


def monochrome_tint(rng):
    """The colour a camera gives a grey: a gain per channel that also leans with density."""
    return np.exp(rng.normal(0, .05, 3)), rng.normal(0, .03, 3)


def greys(pixels, rng):
    weights = np.clip(LUMA + rng.normal(0, .15, 3), .02, None)
    return scene_light(np.repeat((pixels @ (weights / weights.sum()))[..., None], 3, -1), rng)[..., 0]


def mono_negative(pixels, rng):
    light = np.log10(greys(pixels, rng) / .184) + rng.normal(.1, .35)
    gamma, toe, width = np.clip(np.exp(rng.normal(-.43, .2)), .42, 1.15), rng.uniform(-1.6, -1.1), rng.uniform(.35, .6)
    density = gamma * width * np.log10(1 + 10 ** ((light - toe) / width))
    density = density - .3 * np.log10(1 + 10 ** ((density - rng.uniform(1.8, 2.8)) / .3))
    density = np.maximum(density + rng.normal(0, .015, density.shape), 0)
    gain, lean = monochrome_tint(rng)
    clear = 10 ** -rng.uniform(.04, .4)
    linear = clear * 10 ** -(density[..., None] * (1 + lean)) * gain
    picture, around = frame_around(rng)
    base = clear * gain
    beyond = np.full(3, rng.uniform(0, .012)) if rng.random() < .7 else gain
    if rng.random() < STRIPS:
        whole = strip(linear, base, gain, rng)
    else:
        whole = placed(linear, picture, around, base, beyond, rng, holes=gain if rng.random() < .6 else None)
    return rendered(whole / gain.max() * (rng.uniform(.4, 1.2) if rng.random() < .8 else rng.uniform(.1, .4)), rng)


def mono_positive(pixels, rng):
    light = greys(pixels, rng)
    linear = np.clip(light / (1 + light ** 1.6) ** (1 / 1.6), 0, 1) ** rng.uniform(.85, 1.5)
    gain, lean = monochrome_tint(rng)
    if rng.random() < .3:  # toned, or on yellowed paper
        gain = gain * np.array([1.06, 1, rng.uniform(.75, 1)])
    linear = np.maximum(linear, 10 ** rng.uniform(-3.3, -1.3))[..., None] ** (1 + lean) * gain
    picture, around = frame_around(rng)
    white = rng.random() < .5
    base = gain * (rng.uniform(.7, 1) if white else rng.uniform(0, .012))
    if not white and rng.random() < STRIPS:  # black and white film developed as slides
        whole = strip(linear, base, gain * rng.uniform(1, 2), rng, ink=(1, 1, 1))
    else:
        whole = placed(linear, picture, around, base, np.full(3, rng.choice([0, 1])), rng)
    return rendered(whole * 2 ** rng.uniform(-1, .3), rng)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('part', type=int)
    parser.add_argument('out')
    parser.add_argument('--augment', type=int, default=0)
    parser.add_argument('--limit', type=int)
    args = parser.parse_args()
    names = sorted(name for name in os.listdir(SCENES) if name.endswith('.jpg'))[args.part::PARTS][:args.limit]
    rng = np.random.default_rng(70000 + args.part + 100 * args.augment)
    kinds = []
    with open(args.out + '.u8', 'wb') as out:
        for name in names:
            for kind, make in enumerate((colour_negative, colour_positive, mono_negative, mono_positive)):
                pixels, colour = photograph(name, rng)
                if pixels is None or (kind < 2 and colour < 4):
                    continue
                out.write(np.round(np.clip(make(pixels, rng), 0, 1) * 255).astype(np.uint8).tobytes())
                kinds.append(kind)
    np.array(kinds, np.uint8).tofile(args.out + '.kind')
    print(args.out, np.bincount(kinds, minlength=4), 'pictures')


if __name__ == '__main__':
    main()
