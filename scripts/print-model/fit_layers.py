"""Works out the constants of filmLayers.js: SENSOR, UNMIX and LAYERS.

usage: fit_layers.py          (seconds)

SENSOR  the mean of the cameras' matrices, inverted: sRGB light back to the sensor's.
UNMIX   densities seen by a sensor -> densities of the three layers. Solved so that
        known reflectances, developed, scanned and printed through the layers' own
        grey curves, come out in their own colours. Rows sum to one: greys stay.
LAYERS  one characteristic curve per layer, u = slope * width * log2(1 + 2^((s - toe) / width)),
        through the unmixed densities of neutral exposures.

They are averages over twelve current C-41 stocks, whose manufacturers' data sheets the
spektrafilm project has digitised (docs/print-model.md), and over cameras and lights.
`--drawn` averages over the random films of film_scan.py instead, for comparison.
"""
import json
import os
import sys
import warnings

import colour
import numpy as np
from scipy.optimize import least_squares

import film_scan as fs

warnings.filterwarnings('ignore')
np.set_printoptions(precision=3, suppress=True)
RAMP = np.arange(-7, 6.01, .25)                 # stops around an 18% grey
STOPS = [-2, -1, 0, 1, 2]
SHEETS = os.path.join(fs.DATA, 'spektrafilm', 'src', 'spektrafilm', 'data', 'profiles')
STOCKS = ['kodak_portra_160', 'kodak_portra_400', 'kodak_portra_800', 'kodak_gold_200', 'kodak_ultramax_400', 'kodak_ektar_100',
          'fujifilm_c200', 'fujifilm_xtra_400', 'fujifilm_pro_400h', 'kodak_vision3_50d', 'kodak_vision3_250d', 'kodak_verita_200d']
TO_XYZ = np.linalg.inv(fs.XYZ_TO_SRGB)
WHITE = TO_XYZ @ np.ones(3)


class SheetFilm(fs.Film):
    """A stock as its data sheet has it: sensitivities, curves of neutral exposures, dyes and base."""

    def __init__(self, stock, inhibition):
        with open(os.path.join(SHEETS, stock + '.json')) as file:
            data = json.load(file)['data']
        waves = np.array(data['wavelengths'], float)

        def spectra(key, gaps):
            columns = np.array(data[key], float).reshape(len(waves), -1).T
            known = [np.isfinite(column) for column in columns]
            return np.stack([np.interp(fs.WAVES, waves, np.where(k, column, gaps)) if gaps is not None
                             else np.interp(fs.WAVES, waves[k], column[k]) for column, k in zip(columns, known)], 1)

        self.sensitivity = 10 ** spectra('log_sensitivity', -9.0)
        self.dyes = spectra('channel_density', None)
        self.base = spectra('base_density', None)[:, 0]
        exposure = np.array(data['log_exposure'], float)
        curves = np.array(data['density_curves'], float)
        curves = np.stack([np.interp(exposure, exposure[np.isfinite(column)], column[np.isfinite(column)]) for column in curves.T], 1)
        self.balance_for(fs.illuminant('D55'))
        self.respond(exposure, np.maximum.accumulate(np.maximum(curves - curves[:1], 0), 0), inhibition)


def lab(linear):
    x = (linear @ TO_XYZ.T) / WHITE
    g = np.where(x > 0.008856, np.cbrt(np.maximum(x, 1e-9)), 7.787 * x + 16 / 116)
    return np.stack([116 * g[..., 1] - 16, 500 * (g[..., 0] - g[..., 1]), 200 * (g[..., 1] - g[..., 2])], -1)


def reflectances():
    """The 24 patches of a colour chart and a third of the training spectra, with their linear sRGB."""
    waves, rows = fs.table('training/training_spectral.json')
    measured = np.clip(np.stack([np.interp(fs.WAVES, waves, column) for column in rows.T], 0), 0, 1)
    chart = np.stack([sd.copy().align(fs.SHAPE).values for sd in colour.SDS_COLOURCHECKERS['BabelColor Average'].values()])
    spectra = np.concatenate([chart, measured[::3]])
    light = fs.illuminant('D65')[:, None]
    white = (light * fs.CMF).sum(0) / (light * fs.CMF).sum(0)[1]
    return spectra, spectra @ (light * fs.CMF) / (light * fs.CMF).sum(0)[1] @ fs.XYZ_TO_SRGB.T / (fs.XYZ_TO_SRGB @ white)


SPECTRA, COLOURS = reflectances()


def scanned(rng, camera_colour):
    """Densities over the film base of the reflectances at five exposures, and of a neutral ramp."""
    stock, camera, light = STOCKS[rng.integers(12)], fs.CAMERAS[rng.integers(14)], fs.LIGHTS[rng.integers(8)]
    film = fs.Film(rng) if '--drawn' in sys.argv else SheetFilm(stock, rng.uniform(.04, .16))
    one = film.exposure_of(SPECTRA, 5500)
    exposure = np.concatenate([one * 2.0 ** stop for stop in STOPS])
    neutral = (.184 * 2.0 ** RAMP)[:, None] * np.ones(3) @ film.exposure_matrix(5500)
    linear, base = fs.scan(film, film.develop(np.concatenate([exposure, neutral])), light, camera, matrix=not camera_colour, flare=.002)
    density = np.log10(np.maximum(base, 2e-5) / np.maximum(linear, 2e-5))
    return density[:len(exposure)], density[len(exposure):]


def paper(light, contrast=1.3):
    x = (np.maximum(light, 1e-6) / .184) ** contrast
    return .184 * x / (1 + .184 * x / 1.02)


def printed(densities, ramp, unmix):
    """The reflectances printed through the curves the neutral ramp gives each layer."""
    layers, greys = densities @ unmix.T, ramp @ unmix.T
    out = np.empty_like(layers)
    for c in range(3):
        rising = np.maximum.accumulate(greys[:, c] + np.arange(len(greys)) * 1e-7)
        below = min((RAMP[4] - RAMP[0]) / (rising[4] - rising[0] + 1e-6), 8)
        above = (RAMP[-1] - RAMP[-5]) / (rising[-1] - rising[-5] + 1e-6)
        stops = np.interp(layers[:, c], rising, RAMP)
        stops = np.where(layers[:, c] > rising[-1], RAMP[-1] + (layers[:, c] - rising[-1]) * above, stops)
        stops = np.where(layers[:, c] < rising[0], RAMP[0] + (layers[:, c] - rising[0]) * below, stops)
        out[:, c] = paper(.184 * 2.0 ** np.clip(stops, -12, 9))
    return out


def wanted():
    """The reflectances' own colours at the lightness of the same print, a little richer, as paper is."""
    linear = np.concatenate([COLOURS * 2.0 ** stop for stop in STOPS])
    luminance = np.maximum(linear @ fs.LUMA, 1e-6)
    y = paper(luminance)[:, None]
    c = y + (linear / luminance[:, None] * y - y) * 1.08
    high, low = c.max(-1, keepdims=True), c.min(-1, keepdims=True)
    room = np.minimum(np.where(high > 1, (1 - y) / np.maximum(high - y, 1e-9), 1), np.where(low < 0, y / np.maximum(y - low, 1e-9), 1))
    return lab(y + (c - y) * np.minimum(1, room))


def rows_to_one(p):
    return np.array([[1 - p[0] - p[1], p[0], p[1]], [p[2], 1 - p[2] - p[3], p[3]], [p[4], p[5], 1 - p[4] - p[5]]])


def fit_unmixing(cases):
    target = wanted()
    seen = ((target[:, 0] > 12) & (target[:, 0] < 93))[:, None]
    weight = [.6, 1, 1] / (1 + .03 * np.hypot(target[:, 1], target[:, 2]))[:, None]

    def residuals(p):
        found = [lab(printed(densities, ramp, rows_to_one(p))) for densities, ramp in cases]
        return np.concatenate([((each - target) * seen * weight).ravel() / np.sqrt(len(target)) for each in found])

    return rows_to_one(least_squares(residuals, np.zeros(6), loss='soft_l1', f_scale=2., max_nfev=25, diff_step=1e-3).x)


def fit_curves(ramps, unmix):
    mean = np.mean([ramp @ unmix.T for ramp in ramps], 0)
    use = (RAMP >= -6) & (RAMP <= 5)
    model = lambda p: p[0] * p[2] * np.log2(1 + 2 ** ((RAMP[use] - p[1]) / p[2]))
    return np.array([least_squares(lambda p: model(p) - mean[use, c], [.18, -4, 1.]).x for c in range(3)])


def main():
    sensor = np.mean([np.linalg.inv(fs.camera_matrix(name)) for name in fs.CAMERAS], 0)
    print('SENSOR (negative shares are set to 0)\n', sensor / sensor.sum(1, keepdims=True))
    rng = np.random.default_rng(1)
    unmix = fit_unmixing([scanned(rng, True) for _ in range(16)])
    print('UNMIX\n', unmix)
    rng = np.random.default_rng(4)
    print('LAYERS slope, toe, width\n', fit_curves([scanned(rng, True)[1] for _ in range(150)], unmix))


if __name__ == '__main__':
    main()
