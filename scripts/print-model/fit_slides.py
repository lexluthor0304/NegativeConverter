"""Fits how a positive came in: the network of slideTones.js.

usage: fit_slides.py <work folder> [--install]

Every photograph comes as it is, which is right, and twice as a camera's scan of a slide:
up to 2.2 stops too dark (one in three is not), a little harder or softer, with the cast of
its light. The
production code reads the points (features.mjs --slides). Prints the five-fold error, then
fits all of the data; --install writes
negative2positive/src/silvercore/print/slideTonesModel.js. Photographs 12000 to 12299 are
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
MODEL = os.path.join(HERE, '..', '..', 'negative2positive', 'src', 'silvercore', 'print', 'slideTonesModel.js')
POINTS, HIDDEN, EPOCHS, BATCH = 6144, 48, 40, 512
SPREAD = np.array([.06, .06, .7])  # of a scan's red, blue and exposure
FINISHED = .7  # the share of the positives people bring that need nothing

encode = lambda x: np.where(x <= .0031308, 12.92 * x, 1.055 * np.maximum(x, 1e-12) ** (1 / 2.4) - .055)
decode = lambda x: np.where(x <= .04045, x / 12.92, ((np.maximum(x, 0) + .055) / 1.055) ** 2.4)


def slides(job):
    """Three positives of one photograph as (points x 3 codes, [red, blue, stops])."""
    index, name = job
    rng = np.random.default_rng([7, index])
    pixels = np.asarray(Image.open(os.path.join(SCENES, name)).convert('RGB'), float) / 255
    high, wide = pixels.shape[:2]
    share = float(rng.uniform(.6, 1))
    top, left = int(rng.uniform(0, high * (1 - share))), int(rng.uniform(0, wide * (1 - share)))
    pixels = pixels[top:top + int(high * share), left:left + int(wide * share)].reshape(-1, 3)
    if rng.random() < .05:
        pixels = np.repeat(pixels @ [[.3], [.59], [.11]], 3, 1)
    made = []
    for scan in range(3):
        points = pixels[rng.integers(0, len(pixels), POINTS)]
        target = np.zeros(3)
        if scan:
            target = np.r_[rng.normal(0, SPREAD[:2]), 0 if rng.random() < .35 else rng.uniform(0, 2.2)]
            light = .18 * (decode(points) / .18) ** rng.uniform(.9, 1.25)
            points = encode(np.clip(light * 2 ** -target[2], 0, 1)) * np.exp([target[0], 0, target[1]])
        grain = abs(rng.normal(0, .03))
        noise = rng.normal(0, grain, (POINTS, 1)) * .7 + rng.normal(0, grain, (POINTS, 3)) * .7
        made.append((np.clip(np.round((points + noise) * 255), 0, 255).astype(np.uint8), target))
    return made


def simulate(folder):
    names = sorted(name for name in os.listdir(SCENES) if name.endswith('.jpg'))
    jobs = [(i, name) for i, name in enumerate(names) if not 12000 <= i < 12300]
    targets = []
    with multiprocessing.Pool() as pool, open(os.path.join(folder, 'slides.u8'), 'wb') as file:
        for made in pool.imap(slides, jobs, chunksize=64):
            for points, target in made:
                file.write(points.tobytes())
                targets.append(target)
    np.array(targets).tofile(os.path.join(folder, 'slides.t64'))
    subprocess.run(['node', os.path.join(HERE, 'features.mjs'), '--slides', os.path.join(folder, 'slides')], check=True)


def main():
    import torch
    import torch.nn as nn
    folder = sys.argv[1]
    os.makedirs(folder, exist_ok=True)
    if not os.path.exists(os.path.join(folder, 'slides.f64')):
        simulate(folder)
    torch.set_num_threads(6)
    targets = np.fromfile(os.path.join(folder, 'slides.t64')).reshape(-1, 3)
    values = np.fromfile(os.path.join(folder, 'slides.f64')).reshape(len(targets), -1)
    finished, fold = np.arange(len(targets)) % 3 == 0, np.arange(len(targets)) // 3 % 5
    mean, scale = values.mean(0), values.std(0) + 1e-6
    X = torch.tensor(np.clip((values - mean) / scale, -4, 4), dtype=torch.float32)
    Y = torch.tensor(targets / SPREAD, dtype=torch.float32)
    weight = torch.tensor(np.where(finished, FINISHED, (1 - FINISHED) / 2) * 3, dtype=torch.float32)

    def train(members, seed):
        torch.manual_seed(seed)
        net = nn.Sequential(nn.Linear(X.shape[1], HIDDEN), nn.Tanh(), nn.Linear(HIDDEN, 3))
        optimiser = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=2e-2)
        batches = len(members) // BATCH
        schedule = torch.optim.lr_scheduler.OneCycleLR(optimiser, 6e-3, total_steps=EPOCHS * batches + 1)
        members = torch.tensor(members)
        for _ in range(EPOCHS):
            for batch in members[torch.randperm(len(members))][:batches * BATCH].split(BATCH):
                error = net(X[batch] + torch.randn(len(batch), X.shape[1]) * .03) - Y[batch]
                loss = ((error ** 2).sum(1) * weight[batch]).mean()  # the mean of what may be the case
                optimiser.zero_grad()
                loss.backward()
                optimiser.step()
                schedule.step()
        return net

    if '--no-folds' not in sys.argv:
        found = np.zeros_like(targets)
        for part in range(5):
            net = train(np.where(fold != part)[0], part)
            with torch.no_grad():
                found[fold == part] = net(X[fold == part]).numpy() * SPREAD
        cast, stops = np.hypot(*(found - targets)[:, :2].T) * 100, np.abs(found - targets)[:, 2]
        tell = lambda numbers: ' / '.join('%.2f' % n for n in np.percentile(numbers, [50, 80, 95]))
        print(f'finished: colour moved by {tell(cast[finished])} %, exposure by {tell(stops[finished])} stops')
        print(f'scans: cast left {tell(cast[~finished])} % of {tell(np.hypot(*targets[~finished, :2].T) * 100)}, exposure off by {tell(stops[~finished])} stops of {tell(targets[~finished, 2])}')

    if '--install' in sys.argv:
        weights = train(np.arange(len(X)), 9).state_dict()
        tables = [('mean', mean, 60), ('scale', scale, 60), ('hidden', weights['0.weight'], X.shape[1]), ('hiddenBias', weights['0.bias'], 60),
                  ('out', weights['2.weight'], HIDDEN), ('bias', weights['2.bias'], 60), ('spread', SPREAD, 60)]
        text = '''// Fitted by scripts/print-model/fit_slides.py as docs/positive-processing.md describes; read by
// slideTones.js. Numbers are thousandths. Inputs: slideStatistics(). One layer of `hidden`
// units (tanh) gives the red, the blue and the missing stops, each in units of `spread`.
export const SLIDE_TONES_MODEL = Object.freeze({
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
