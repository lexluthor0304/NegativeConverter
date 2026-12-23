"""Moves the middles of film_scan.py's FILMS so that the average drawn film has the
constants of filmLayers.js, the grey curves behind LAYERS and the crosstalk UNMIX, and the
base that scans of masked films show in the camera's own colour, 1 : 0.55 : 0.35.

usage: calibrate_films.py     (a minute; prints the ranges to put into FILMS)

The widths of the ranges stay. A trait only moves as far as the constants ask for: every
move of half a range costs as much as a grey density that is 0.005 off.
"""
import sys
from multiprocessing import Pool

import numpy as np

sys.argv = sys.argv[:1] + ['--drawn']
import film_scan as fs
import fit_layers as layers

BASE = np.log10([.55, .35])
STOPS = (layers.RAMP >= -5) & (layers.RAMP <= 5) & (layers.RAMP % 1 == 0)
UNMIX = np.array([[1.546, -.502, -.044], [-.759, 2.158, -.399], [-.057, -.884, 1.941]])
# The grey curves behind LAYERS, before a formula was fitted to them: the unmixed densities of
# red, green and blue that greys of -5, -4 .. 5 stops have on the average film.
GREYS = np.array([[0.046, 0.060, 0.068],
                  [0.108, 0.150, 0.169],
                  [0.204, 0.291, 0.327],
                  [0.324, 0.453, 0.514],
                  [0.442, 0.614, 0.701],
                  [0.556, 0.760, 0.891],
                  [0.666, 0.904, 1.087],
                  [0.786, 1.055, 1.284],
                  [0.900, 1.202, 1.482],
                  [1.012, 1.338, 1.664],
                  [1.114, 1.469, 1.844]])
MOVES = ['cyan wrong green', 'cyan wrong blue', 'magenta peak', 'magenta wrong blue', 'magenta wrong red', 'yellow peak',
         'green mask', 'blue mask', 'coupler', 'red slope', 'green slope', 'blue slope', 'red toe', 'green toe', 'blue toe', 'toe width', 'red full', 'green full', 'blue full']
RANGES = {name: np.array(limits, float) for name, limits in fs.FILMS.items()}


def ranges(moves):
    """FILMS with the middles moved by `moves` half ranges."""
    found = dict(RANGES)
    for name, move in zip(MOVES, moves):
        found[name] = RANGES[name] + move * (RANGES[name][1] - RANGES[name][0]) / 2
    return {name: tuple(limits) for name, limits in found.items()}


def bare(film, camera):
    """The film base's density in green and blue over red, as a camera sees it."""
    base = fs.scan(film, np.zeros((1, 3)), 'LED-B4', camera, matrix=False)[1]
    return np.log10(base[1:] / base[0])


def average(moves):
    fs.FILMS = ranges(moves)
    rng = np.random.default_rng(11)
    ramps = [layers.scanned(rng, True)[1] for _ in range(60)]
    curves = np.mean([ramp @ UNMIX.T for ramp in ramps], 0)[STOPS]
    rng = np.random.default_rng(12)
    unmix = layers.fit_unmixing([layers.scanned(rng, True) for _ in range(24)])
    base = np.mean([bare(fs.Film(rng), fs.CAMERAS[i % 14]) for i in range(42)], 0)
    return curves, unmix, base


def residuals(moves):
    curves, unmix, base = average(moves)
    return np.concatenate([(curves - GREYS).ravel() / .01, (unmix - UNMIX)[[0, 0, 1, 1, 2, 2], [1, 2, 0, 2, 0, 1]] / .08, (base - BASE) / .01, np.asarray(moves) * .5])


def main():
    moves, step = np.zeros(len(MOVES)), .25
    with Pool(6) as pool:
        for turn in range(7):
            trials = [moves] + [moves + step * row for row in np.eye(len(moves))]
            results = pool.map(residuals, trials)
            r, jacobian = results[0], np.stack([(x - results[0]) / step for x in results[1:]], 1)
            change = np.linalg.lstsq(np.concatenate([jacobian, .3 * np.eye(len(moves))]), -np.concatenate([r, np.zeros(len(moves))]), rcond=None)[0]
            sizes = [.4, .7, 1.]
            tried = pool.map(residuals, [moves + size * change for size in sizes])
            best = min(range(3), key=lambda i: (tried[i] ** 2).sum())
            print(f'{turn}: {(r ** 2).sum():.1f} -> {(tried[best] ** 2).sum():.1f}', flush=True)
            if (tried[best] ** 2).sum() > .995 * (r ** 2).sum():
                break
            moves = moves + sizes[best] * change
    curves, unmix, base = average(moves)
    print('grey curves off by\n', (curves - GREYS).round(3), '\nUNMIX\n', unmix.round(3), '\nbase', base.round(3))
    for name, limits in ranges(moves).items():
        print(f"    '{name}': ({limits[0]:.3f}, {limits[1]:.3f}),", '' if name not in MOVES else f'# moved {moves[MOVES.index(name)]:+.2f} half ranges')


if __name__ == '__main__':
    main()
