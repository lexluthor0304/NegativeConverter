"""Fits the tones of a black and white negative: the network of greyNegative.js.

usage: fit_tones.py <work folder> [--draws N] [--install]

Every photograph is taken N times on a black and white film of its own (how it renders
colours, its curve, its base) with an exposure, a development and a scan of its own, and the
production code reads the scans (features.mjs --grey). Prints the five-fold error of the
print in L*, then fits all of the data; --install writes
negative2positive/src/silvercore/print/greyNegativeModel.js. Photographs 12000 to 12299 are
kept out for evaluation.
"""
import multiprocessing
import os
import subprocess
import sys

import numpy as np
from PIL import Image

DATA = os.environ.get('NC_PRINT_DATA', '')
SCENES = os.path.join(DATA, 'scenes')
HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, '..', '..', 'negative2positive', 'src', 'silvercore', 'print', 'greyNegativeModel.js')
WIDTH, HEIGHT = 96, 72
SHOULDER = 1.6  # the paper of printCurve.js
PRINT_GREYS = np.array([-3.2, -1.6, 0, 1.6])
VALUES, FILM, HIDDEN, EPOCHS, BATCH = 36, 5, 40, 30, 256

encode = lambda x: np.where(x <= .0031308, 12.92 * x, 1.055 * np.maximum(x, 1e-12) ** (1 / 2.4) - .055)
decode = lambda x: np.where(x <= .04045, x / 12.92, ((np.maximum(x, 0) + .055) / 1.055) ** 2.4)


def paper(stops):
    light = .184 * 2.0 ** np.asarray(stops, float)
    return light / (1 + light ** SHOULDER) ** (1 / SHOULDER)


def film(rng):
    """Density over the base against decades of light, 0 an 18% grey at the rated speed."""
    slope = float(np.clip(np.exp(rng.normal(np.log(.6), .2)), .36, 1.1))  # emulsion and development
    toe, width, full = rng.uniform(-1.5, -1), rng.uniform(.3, .7), rng.uniform(1.7, 3.2)

    def density(exposure):
        line = slope * width * np.log10(1 + 10 ** ((exposure - toe) / width))
        return full - .25 * np.log10(1 + 10 ** ((full - line) / .25))
    floor = density(np.array(-6.))
    return lambda exposure: np.maximum(density(exposure) - floor, 0)


def negative(job):
    """A scan of one photograph as (96 x 72 codes and the codes of its four greys, the base's code)."""
    name, seed = job
    rng = np.random.default_rng(seed)
    image = Image.open(os.path.join(SCENES, name)).convert('RGB')
    share = float(rng.uniform(.6, 1))
    width, height = image.width * share, image.height * share
    left, top = rng.uniform(0, image.width - width), rng.uniform(0, image.height - height)
    image = image.crop((int(left), int(top), int(left + width), int(top + height)))
    if image.height > image.width:
        image = image.rotate(90 if rng.random() < .5 else -90, expand=True)
    if rng.random() < .06:
        image = image.rotate(180)
    if rng.random() < .5:
        image = image.transpose(Image.FLIP_LEFT_RIGHT)
    pixels = np.asarray(image.resize((WIDTH, HEIGHT), Image.BOX), float)
    if pixels.std() < 8 or np.percentile(pixels, 98) < 110 or np.percentile(pixels, 3) > 150:
        return None
    mix = rng.dirichlet(np.array([.30, .44, .26]) * 40)  # panchromatic, one in seven through a filter
    if rng.random() < .15:
        mix = mix * np.array([1.8, 1, .25])
    light = (decode(pixels / 255) * (mix / mix.sum())).sum(-1)
    contrast = float(np.clip(np.exp(rng.normal(np.log(1.25), .22)), .75, 2))
    haze = 10 ** float(rng.uniform(-3.4, -1.9))

    def scene(light):  # the photograph's print, read back to the light that made it
        light = np.clip(haze + (1 - haze) * light, 0, .985)
        return np.log2(light / (1 - light ** SHOULDER) ** (1 / SHOULDER) / .184) / contrast
    exposure = float(np.clip(rng.normal(.2, 1.1), -2.4, 3))
    stops = np.r_[scene(light).ravel(), scene(paper(PRINT_GREYS))] + exposure
    through = 10 ** -film(rng)(stops * np.log10(2))
    flare = float(rng.choice([0, rng.uniform(0, .03)]))
    glare = flare * through[:-4].mean()
    level = float(rng.uniform(.4, .97))
    code = lambda x: np.clip(np.round(encode(level * ((1 - flare) * x + glare)) * 65535), 24, 65535)
    return code(through).astype(np.uint16), code(1.) * rng.normal(1, .008)


def simulate(folder, draws):
    names = sorted(name for name in os.listdir(SCENES) if name.endswith('.jpg'))
    jobs = [(name, [draw, i]) for draw in range(draws) for i, name in enumerate(names) if not 12000 <= i < 12300]
    with multiprocessing.Pool() as pool:
        made = [(scan, i[1]) for scan, (_, i) in zip(pool.imap(negative, jobs, chunksize=64), jobs) if scan]
    np.stack([scan[0] for scan, _ in made]).tofile(os.path.join(folder, 'tones.u16'))
    np.array([scan[1] for scan, _ in made]).tofile(os.path.join(folder, 'tones.i64'))
    np.array([i for _, i in made]).tofile(os.path.join(folder, 'tones.scene'))
    subprocess.run(['node', os.path.join(HERE, 'features.mjs'), '--grey', os.path.join(folder, 'tones')], check=True)


def lightness(greys, stops):
    """L* of what lies `stops` dense, printed through its four greys (printCurve.js printStopsThrough)."""
    greys = greys.copy()
    for k in range(1, 4):
        greys[:, k] = np.maximum(greys[:, k], greys[:, k - 1] + .35)
    slope = 1.6 / np.diff(greys)
    between = 2 * slope[:, :-1] * slope[:, 1:] / (slope[:, :-1] + slope[:, 1:])
    tangent = np.c_[slope[:, 0], between, slope[:, -1]]
    k = np.clip((stops[:, :, None] >= greys[:, None]).sum(-1) - 1, 0, 2)
    take = lambda table, at: np.take_along_axis(table, at, 1)
    h = take(greys, k + 1) - take(greys, k)
    t = (stops - take(greys, k)) / h
    curve = ((2 * t ** 3 - 3 * t ** 2 + 1) * PRINT_GREYS[k] + (t ** 3 - 2 * t ** 2 + t) * h * take(tangent, k)
             + (3 * t ** 2 - 2 * t ** 3) * PRINT_GREYS[k + 1] + (t ** 3 - t ** 2) * h * take(tangent, k + 1))
    curve = np.where(t < 0, PRINT_GREYS[k] + (stops - take(greys, k)) * take(tangent, k), curve)
    curve = np.where(t > 1, PRINT_GREYS[k + 1] + (stops - take(greys, k + 1)) * take(tangent, k + 1), curve)
    y = paper(curve)
    return np.where(y > .008856, 116 * np.cbrt(y) - 16, 903.3 * y)


def main():
    import torch
    import torch.nn as nn
    folder = sys.argv[1]
    os.makedirs(folder, exist_ok=True)
    draws = int(sys.argv[sys.argv.index('--draws') + 1]) if '--draws' in sys.argv else 4
    simulate(folder, draws)
    torch.set_num_threads(6)
    rows = np.fromfile(os.path.join(folder, 'tones.f64')).reshape(-1, VALUES + FILM + 5)
    fold = np.repeat(np.fromfile(os.path.join(folder, 'tones.scene'), int), 2) % 5
    values, film_values, greys, measured = np.split(rows, [VALUES, VALUES + FILM, VALUES + FILM + 4], 1)
    measured = measured[:, 0] > 0
    middle = film_values[:, :1]
    mean = np.r_[values.mean(0), film_values[measured].mean(0)]
    scale = np.r_[values.std(0), film_values[measured].std(0)] + 1e-6
    inputs = np.clip((np.c_[values, film_values] - mean) / scale, -3.5, 3.5)
    inputs[~measured, VALUES:] = 0
    X = torch.tensor(np.c_[inputs, measured], dtype=torch.float32)
    Y = torch.tensor(greys - middle, dtype=torch.float32)

    class Tones(nn.Module):
        def __init__(self):
            super().__init__()
            self.hidden, self.out = nn.Linear(X.shape[1], HIDDEN), nn.Linear(HIDDEN, 4)
            self.direct = nn.Linear(X.shape[1], 4, bias=False)
            for table in (self.out.weight, self.out.bias, self.direct.weight):
                nn.init.zeros_(table)

        def forward(self, x):
            return self.out(torch.tanh(self.hidden(x))) + self.direct(x)

    def train(members, seed):
        torch.manual_seed(seed)
        net = Tones()
        optimiser = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=2e-2)
        batches = len(members) // BATCH
        schedule = torch.optim.lr_scheduler.OneCycleLR(optimiser, 5e-3, total_steps=EPOCHS * batches + 1)
        members = torch.tensor(members)
        for _ in range(EPOCHS):
            for batch in members[torch.randperm(len(members))][:batches * BATCH].split(BATCH):
                x = X[batch]
                known = torch.cat([torch.ones(BATCH, VALUES), x[:, -1:].expand(-1, FILM), torch.zeros(BATCH, 1)], 1)
                error = net(x + torch.randn_like(x) * .04 * known) - Y[batch]
                loss = torch.sqrt(error ** 2 + .02).sum(1).mean()
                optimiser.zero_grad()
                loss.backward()
                optimiser.step()
                schedule.step()
        return net

    if '--no-folds' not in sys.argv:
        found = np.zeros_like(greys)
        for part in range(5):
            net = train(np.where(fold != part)[0], part)
            with torch.no_grad():
                found[fold == part] = net(X[fold == part]).numpy() + middle[fold == part]
        shown = middle + np.c_[values[:, :12], np.zeros(len(values))]  # the picture's own tones
        print_error = np.abs(lightness(found, shown) - lightness(greys, shown)).mean(1)
        for label, which in [('measured', measured), ('unknown', ~measured)]:
            print(f'base {label}: print off by %.1f / %.1f L* (median, 80th percentile), middle grey by %.2f / %.2f stops' % (
                *np.percentile(print_error[which], [50, 80]), *np.percentile(np.abs(found - greys)[which, 2], [50, 80])))

    if '--install' in sys.argv:
        weights = train(np.arange(len(X)), 9).state_dict()
        tables = [('mean', mean, 60), ('scale', scale, 60), ('hidden', weights['hidden.weight'], X.shape[1]), ('hiddenBias', weights['hidden.bias'], 60),
                  ('out', weights['out.weight'], HIDDEN), ('bias', weights['out.bias'], 60), ('direct', weights['direct.weight'], X.shape[1])]
        text = '''// Fitted by scripts/print-model/fit_tones.py as docs/print-model.md describes; read by
// greyNegative.js. Numbers are thousandths. Inputs: toneStatistics().values, then .film and a
// 1 where the base was measured. One layer of `hidden` units (tanh) and a direct linear part
// give the four greys in stops over the picture's middle.
export const GREY_NEGATIVE_MODEL = Object.freeze({
'''
        for key, table, columns in tables:
            numbers = [str(round(float(x) * 1000)) for x in np.asarray(table).ravel()]
            lines = ''.join('    ' + ','.join(numbers[i:i + columns]) + ',\n' for i in range(0, len(numbers), columns))
            text += f'  {key}: [\n{lines}  ],\n'
        with open(MODEL, 'w') as file:
            file.write(text + '});\n')
        print('wrote', os.path.normpath(MODEL))


if __name__ == '__main__':
    main()
