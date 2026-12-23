"""Fits the small network that tells a negative from a positive, in colour and in black and
white (negative2positive/src/analysis/filmTypeModel.js).

usage: fit_film_type.py <folder with p<part>a<augment> from make_film_types.py> [--epochs 24] [--write model.js] [--save weights.npz]

Part 4 is held out: none of its photographs is trained on, and the errors printed at the end
are of its scans. The network they belong to is the one --write writes, as signed bytes. It
learns from whole scans and from parts of them, because the app shows it both (VIEWS).
"""
import argparse
import base64
import glob
import os
import time

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

HEIGHT, WIDTH = 72, 96  # what the network sees
TALL, BROAD = 120, 160  # what make_film_types.py draws
VIEWS = [1, .8, .6]  # the shares of a scan filmTypeNetwork.js looks at, about its middle
KINDS = ['colour negative', 'colour positive', 'black and white negative', 'black and white positive']
CHANNELS = [48, 96, 160, 224, 256]
STRIDES = [2, 2, 2, 1]
HIDDEN = 64
DEVICE = 'mps' if torch.backends.mps.is_available() else 'cpu'


def places(x):
    """Beside the colours: how far down a pixel is, and how far from the nearest edge."""
    n, _, height, width = x.shape
    y = torch.linspace(-1, 1, height, device=x.device).view(1, 1, height, 1).expand(n, 1, height, width)
    across = torch.linspace(-1, 1, width, device=x.device).view(1, 1, 1, width).expand(n, 1, height, width)
    return torch.cat([x * 2 - 1, y, torch.maximum(y.abs(), across.abs()) * 2 - 1], 1)


def averaging(size, start, end, steps):
    """Rows that average the pixels start..end of `size` down to `steps`."""
    edges = np.linspace(start, end, steps + 1)
    low, high = np.maximum(edges[:-1, None], np.arange(size)), np.minimum(edges[1:, None], np.arange(1, size + 1))
    rows = np.maximum(high - low, 0)
    return torch.from_numpy(np.float32(rows / rows.sum(1, keepdims=True))).to(DEVICE)


def seen(x, share=1, across=.5, down=.5):
    """A part of the scans, `share` of each side, at the network's size."""
    top, left = (1 - share) * down * TALL, (1 - share) * across * BROAD
    return averaging(TALL, top, top + share * TALL, HEIGHT) @ x @ averaging(BROAD, left, left + share * BROAD, WIDTH).T


class Net(nn.Module):
    """A convolution, then four pairs of one per channel and one across the channels; their
    mean and peak over the picture; one hidden layer."""

    def __init__(self):
        super().__init__()
        self.convs = nn.ModuleList([nn.Conv2d(5, CHANNELS[0], 3, 2, 1, bias=False)])
        self.norms = nn.ModuleList([nn.BatchNorm2d(CHANNELS[0])])
        for a, b, stride in zip(CHANNELS, CHANNELS[1:], STRIDES):
            self.convs += [nn.Conv2d(a, a, 3, stride, 1, groups=a, bias=False), nn.Conv2d(a, b, 1, bias=False)]
            self.norms += [nn.BatchNorm2d(a), nn.BatchNorm2d(b)]
        self.hidden = nn.Linear(CHANNELS[-1] * 2, HIDDEN)
        self.out = nn.Linear(HIDDEN, len(KINDS))
        self.drop = nn.Dropout(.15)

    def forward(self, x):
        x = places(x)
        for conv, norm in zip(self.convs, self.norms):
            x = F.relu(norm(conv(x)))
        x = torch.cat([x.mean((2, 3)), x.amax((2, 3))], 1)
        return self.out(self.drop(F.relu(self.hidden(x))))


def load(folder, parts):
    pictures, kinds = [], []
    for path in sorted(glob.glob(os.path.join(folder, 'p*a*.u8'))):
        name = os.path.basename(path)[:-3]
        if int(name[1]) not in parts:
            continue
        pictures.append(np.memmap(path, np.uint8, 'r').reshape(-1, TALL, BROAD, 3))
        kinds.append(np.fromfile(path[:-3] + '.kind', np.uint8))
    return pictures, kinds


def scans(rows):
    return torch.from_numpy(rows).to(DEVICE).permute(0, 3, 1, 2).float() / 255


def batches(pictures, kinds, size, rng):
    order = np.concatenate([np.stack([np.full(len(k), i), np.arange(len(k))], 1) for i, k in enumerate(kinds)])
    rng.shuffle(order)
    for start in range(0, len(order) - size + 1, size):
        part = order[start:start + size]
        rows = np.empty((size, TALL, BROAD, 3), np.uint8)
        for source in np.unique(part[:, 0]):
            at = np.flatnonzero(part[:, 0] == source)
            rows[at] = pictures[source][part[at, 1]]
        yield scans(rows), torch.from_numpy(np.array([kinds[s][i] for s, i in part], np.int64)).to(DEVICE)


def varied(x, rng):
    """All of the scans or a part of them, another white balance, exposure and contrast, and the
    picture any way round."""
    n = len(x)
    x = seen(x) if rng.random() < .4 else seen(x, rng.uniform(.5, 1), rng.uniform(.2, .8), rng.uniform(.2, .8))
    rand = lambda *shape: torch.rand(*shape, device=x.device)
    normal = lambda *shape: torch.randn(*shape, device=x.device)
    cast = torch.where(rand(n, 1, 1, 1) < .4, .14, .04)
    x = (x * torch.exp(normal(n, 3, 1, 1) * cast + normal(n, 1, 1, 1) * .16)).clamp(0, 1)
    x = x ** torch.exp(normal(n, 1, 1, 1) * .2)
    x = (x + normal(*x.shape) * .012 * rand(n, 1, 1, 1)).clamp(0, 1)
    if rand(1) < .5: x = x.flip(3)
    if rand(1) < .12: x = x.flip(2)
    if rand(1) < .4: x = x.transpose(2, 3)
    return x


def odds(net, pictures, share):
    """Natural logarithms of the four probabilities."""
    net.eval()
    found = []
    with torch.no_grad():
        for source in pictures:
            for start in range(0, len(source), 512):
                found.append(F.log_softmax(net(seen(scans(np.array(source[start:start + 512])), share)), 1).cpu().numpy())
    return np.concatenate(found)


def together(views):
    """The views' logarithms averaged: they see the same scan, so they do not add up."""
    mean = np.mean(views, 0)
    p = np.exp(mean - mean.max(1, keepdims=True))
    return p / p.sum(1, keepdims=True)


def report(p, kinds):
    kinds = np.concatenate(kinds)
    best = p.argmax(1)
    table = np.array([[np.mean(best[kinds == a] == b) for b in range(4)] for a in range(4)])
    print('  rows are the truth: ' + ', '.join(KINDS))
    for a in range(4):
        print('   ', ' '.join(f'{100 * v:6.2f}' for v in table[a]))
    inverted = (p[:, 0] + p[:, 2])
    for name, own in (('colour', kinds < 2), ('black and white', kinds >= 2)):
        truth = kinds[own] % 2 == 0
        score = inverted[own]
        for sure in (.5, .8, .95):
            decided = (score > sure) | (score < 1 - sure)
            wrong = np.mean(((score > .5) != truth)[decided])
            print(f'  {name}: negative or positive, {100 * decided.mean():5.1f}% decided at {sure}, {100 * wrong:.2f}% of them wrong')


def folded(net):
    """The convolutions with their normalisation folded in, then the two linear layers."""
    layers = []
    for conv, norm in zip(net.convs, net.norms):
        scale = norm.weight / torch.sqrt(norm.running_var + norm.eps)
        layers += [conv.weight * scale[:, None, None, None], norm.bias - norm.running_mean * scale]
    layers += [net.hidden.weight, net.hidden.bias, net.out.weight, net.out.bias]
    return [layer.detach().cpu().numpy() for layer in layers]


def write(layers, path):
    """Weights as signed bytes, one scale for every output channel; offsets as floats."""
    data, scales, offsets = [], [], []
    for weight, offset in zip(layers[::2], layers[1::2]):
        flat = weight.reshape(len(weight), -1)
        scale = np.maximum(np.abs(flat).max(1), 1e-9) / 127
        data.append(np.round(flat / scale[:, None]).astype(np.int8))
        scales.append(scale)
        offsets.append(offset)
    numbers = lambda rows: '[' + ', '.join('[' + ', '.join(f'{v:.5g}' for v in row) + ']' for row in rows) + ']'
    packed = base64.b64encode(np.concatenate([d.reshape(-1) for d in data]).tobytes()).decode()
    with open(path, 'w') as file:
        file.write('// The weights of filmTypeNetwork.js, fitted by scripts/print-model/fit_film_type.py to\n'
                   '// simulated scans of public photographs. docs/print-model.md says how. Do not edit.\n'
                   f'export const FILM_TYPE_MODEL = {{\n  channels: {CHANNELS}, strides: {STRIDES}, hidden: {HIDDEN},\n'
                   f'  scales: {numbers(scales)},\n  offsets: {numbers(offsets)},\n  weights: \'{packed}\',\n}};\n')
    print('wrote', path, os.path.getsize(path), 'bytes')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('folder')
    parser.add_argument('--epochs', type=int, default=24)
    parser.add_argument('--write')
    parser.add_argument('--save')
    args = parser.parse_args()
    torch.manual_seed(7)
    rng = np.random.default_rng(7)
    held = load(args.folder, [4])
    held = (held[0][:1], held[1][:1])
    pictures, kinds = load(args.folder, range(4))
    size = 384
    net = Net().to(DEVICE)
    print(sum(p.numel() for p in net.parameters()), 'parameters,', sum(map(len, kinds)), 'pictures')
    steps = args.epochs * (sum(map(len, kinds)) // size)
    optimizer = torch.optim.AdamW(net.parameters(), lr=4e-3, weight_decay=1e-3)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, 4e-3, total_steps=steps, pct_start=.15)
    started = time.time()
    for epoch in range(args.epochs):
        net.train()
        total = count = 0
        for x, y in batches(pictures, kinds, size, rng):
            loss = F.cross_entropy(net(varied(x, rng)), y, label_smoothing=.02)
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
            schedule.step()
            total, count = total + float(loss.detach()), count + 1
        if epoch % 4 == 3 or epoch == args.epochs - 1:
            print(f'epoch {epoch + 1}: loss {total / count:.4f}, {time.time() - started:.0f} s', flush=True)
    views = [odds(net, held[0], share) for share in VIEWS]
    print('whole scans')
    report(np.exp(views[0]), held[1])
    print('three views of each')
    report(together(views), held[1])
    layers = folded(net)
    if args.save:
        np.savez(args.save, *layers)
    if args.write:
        write(layers, args.write)


if __name__ == '__main__':
    main()
