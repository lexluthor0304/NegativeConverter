"""Fits the balance network of printBalance.js.

usage: fit_balance.py <folder of the .f64 files> [--install]

Prints the five-fold error of the balance (stops, median / 80th / 95th percentile), then
fits all of the data; --install writes negative2positive/src/silvercore/print/printBalanceModel.js.
"""
import glob
import os
import sys

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

torch.set_num_threads(2)
VALUES, BASE, HIDDEN, EPOCHS, BATCH = 49, 5, 48, 36, 256
INPUTS = VALUES + BASE + 1
MODEL = os.path.join(os.path.dirname(__file__), '..', '..', 'negative2positive', 'src', 'silvercore', 'print', 'printBalanceModel.js')

rows, fold, camera = [], [], []
for path in sorted(glob.glob(os.path.join(sys.argv[1], '*.f64'))):  # e<augment><part> and k<augment><part>
    name = os.path.basename(path)
    part = np.fromfile(path).reshape(-1, VALUES + BASE + 13)
    rows.append(part)
    fold += [int(name[2])] * len(part)
    camera += [name[0] == 'k'] * len(part)
rows, fold, camera = np.concatenate(rows), np.array(fold), np.array(camera)
values, base = rows[:, :VALUES], rows[:, VALUES:VALUES + BASE]
greys = rows[:, VALUES + BASE:VALUES + BASE + 12].reshape(-1, 4, 3)
measured = rows[:, -1] > 0

# The answer is relative to the picture's own centre: tone, red over green, blue over green.
centre = base[:, 2:5]
tone = greys @ [.3, .5, .2]
answers = np.stack([tone - centre[:, 2:3], greys[..., 0] - greys[..., 1] - centre[:, 0:1], greys[..., 2] - greys[..., 1] - centre[:, 1:2]], -1).reshape(len(greys), 12)
mean = np.r_[values.mean(0), base[measured].mean(0)]
scale = np.r_[values.std(0), base[measured].std(0)] + 1e-6
inputs = np.clip((np.c_[values, base] - mean) / scale, -3, 3)
inputs[~measured, VALUES:] = 0
inputs = np.c_[inputs, measured]
X, Y = torch.tensor(inputs, dtype=torch.float32), torch.tensor(answers, dtype=torch.float32)


class Balance(nn.Module):
    def __init__(self):
        super().__init__()
        self.hidden = nn.Linear(INPUTS, HIDDEN)
        self.out = nn.Linear(HIDDEN, 13)
        self.direct = nn.Linear(INPUTS, 13, bias=False)
        nn.init.zeros_(self.out.weight)
        nn.init.zeros_(self.out.bias)
        nn.init.zeros_(self.direct.weight)

    def forward(self, x):
        return self.out(torch.tanh(self.hidden(x))) + self.direct(x)


def train(members, seed):
    torch.manual_seed(seed)
    net = Balance()
    optimiser = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=3e-2)
    batches = len(members) // BATCH
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimiser, 4e-3, total_steps=EPOCHS * batches + 1)
    members = torch.tensor(members)
    for _ in range(EPOCHS):
        for batch in members[torch.randperm(len(members))][:batches * BATCH].split(BATCH):
            x = X[batch]
            jitter = torch.randn(BATCH, VALUES + BASE) * .05 * torch.cat([torch.ones(BATCH, VALUES), x[:, -1:].expand(-1, BASE)], 1)
            found = net(torch.cat([x[:, :-1] + jitter, x[:, -1:]], 1))
            error = found[:, :12] - Y[batch]
            # The 13th output learns how far off the middle greys' colour is.
            off = torch.log2(torch.sqrt((error[:, [4, 5, 7, 8]].detach() ** 2).mean(1) * 2) + .03)
            loss = torch.sqrt(error ** 2 + .02).sum(1).mean() + .5 * F.smooth_l1_loss(found[:, 12], off)
            optimiser.zero_grad()
            loss.backward()
            optimiser.step()
            schedule.step()
    return net


found = np.zeros((len(inputs), 13))
for part in range(5):
    held = fold == part
    net = train(np.where(~held)[0], part)
    with torch.no_grad():
        found[held] = net(X[held]).numpy()
error = found[:, :12] - answers
spread = lambda x: '%.3f %.2f %.2f' % tuple(np.percentile(x, [50, 80, 95]))
for label, members in [('sRGB', ~camera), ('camera colour', camera)]:
    for known, which in [('measured', measured), ('unknown', ~measured)]:
        e = error[members & which]
        if len(e):
            print(f'{label}, base {known}: shadow {spread(np.hypot(e[:, 4], e[:, 5]))} | middle {spread(np.hypot(e[:, 7], e[:, 8]))}'
                  f' | highlight {spread(np.hypot(e[:, 10], e[:, 11]))} | tone {spread(abs(e[:, 6]))}')

if '--install' in sys.argv:
    weights = train(np.arange(len(inputs)), 9).state_dict()
    tables = [('mean', mean, 60), ('scale', scale, 60), ('hidden', weights['hidden.weight'], 55), ('hiddenBias', weights['hidden.bias'], 60),
              ('out', weights['out.weight'], 48), ('bias', weights['out.bias'], 60), ('direct', weights['direct.weight'], 55)]
    text = '''// Fitted by scripts/print-model/ as docs/print-model.md describes; read by printBalance.js.
// Numbers are thousandths. Inputs: balanceStatistics().values, then baseInputs() and a 1
// where the base was measured. One layer of `hidden` units (tanh) and a direct linear part
// give, for each of the four greys, its luminance, red over green and blue over green in
// stops, then log2 of the expected balance error.
export const BALANCE_MODEL = Object.freeze({
'''
    for key, table, columns in tables:
        numbers = [round(float(np.format_float_positional(float(x), precision=3, trim='-')) * 1000) for x in np.asarray(table).ravel()]
        lines = ''.join('    ' + ','.join(map(str, numbers[i:i + columns])) + ',\n' for i in range(0, len(numbers), columns))
        text += f'  {key}: [\n{lines}  ],\n'
    with open(MODEL, 'w') as file:
        file.write(text + '});\n')
    print('wrote', os.path.normpath(MODEL))
